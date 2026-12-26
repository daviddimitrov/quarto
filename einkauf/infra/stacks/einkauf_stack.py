"""Einkauf: eigene Tabelle und eigenes HTTP API, erreichbar über quarto.daviddimitrov.de/api/einkauf."""

from __future__ import annotations

import json
from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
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
API_HOST_PARAM = "/quarto/einkauf/api-host"

# Login über den User Pool von Quarto (Stack ElevenMinutesStack). Jeder Quarto-Nutzer im Haushalt darf rein.
QUARTO_POOL_PARAM = "/quarto/cognito/user-pool-id"
QUARTO_CLIENT_PARAM = "/quarto/cognito/web-client-id"
# Tabelle des Stacks ElevenMinutesStack (To-Do), gelesen (geschrieben nur PK NEWS)
QUICK_KEY_TABLE = "quarto"
# KI-Assistent (Stack QuartoAssistent) ordnet neue Artikel einer Ladenkategorie zu und liest importierte Rezepte.
# Fehlt er, gilt die Stichwort-Schätzung.
ASSISTENT_FUNCTION = "quarto-assistent"


class EinkaufStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # Eigene Tabelle, damit To-Do- und Finanzdaten unberührt bleiben. Geschützt wie die Finanzen.
        table = ddb.TableV2(
            self,
            "Table",
            partition_key=ddb.Attribute(name="pk", type=ddb.AttributeType.STRING),
            sort_key=ddb.Attribute(name="sk", type=ddb.AttributeType.STRING),
            billing=ddb.Billing.on_demand(),
            point_in_time_recovery_specification=ddb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            deletion_protection=True,
            removal_policy=RemovalPolicy.RETAIN,
        )

        fn = lambda_.Function(
            self,
            "Api",
            runtime=lambda_.Runtime.PYTHON_3_12,
            architecture=lambda_.Architecture.ARM_64,
            handler="einkauf.api.handler",
            code=lambda_.Code.from_asset(str(ROOT / "backend" / "src"), exclude=["**/__pycache__", "*.egg-info"]),
            memory_size=256,
            # Rezept-Import vom Foto wartet bis zu ~25 s auf die KI. Das HTTP API bricht nach 30 s ab.
            timeout=Duration.seconds(29),
            # QUICK_KEY_TABLE: Siri-Schlüssel stehen (gehasht) in den Profilen der To-Do-Tabelle
            environment={
                "TABLE_NAME": table.table_name,
                "QUICK_KEY_TABLE": QUICK_KEY_TABLE,
                "ASSISTENT_FUNCTION": ASSISTENT_FUNCTION,
                # Bereiche je Rolle (Cognito-Gruppe), eine Datei für alle Bereiche der App
                "ROLLEN": json.dumps(json.loads((ROOT.parent / "rollen.json").read_text()), separators=(",", ":")),
            },
            log_group=logs.LogGroup(
                self, "ApiLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        table.grant_read_write_data(fn)
        ddb.Table.from_table_name(self, "QuartoTable", QUICK_KEY_TABLE).grant_read_data(fn)
        # Schreiben nur in die Warteschlange der Sammelnachricht (PK NEWS), sonst bleibt die Tabelle nur lesbar
        fn.add_to_role_policy(
            iam.PolicyStatement(
                actions=["dynamodb:PutItem", "dynamodb:DeleteItem"],
                resources=[f"arn:aws:dynamodb:{self.region}:{self.account}:table/{QUICK_KEY_TABLE}"],
                conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": ["NEWS"]}},
            )
        )
        fn.add_to_role_policy(
            iam.PolicyStatement(
                actions=["lambda:InvokeFunction"],
                resources=[f"arn:aws:lambda:{self.region}:{self.account}:function:{ASSISTENT_FUNCTION}"],
            )
        )

        pool_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_POOL_PARAM)
        client_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_CLIENT_PARAM)
        http_api = apigw.HttpApi(self, "HttpApi", create_default_stage=True)
        http_api.add_routes(
            path="/api/einkauf/{proxy+}",
            methods=[apigw.HttpMethod.ANY],
            integration=integrations.HttpLambdaIntegration("ApiIntegration", fn),
            authorizer=authorizers.HttpJwtAuthorizer(
                "QuartoAuth",
                f"https://cognito-idp.{self.region}.amazonaws.com/{pool_id}",
                jwt_audience=[client_id],
            ),
        )

        # Siri-Kurzbefehl: ohne Cognito, api.py prüft den Schlüssel aus den To-Do-Profilen
        quick_routes = http_api.add_routes(
            path="/api/einkauf/quick",
            methods=[apigw.HttpMethod.POST],
            integration=integrations.HttpLambdaIntegration("QuickIntegration", fn),
        )

        # Drosselung: reicht für die App, aber Missbrauch kann keine Kosten treiben
        stage = http_api.default_stage.node.default_child
        stage.default_route_settings = apigw.CfnStage.RouteSettingsProperty(
            throttling_rate_limit=20, throttling_burst_limit=50
        )
        # RouteSettings ist in CloudFormation eine freie Map, daher Schlüssel wie im Template
        stage.route_settings = {"POST /api/einkauf/quick": {"ThrottlingRateLimit": 1, "ThrottlingBurstLimit": 5}}
        stage.node.add_dependency(*quick_routes)

        # Für CloudFront im Stack QuartoWeb
        ssm.StringParameter(
            self,
            "ApiHostParam",
            parameter_name=API_HOST_PARAM,
            string_value=f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com",
        )

        CfnOutput(self, "TableName", value=table.table_name)
        CfnOutput(self, "ApiHost", value=f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com")
