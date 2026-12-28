import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.web_stack import (
    DOMAIN,
    EINKAUF_API_PARAM,
    FINANZEN_API_PARAM,
    TODO_API_PARAM,
    QuartoWebStack,
)


@pytest.fixture(scope="module")
def template() -> Template:
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("HOSTED_ZONE_ID", "Z0000000TEST")
        app = cdk.App()
        stack = QuartoWebStack(app, "Test", env=cdk.Environment(account="123456789012", region="eu-central-1"))
        return Template.from_stack(stack)


def test_domain_and_certificate(template):
    template.has_resource_properties(
        "AWS::CloudFront::Distribution",
        {"DistributionConfig": Match.object_like({"Aliases": [DOMAIN]})},
    )
    template.resource_count_is("AWS::CloudFormation::CustomResource", 1)
    template.resource_count_is("AWS::Route53::RecordSet", 2)


def test_all_apis_behind_cloudfront(template):
    behaviors = template.find_resources("AWS::CloudFront::Distribution")
    config = next(iter(behaviors.values()))["Properties"]["DistributionConfig"]
    patterns = [b["PathPattern"] for b in config["CacheBehaviors"]]
    assert patterns == ["/api/todo/*", "/api/finanzen/*", "/api/einkauf/*", "/api/auth/*"]
    todo = config["CacheBehaviors"][0]
    assert todo["FunctionAssociations"][0]["EventType"] == "viewer-request"
    params = {p.get("Default") for p in template.to_json()["Parameters"].values()}
    assert {TODO_API_PARAM, FINANZEN_API_PARAM, EINKAUF_API_PARAM} <= params
    assert not any("assistent" in str(p) for p in params)


def test_strip_function_only_touches_todo_prefix(template):
    fns = template.find_resources("AWS::CloudFront::Function")
    code = next(iter(fns.values()))["Properties"]["FunctionCode"]
    assert "/^\\/api\\/todo(?=\\/)/" in code


def test_bucket_is_private(template):
    template.has_resource_properties(
        "AWS::S3::Bucket",
        {
            "PublicAccessBlockConfiguration": Match.object_like({"BlockPublicPolicy": True}),
            "VersioningConfiguration": {"Status": "Enabled"},
        },
    )


def test_site_sends_content_security_policy(template):
    policies = template.find_resources("AWS::CloudFront::ResponseHeadersPolicy")
    assert len(policies) == 1
    config = next(iter(policies.values()))["Properties"]["ResponseHeadersPolicyConfig"]
    csp = config["SecurityHeadersConfig"]["ContentSecurityPolicy"]["ContentSecurityPolicy"]
    directives = {d.split()[0]: d.split()[1:] for d in csp.split("; ")}
    assert directives["script-src"] == ["'self'"]
    assert directives["frame-ancestors"] == ["'none'"]
    assert directives["connect-src"][:2] == ["'self'", "https://cognito-idp.eu-central-1.amazonaws.com"]
    # Aufgerufen in web/src/todo/wetter.ts
    assert {"https://api.open-meteo.com", "https://geocoding-api.open-meteo.com"} <= set(directives["connect-src"])
    assert all("'unsafe-eval'" not in v for v in directives.values())
    assert config["SecurityHeadersConfig"]["StrictTransportSecurity"]["AccessControlMaxAgeSec"] == 31536000


def test_session_api_hinter_cloudfront(template):
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "session.handler", "Environment": {"Variables": {"APP_ORIGIN": "https://quarto.daviddimitrov.de"}}},
    )
    template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /api/auth/{proxy+}"})
    dist = next(iter(template.find_resources("AWS::CloudFront::Distribution").values()))
    patterns = [b["PathPattern"] for b in dist["Properties"]["DistributionConfig"]["CacheBehaviors"]]
    assert "/api/auth/*" in patterns


def test_site_sends_permissions_policy(template):
    policies = template.find_resources("AWS::CloudFront::ResponseHeadersPolicy")
    config = next(iter(policies.values()))["Properties"]["ResponseHeadersPolicyConfig"]
    headers = {h["Header"]: h["Value"] for h in config["CustomHeadersConfig"]["Items"]}
    policy = headers["Permissions-Policy"]
    assert "camera=()" in policy and "geolocation=()" in policy
    # Kochansicht und Finanz-Schnappschuss brauchen diese
    assert "screen-wake-lock=(self)" in policy and "web-share=(self)" in policy
    assert headers["Cross-Origin-Opener-Policy"] == "same-origin"


def test_nook_deploy_role_only_for_nook_main(template):
    role = template.find_resources("AWS::IAM::Role", {"Properties": {"RoleName": "nook-github-deploy"}})
    props = next(iter(role.values()))["Properties"]
    cond = props["AssumeRolePolicyDocument"]["Statement"][0]["Condition"]["StringEquals"]
    subjects = cond["token.actions.githubusercontent.com:sub"]
    assert all(s.endswith(":ref:refs/heads/main") and "/nook" in s for s in subjects)
    actions = props["Policies"][0]["PolicyDocument"]["Statement"]
    assert [a["Action"] for a in actions] == ["sts:AssumeRole"]
