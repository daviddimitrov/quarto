from __future__ import annotations

from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_cloudfront as cf
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as ddb
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from constructs import Construct

ROOT = Path(__file__).resolve().parents[2]
COGNITO_PREFIX = "hhgeld-daviddimitrov"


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
                    allowed_origins=[site_url, "http://localhost:5173"],
                    allowed_headers=["*"],
                    max_age=3000,
                )
            ],
        )

        # ---- Login: nur per CLI angelegte Nutzer ------------------------------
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
        client = user_pool.add_client(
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
            timeout=Duration.seconds(10),
            environment={"TABLE_NAME": table.table_name, "DOCS_BUCKET": docs_bucket.bucket_name},
            log_group=logs.LogGroup(
                self, "ApiLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        table.grant_read_write_data(fn)
        docs_bucket.grant_read_write(fn)

        http_api = apigw.HttpApi(self, "HttpApi", create_default_stage=True)
        http_api.add_routes(
            path="/api/{proxy+}",
            methods=[apigw.HttpMethod.ANY],
            integration=integrations.HttpLambdaIntegration("ApiIntegration", fn),
            authorizer=authorizers.HttpUserPoolAuthorizer("Auth", user_pool, user_pool_clients=[client]),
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
        dist = ROOT / "frontend" / "dist"
        site_source = (
            s3deploy.Source.asset(str(dist))
            if dist.exists()
            else s3deploy.Source.data("index.html", "Frontend wurde nicht gebaut: npm run build in frontend/")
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
                        "userPoolClientId": client.user_pool_client_id,
                    },
                ),
            ],
            distribution=distribution,
            distribution_paths=["/*"],
        )

        CfnOutput(self, "SiteUrl", value=site_url)
        CfnOutput(self, "TableName", value=table.table_name)
        CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)
