"""Gemeinsame App: React-Build auf S3, CloudFront mit eigener Domain, alle APIs unter /api."""

from __future__ import annotations

import os
from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_certificatemanager as acm
from aws_cdk import aws_cloudfront as cf
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_route53 as route53
from aws_cdk import aws_route53_targets as r53targets
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from aws_cdk import aws_ssm as ssm
from constructs import Construct

ROOT = Path(__file__).resolve().parents[2]
ZONE_NAME = "daviddimitrov.de"
DOMAIN = f"quarto.{ZONE_NAME}"
AUTH_CODE = Path(__file__).resolve().parents[1] / "auth"

# Werte aus den Stacks ElevenMinutesStack (To-Do) und Haushaltsgeld (Finanzen)
TODO_API_PARAM = "/quarto/todo/api-host"
FINANZEN_API_PARAM = "/quarto/finanzen/api-host"
# Aus dem Stack QuartoEinkauf
EINKAUF_API_PARAM = "/quarto/einkauf/api-host"
CLIENT_PARAM = "/quarto/cognito/web-client-id"

# Nook (Bücher-App, eigenes Repo) deployt mit eigener Rolle. Neue Repos schicken den sub-Claim teils mit IDs.
NOOK_SUBJECTS = [
    "repo:daviddimitrov/nook:ref:refs/heads/main",
    "repo:daviddimitrov@28340387/nook@1501264195:ref:refs/heads/main",
]

# Die To-Do-API kennt ihre Routen ohne Präfix (/user/…), also wird /api/todo vorne abgeschnitten
STRIP_TODO_PREFIX = """
function handler(event) {
  var request = event.request;
  request.uri = request.uri.replace(/^\\/api\\/todo(?=\\/)/, "");
  return request;
}
"""


# Was die App laden darf. Eingeschleustes Script könnte sonst Tokens aus dem localStorage lesen (der Refresh-Token
# liegt im HttpOnly-Cookie, siehe auth/session.py, Access- und ID-Token gelten nur eine Stunde).
# - connect-src: eigene APIs, Cognito-Login und S3 für Dokumente der Finanzen (vorsignierte Upload-URLs),
#   Cover- und Poster-Hosts, weil der Service Worker die Bilder selbst lädt und speichert
# - img-src: Poster von TMDB, data:/blob: für Icons und den Finanz-Schnappschuss (modern-screenshot),
#   Buchcover von Google Books und Open Library (leitet teils auf archive.org um)
# - style-src 'unsafe-inline': modern-screenshot setzt Inline-Styles; Styles können keine Tokens lesen
CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        " ".join(
            [
                "img-src 'self' data: blob: https://image.tmdb.org https://books.google.com",
                "https://covers.openlibrary.org https://*.archive.org",
            ]
        ),
        "font-src 'self' data:",
        " ".join(
            [
                "connect-src 'self'",
                "https://cognito-idp.eu-central-1.amazonaws.com",
                "https://*.s3.amazonaws.com",
                "https://*.s3.eu-central-1.amazonaws.com",
                "https://image.tmdb.org https://books.google.com https://covers.openlibrary.org https://*.archive.org",
            ]
        ),
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)

# Schaltet alle Browser-Schnittstellen ab, die Quarto nicht braucht. Erlaubt (nur für die eigene Seite):
# Bildschirm wach halten (Kochansicht), Teilen und Zwischenablage (Finanz-Schnappschuss), Passkeys.
PERMISSIONS_POLICY = ", ".join(
    [
        "camera=()",
        "microphone=()",
        "geolocation=()",
        "payment=()",
        "usb=()",
        "serial=()",
        "hid=()",
        "bluetooth=()",
        "midi=()",
        "display-capture=()",
        "accelerometer=()",
        "gyroscope=()",
        "magnetometer=()",
        "browsing-topics=()",
        "screen-wake-lock=(self)",
        "web-share=(self)",
        "clipboard-write=(self)",
        "publickey-credentials-get=(self)",
        "publickey-credentials-create=(self)",
    ]
)


class QuartoWebStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # In der CI ohne AWS-Zugang kommt die Zone aus der Umgebung, beim Deploy per Lookup
        zone_id = os.environ.get("HOSTED_ZONE_ID")
        zone = (
            route53.HostedZone.from_hosted_zone_attributes(self, "Zone", hosted_zone_id=zone_id, zone_name=ZONE_NAME)
            if zone_id
            else route53.HostedZone.from_lookup(self, "Zone", domain_name=ZONE_NAME)
        )

        # CloudFront braucht das Zertifikat in us-east-1. DnsValidatedCertificate legt es von hier aus an,
        # so braucht es kein CDK-Bootstrap in us-east-1.
        certificate = acm.DnsValidatedCertificate(
            self,
            "Certificate",
            domain_name=DOMAIN,
            hosted_zone=zone,
            region="us-east-1",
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

        # Wie die verwaltete Richtlinie SECURITY_HEADERS, zusätzlich mit Content-Security-Policy
        security_headers = cf.ResponseHeadersPolicy(
            self,
            "SecurityHeaders",
            security_headers_behavior=cf.ResponseSecurityHeadersBehavior(
                content_security_policy=cf.ResponseHeadersContentSecurityPolicy(
                    content_security_policy=CONTENT_SECURITY_POLICY, override=True
                ),
                content_type_options=cf.ResponseHeadersContentTypeOptions(override=True),
                frame_options=cf.ResponseHeadersFrameOptions(frame_option=cf.HeadersFrameOption.DENY, override=True),
                referrer_policy=cf.ResponseHeadersReferrerPolicy(
                    referrer_policy=cf.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override=True
                ),
                strict_transport_security=cf.ResponseHeadersStrictTransportSecurity(
                    access_control_max_age=Duration.days(365), include_subdomains=False, override=True
                ),
                xss_protection=cf.ResponseHeadersXSSProtection(protection=True, mode_block=True, override=True),
            ),
            custom_headers_behavior=cf.ResponseCustomHeadersBehavior(
                custom_headers=[
                    cf.ResponseCustomHeader(header="Permissions-Policy", value=PERMISSIONS_POLICY, override=True),
                    # Eigenes Browsing-Fenster: fremde Seiten, die Quarto öffnen, bekommen keinen Zugriff darauf
                    cf.ResponseCustomHeader(header="Cross-Origin-Opener-Policy", value="same-origin", override=True),
                ]
            ),
        )

        distribution = cf.Distribution(
            self,
            "Distribution",
            domain_names=[DOMAIN],
            certificate=certificate,
            default_root_object="index.html",
            default_behavior=cf.BehaviorOptions(
                origin=origins.S3BucketOrigin.with_origin_access_control(site_bucket),
                viewer_protocol_policy=cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                response_headers_policy=security_headers,
            ),
        )

        # APIs: Authorization muss im Cache-Key stehen, sonst leitet CloudFront ihn nicht weiter. TTL 0.
        api_cache = cf.CachePolicy(
            self,
            "ApiCache",
            default_ttl=Duration.seconds(0),
            min_ttl=Duration.seconds(0),
            max_ttl=Duration.seconds(1),
            header_behavior=cf.CacheHeaderBehavior.allow_list("Authorization"),
            query_string_behavior=cf.CacheQueryStringBehavior.all(),
        )

        def api_behavior(host_param: str, functions: list[cf.FunctionAssociation] | None = None) -> dict:
            host = ssm.StringParameter.value_for_string_parameter(self, host_param)
            return {
                "origin": origins.HttpOrigin(host),
                "allowed_methods": cf.AllowedMethods.ALLOW_ALL,
                "cache_policy": api_cache,
                "origin_request_policy": cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
                "viewer_protocol_policy": cf.ViewerProtocolPolicy.HTTPS_ONLY,
                "function_associations": functions,
            }

        strip_todo = cf.Function(
            self,
            "StripTodoPrefix",
            code=cf.FunctionCode.from_inline(STRIP_TODO_PREFIX),
            runtime=cf.FunctionRuntime.JS_2_0,
        )
        distribution.add_behavior(
            "/api/todo/*",
            **api_behavior(
                TODO_API_PARAM,
                [cf.FunctionAssociation(function=strip_todo, event_type=cf.FunctionEventType.VIEWER_REQUEST)],
            ),
        )
        distribution.add_behavior("/api/finanzen/*", **api_behavior(FINANZEN_API_PARAM))
        distribution.add_behavior("/api/einkauf/*", **api_behavior(EINKAUF_API_PARAM))

        # Refresh-Token im HttpOnly-Cookie (auth/session.py). Gleiche Domain wie die App, damit das Cookie
        # SameSite=Strict sein kann. CloudFront leitet Cookies weiter (ALL_VIEWER_EXCEPT_HOST_HEADER).
        session_fn = lambda_.Function(
            self,
            "SessionFn",
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            handler="session.handler",
            code=lambda_.Code.from_asset(
                str(Path(__file__).resolve().parents[1] / "auth"), exclude=["__pycache__", "__init__.py"]
            ),
            memory_size=256,
            timeout=Duration.seconds(10),
            environment={
                "CLIENT_ID": ssm.StringParameter.value_for_string_parameter(self, CLIENT_PARAM),
                "APP_ORIGIN": f"https://{DOMAIN}",
            },
            log_group=logs.LogGroup(
                self, "SessionLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
        )
        session_api = apigw.HttpApi(self, "SessionApi", create_default_stage=True)
        session_api.add_routes(
            path="/api/auth/{proxy+}",
            methods=[apigw.HttpMethod.POST],
            integration=integrations.HttpLambdaIntegration("SessionIntegration", session_fn),
        )
        # Drosseln: Die Routen brauchen keinen Login, mehr als ein paar Aufrufe pro Sekunde sind nie echt
        cf_stage = session_api.default_stage.node.default_child  # type: ignore[union-attr]
        cf_stage.add_property_override("DefaultRouteSettings.ThrottlingRateLimit", 5)
        cf_stage.add_property_override("DefaultRouteSettings.ThrottlingBurstLimit", 10)
        distribution.add_behavior(
            "/api/auth/*",
            origin=origins.HttpOrigin(f"{session_api.http_api_id}.execute-api.{self.region}.amazonaws.com"),
            allowed_methods=cf.AllowedMethods.ALLOW_ALL,
            cache_policy=api_cache,
            origin_request_policy=cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
            viewer_protocol_policy=cf.ViewerProtocolPolicy.HTTPS_ONLY,
        )

        target = route53.RecordTarget.from_alias(r53targets.CloudFrontTarget(distribution))
        route53.ARecord(self, "AliasA", zone=zone, record_name=DOMAIN, target=target)
        route53.AaaaRecord(self, "AliasAaaa", zone=zone, record_name=DOMAIN, target=target)

        dist = ROOT / "web" / "dist"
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
                        "userPoolClientId": ssm.StringParameter.value_for_string_parameter(self, CLIENT_PARAM),
                    },
                ),
            ],
            distribution=distribution,
            distribution_paths=["/*"],
        )

        # Nook-Deploy: nur aus main von daviddimitrov/nook, darf nur die CDK-Bootstrap-Rollen übernehmen
        github = iam.OpenIdConnectProvider.from_open_id_connect_provider_arn(
            self, "GitHubOidc", f"arn:aws:iam::{self.account}:oidc-provider/token.actions.githubusercontent.com"
        )
        iam.Role(
            self,
            "NookDeployRole",
            role_name="nook-github-deploy",
            max_session_duration=Duration.hours(1),
            assumed_by=iam.OpenIdConnectPrincipal(
                github,
                conditions={
                    "StringEquals": {
                        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                        "token.actions.githubusercontent.com:sub": NOOK_SUBJECTS,
                    }
                },
            ),
            inline_policies={
                "cdk-deploy": iam.PolicyDocument(
                    statements=[
                        iam.PolicyStatement(
                            actions=["sts:AssumeRole"], resources=[f"arn:aws:iam::{self.account}:role/cdk-*"]
                        )
                    ]
                )
            },
        )

        CfnOutput(self, "SiteUrl", value=f"https://{DOMAIN}")
