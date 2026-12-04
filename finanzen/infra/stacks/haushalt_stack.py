from __future__ import annotations

import os
from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_cloudfront as cf
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as ddb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from aws_cdk import aws_ssm as ssm
from constructs import Construct

ROOT = Path(__file__).resolve().parents[2]
COGNITO_PREFIX = "hhgeld-daviddimitrov"
# Gemeinsame App (Stack QuartoWeb), braucht Upload-Zugriff auf den Docs-Bucket
APP_ORIGIN = "https://quarto.daviddimitrov.de"
API_HOST_PARAM = "/quarto/finanzen/api-host"

# Login läuft über den User Pool von Quarto (Stack ElevenMinutesStack), der Pool-ID und Client-ID in SSM ablegt.
QUARTO_POOL_PARAM = "/quarto/cognito/user-pool-id"
QUARTO_CLIENT_PARAM = "/quarto/cognito/web-client-id"
# KI-Assistent (Stack QuartoAssistent) schreibt den Rückblick im Check Up des Abschlusses
ASSISTENT_FUNCTION = "quarto-assistent"


class HaushaltStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # ---- Daten ---------------------------------------------------------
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

        site_bucket = s3.Bucket(
            self,
            "SiteBucket",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            versioned=True,
            encryption=s3.BucketEncryption.S3_MANAGED,
            enforce_ssl=True,
            removal_policy=RemovalPolicy.DESTROY,
            auto_delete_objects=True,
        )

        # ---- Frontend-Auslieferung + API über eine Domain ------------------
        distribution = cf.Distribution(
            self,
            "Distribution",
            default_root_object="index.html",
            default_behavior=cf.BehaviorOptions(
                origin=origins.S3BucketOrigin.with_origin_access_control(site_bucket),
                viewer_protocol_policy=cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                response_headers_policy=cf.ResponseHeadersPolicy.SECURITY_HEADERS,
            ),
        )
        site_url = f"https://{distribution.distribution_domain_name}"

        docs_bucket = s3.Bucket(
            self,
            "DocsBucket",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            encryption=s3.BucketEncryption.S3_MANAGED,
            enforce_ssl=True,
            versioned=True,
            removal_policy=RemovalPolicy.RETAIN,
            cors=[
                s3.CorsRule(
                    allowed_methods=[s3.HttpMethods.PUT, s3.HttpMethods.GET],
                    allowed_origins=[site_url, APP_ORIGIN, "http://localhost:5173"],
                    allowed_headers=["*"],
                    max_age=3000,
                )
            ],
        )

        # ---- Login -----------------------------------------------------------
        # Seit dem gemeinsamen Login prüft die API Tokens aus dem Quarto-Pool. Der alte Pool samt
        # Domain bleibt vorerst stehen (RETAIN) und wird nach der Umstellung von Hand entfernt.
        quarto_pool_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_POOL_PARAM)
        quarto_client_id = ssm.StringParameter.value_for_string_parameter(self, QUARTO_CLIENT_PARAM)

        # Alter Haushaltsgeld-Pool, nicht mehr für den Login genutzt
        user_pool = cognito.UserPool(
            self,
            "Users",
            self_sign_up_enabled=False,
            sign_in_aliases=cognito.SignInAliases(email=True),
            account_recovery=cognito.AccountRecovery.EMAIL_ONLY,
            mfa=cognito.Mfa.OPTIONAL,
            mfa_second_factor=cognito.MfaSecondFactor(otp=True, sms=False),
            password_policy=cognito.PasswordPolicy(min_length=12),
            removal_policy=RemovalPolicy.RETAIN,
        )
        user_pool.add_domain(
            "Domain",
            # Fest, weil das Frontend die Login-Domain im Code hat (frontend/src/auth.ts, AUTH_ORIGIN).
            cognito_domain=cognito.CognitoDomainOptions(domain_prefix=COGNITO_PREFIX),
        )
        user_pool.add_client(
            "Web",
            generate_secret=False,
            o_auth=cognito.OAuthSettings(
                flows=cognito.OAuthFlows(authorization_code_grant=True),
                scopes=[cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
                callback_urls=[f"{site_url}/", "http://localhost:5173/"],
                logout_urls=[f"{site_url}/", "http://localhost:5173/"],
            ),
            access_token_validity=Duration.hours(1),
            id_token_validity=Duration.hours(1),
            refresh_token_validity=Duration.days(30),
            prevent_user_existence_errors=True,
        )

        # ---- Backend --------------------------------------------------------
        fn = lambda_.Function(
            self,
            "Api",
            runtime=lambda_.Runtime.PYTHON_3_12,
            architecture=lambda_.Architecture.ARM_64,
            handler="haushalt.api.handler",
            code=lambda_.Code.from_asset(str(ROOT / "backend" / "src"), exclude=["**/__pycache__", "*.egg-info"]),
            memory_size=256,
            # Der KI-Rückblick wartet auf Claude, alles andere ist schnell. Das HTTP API bricht nach 30 s ab.
            timeout=Duration.seconds(28),
            environment={
                "TABLE_NAME": table.table_name,
                "DOCS_BUCKET": docs_bucket.bucket_name,
                # Cognito-Benutzernamen mit Zugriff auf die Finanzen, beim Deploy aus der GitHub-Variable
                # FINANZEN_USERS. Leer heißt: niemand kommt durch.
                "ALLOWED_USERS": os.environ.get("FINANZEN_USERS", ""),
                "ASSISTENT_FUNCTION": ASSISTENT_FUNCTION,
            },
            log_group=logs.LogGroup(
                self, "ApiLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        table.grant_read_write_data(fn)
        docs_bucket.grant_read_write(fn)
        fn.add_to_role_policy(
            iam.PolicyStatement(
                actions=["lambda:InvokeFunction"],
                resources=[f"arn:aws:lambda:{self.region}:{self.account}:function:{ASSISTENT_FUNCTION}"],
            )
        )

        http_api = apigw.HttpApi(self, "HttpApi", create_default_stage=True)
        http_api.add_routes(
            path="/api/{proxy+}",
            methods=[apigw.HttpMethod.ANY],
            integration=integrations.HttpLambdaIntegration("ApiIntegration", fn),
            authorizer=authorizers.HttpJwtAuthorizer(
                "QuartoAuth",
                f"https://cognito-idp.{self.region}.amazonaws.com/{quarto_pool_id}",
                jwt_audience=[quarto_client_id],
            ),
        )

        # Drosselung: reicht für die App, aber Missbrauch kann keine Kosten treiben
        stage = http_api.default_stage.node.default_child
        stage.default_route_settings = apigw.CfnStage.RouteSettingsProperty(
            throttling_rate_limit=20, throttling_burst_limit=50
        )

        # Authorization-Header muss bei GET im Cache-Key stehen, sonst leitet
        # CloudFront ihn nicht weiter. TTL 0/1s + no-store vom Backend.
        api_cache = cf.CachePolicy(
            self,
            "ApiCache",
            default_ttl=Duration.seconds(0),
            min_ttl=Duration.seconds(0),
            max_ttl=Duration.seconds(1),
            header_behavior=cf.CacheHeaderBehavior.allow_list("Authorization"),
            query_string_behavior=cf.CacheQueryStringBehavior.all(),
        )
        distribution.add_behavior(
            "/api/*",
            origins.HttpOrigin(f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com"),
            allowed_methods=cf.AllowedMethods.ALLOW_ALL,
            cache_policy=api_cache,
            origin_request_policy=cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
            viewer_protocol_policy=cf.ViewerProtocolPolicy.HTTPS_ONLY,
        )

        # ---- Frontend-Deploy -----------------------------------------------
        # Die alte Adresse liefert bis zum Aufräumen dieselbe gemeinsame App aus
        dist = ROOT.parent / "web" / "dist"
        site_source = (
            s3deploy.Source.asset(str(dist))
            if dist.exists()
            else s3deploy.Source.data("index.html", "Frontend wurde nicht gebaut: npm run build in web/")
        )
        s3deploy.BucketDeployment(
            self,
            "DeploySite",
            destination_bucket=site_bucket,
            sources=[
                site_source,
                s3deploy.Source.json_data(
                    "config.json",
                    {
                        "region": self.region,
                        "userPoolClientId": quarto_client_id,
                    },
                ),
            ],
            distribution=distribution,
            distribution_paths=["/*"],
        )

        # Für CloudFront im Stack QuartoWeb
        ssm.StringParameter(
            self,
            "ApiHostParam",
            parameter_name=API_HOST_PARAM,
            string_value=f"{http_api.api_id}.execute-api.{self.region}.amazonaws.com",
        )

        CfnOutput(self, "SiteUrl", value=site_url)
        CfnOutput(self, "TableName", value=table.table_name)
        CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)
