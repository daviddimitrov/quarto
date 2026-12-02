from pathlib import Path

import aws_cdk as cdk
from aws_cdk.assertions import Match, Template

from stacks.haushalt_stack import COGNITO_PREFIX, HaushaltStack


def template() -> Template:
    app = cdk.App()
    stack = HaushaltStack(app, "Test", env=cdk.Environment(account="123456789012", region="eu-central-1"))
    return Template.from_stack(stack)


def test_table_is_protected():
    t = template()
    t.has_resource(
        "AWS::DynamoDB::GlobalTable",
        {
            "DeletionPolicy": "Retain",
            "Properties": Match.object_like(
                {"Replicas": Match.array_with([Match.object_like({"DeletionProtectionEnabled": True})])}
            ),
        },
    )


def test_no_self_signup():
    template().has_resource_properties(
        "AWS::Cognito::UserPool", {"AdminCreateUserConfig": {"AllowAdminCreateUserOnly": True}}
    )


def test_api_route_requires_auth():
    template().has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "ANY /api/{proxy+}", "AuthorizationType": "JWT"}
    )


def test_buckets_block_public_access():
    buckets = template().find_resources("AWS::S3::Bucket")
    for bucket in buckets.values():
        assert bucket["Properties"]["PublicAccessBlockConfiguration"]["BlockPublicPolicy"] is True


def test_lambda_runtime():
    template().has_resource_properties(
        "AWS::Lambda::Function", {"Runtime": "python3.12", "Handler": "haushalt.api.handler"}
    )


def test_cognito_domain_matches_frontend():
    auth_ts = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "auth.ts").read_text()
    template().has_resource_properties("AWS::Cognito::UserPoolDomain", {"Domain": COGNITO_PREFIX})
    assert f"https://{COGNITO_PREFIX}.auth.eu-central-1.amazoncognito.com" in auth_ts
