"""KI für Quarto: Lambda mit Claude Haiku über Amazon Bedrock für Ladenkategorien und den Rezept-Import.

Die Lambda heißt fest „quarto-assistent“, damit die Einkauf-Lambda sie direkt aufrufen kann, ohne dass die
Stacks voneinander wissen müssen. Ein HTTP API gibt es nicht mehr (Assistent mit Sprache und Siri entfernt).
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import jsii
from aws_cdk import BundlingOptions, CfnOutput, Duration, ILocalBundling, RemovalPolicy, Stack
from aws_cdk import aws_dynamodb as ddb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from constructs import Construct

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FUNCTION_NAME = "quarto-assistent"
# Bedrock in Frankfurt mit dem EU-Inferenzprofil: Daten bleiben in der EU, angemeldet wird mit der Rolle der Lambda
BEDROCK_REGION = "eu-central-1"
# EU-Inferenzprofile: Haiku 5.5, Haiku 4.5 als Ersatz, solange Bedrock 5.5 für das Konto sperrt (claude.py)
BEDROCK_MODELS = {
    "eu.anthropic.claude-haiku-5-5": "anthropic.claude-haiku-5-5",
    "eu.anthropic.claude-haiku-4-5-20251001-v1:0": "anthropic.claude-haiku-4-5-20251001-v1:0",
}
# Harte Monatsgrenze in US-Dollar (knapp 1 €)
MONTHLY_LIMIT_USD = "1.00"
PIP = [
    "install",
    "--quiet",
    "-r",
    "requirements.txt",
    "--platform",
    "manylinux2014_aarch64",
    "--only-binary=:all:",
    "--python-version",
    "3.12",
    "--implementation",
    "cp",
]


@jsii.implements(ILocalBundling)
class LocalBundling:
    """Packt das Anthropic-SDK für arm64 ohne Docker ein, wie der Crypto-Layer von To-Do."""

    def try_bundle(self, output_dir: str, _options: object) -> bool:
        subprocess.run([sys.executable, "-m", "pip", *PIP, "-t", output_dir], cwd=BACKEND, check=True)  # noqa: S603
        target = Path(output_dir) / "assistent"
        shutil.copytree(
            BACKEND / "src" / "assistent", target, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__")
        )
        return True


class AssistentStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # Nur Zähler für die Monatsgrenze, keine Inhalte
        table = ddb.TableV2(
            self,
            "Table",
            partition_key=ddb.Attribute(name="pk", type=ddb.AttributeType.STRING),
            sort_key=ddb.Attribute(name="sk", type=ddb.AttributeType.STRING),
            billing=ddb.Billing.on_demand(),
            removal_policy=RemovalPolicy.RETAIN,
        )

        code = lambda_.Code.from_asset(
            str(BACKEND),
            exclude=["tests", "**/__pycache__", "*.egg-info", "coverage.xml", ".coverage", ".pytest_cache"],
            bundling=BundlingOptions(
                image=lambda_.Runtime.PYTHON_3_12.bundling_image,
                command=[
                    "bash",
                    "-c",
                    "pip " + " ".join(PIP) + " -t /asset-output && cp -r src/assistent /asset-output/",
                ],
                local=LocalBundling(),
            ),
        )
        fn = lambda_.Function(
            self,
            "Api",
            function_name=FUNCTION_NAME,
            runtime=lambda_.Runtime.PYTHON_3_12,
            architecture=lambda_.Architecture.ARM_64,
            handler="assistent.api.handler",
            code=code,
            memory_size=512,
            # Ein Rezept vom Foto braucht bis zu ~20 s. Das HTTP API von Einkauf wartet höchstens 30 s.
            timeout=Duration.seconds(28),
            environment={
                "TABLE_NAME": table.table_name,
                "BEDROCK_REGION": BEDROCK_REGION,
                "MONTHLY_LIMIT_USD": MONTHLY_LIMIT_USD,
            },
            log_group=logs.LogGroup(
                self, "ApiLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        table.grant_read_write_data(fn)
        # Claude über bedrock-runtime mit dem EU-Inferenzprofil (claude.py). Das Profil liegt in Frankfurt, ausgeführt
        # wird in einer der EU-Regionen des Profils, deshalb das Modell in allen Regionen.
        fn.add_to_role_policy(
            iam.PolicyStatement(
                actions=["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
                resources=[
                    arn
                    for profile, model in BEDROCK_MODELS.items()
                    for arn in (
                        f"arn:aws:bedrock:{self.region}:{self.account}:inference-profile/{profile}",
                        f"arn:aws:bedrock:*::foundation-model/{model}",
                    )
                ],
            )
        )

        CfnOutput(self, "TableName", value=table.table_name)
