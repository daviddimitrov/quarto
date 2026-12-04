"""Assistent: Lambda mit Claude Haiku 5.5 über Amazon Bedrock, unter quarto.daviddimitrov.de/api/assistent.

Die Lambda heißt fest „quarto-assistent“, damit die Einkauf-Lambda sie für Ladenkategorien direkt aufrufen
kann, ohne dass die Stacks voneinander wissen müssen.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import jsii
from aws_cdk import BundlingOptions, CfnOutput, Duration, ILocalBundling, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_dynamodb as ddb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_ssm as ssm
from constructs import Construct

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FUNCTION_NAME = "quarto-assistent"
API_HOST_PARAM = "/quarto/assistent/api-host"
# Bedrock in Frankfurt mit dem EU-Inferenzprofil: Daten bleiben in der EU, angemeldet wird mit der Rolle der Lambda
BEDROCK_REGION = "eu-central-1"
# EU-Inferenzprofile: Haiku 5.5, Haiku 4.5 als Ersatz, solange Bedrock 5.5 für das Konto sperrt (claude.py)
BEDROCK_MODELS = {
    "eu.anthropic.claude-haiku-5-5": "anthropic.claude-haiku-5-5",
    "eu.anthropic.claude-haiku-4-5-20251001-v1:0": "anthropic.claude-haiku-4-5-20251001-v1:0",
}
QUARTO_POOL_PARAM = "/quarto/cognito/user-pool-id"
QUARTO_CLIENT_PARAM = "/quarto/cognito/web-client-id"
# Tabelle des Stacks ElevenMinutesStack (To-Do), nur gelesen: Siri-Schlüssel in den Profilen
QUICK_KEY_TABLE = "quarto"
# Harte Monatsgrenze in US-Dollar (knapp 1 €), gilt für App, Siri und Ladenkategorien zusammen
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
            # Unter dem 30-Sekunden-Limit des HTTP API
            timeout=Duration.seconds(25),
            environment={
                "TABLE_NAME": table.table_name,
                "QUICK_KEY_TABLE": QUICK_KEY_TABLE,
                "BEDROCK_REGION": BEDROCK_REGION,
                "MONTHLY_LIMIT_USD": MONTHLY_LIMIT_USD,
                "QUARTO_URL": "https://quarto.daviddimitrov.de",
            },
            log_group=logs.LogGroup(
                self, "ApiLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        table.grant_read_write_data(fn)
        ddb.Table.from_table_name(self, "QuartoTable", QUICK_KEY_TABLE).grant_read_data(fn)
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
        # Spracheingabe aus der App (sprache.py), Transcribe Streaming kennt keine Ressourcen-ARNs
        fn.add_to_role_policy(iam.PolicyStatement(actions=["transcribe:StartStreamTranscription"], resources=["*"]))

        pool_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_POOL_PARAM)
        client_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_CLIENT_PARAM)
        http_api = apigw.HttpApi(self, "HttpApi", create_default_stage=True)
        integration = integrations.HttpLambdaIntegration("ApiIntegration", fn)
        routes = http_api.add_routes(
            path="/api/assistent/plan",
            methods=[apigw.HttpMethod.POST],
            integration=integration,
            authorizer=authorizers.HttpJwtAuthorizer(
                "QuartoAuth",
                f"https://cognito-idp.{self.region}.amazonaws.com/{pool_id}",
                jwt_audience=[client_id],
            ),
        )
        # Siri-Kurzbefehl: ohne Cognito, api.py prüft den Schlüssel aus den To-Do-Profilen
        routes += http_api.add_routes(
            path="/api/assistent/quick", methods=[apigw.HttpMethod.POST], integration=integration
        )

        # Knapp gedrosselt: Jede Anfrage kostet Geld, und mehr als ein paar pro Sekunde tippt niemand
        stage = http_api.default_stage.node.default_child
        stage.default_route_settings = apigw.CfnStage.RouteSettingsProperty(
            throttling_rate_limit=2, throttling_burst_limit=5
        )
        stage.route_settings = {"POST /api/assistent/quick": {"ThrottlingRateLimit": 1, "ThrottlingBurstLimit": 3}}
        stage.node.add_dependency(*routes)

        # Für CloudFront im Stack QuartoWeb
        ssm.StringParameter(
            self,
            "ApiHostParam",
            parameter_name=API_HOST_PARAM,
            string_value=f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com",
        )

        CfnOutput(self, "TableName", value=table.table_name)
        CfnOutput(self, "ApiHost", value=f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com")
