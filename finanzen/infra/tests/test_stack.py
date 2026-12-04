import json

import aws_cdk as cdk
from aws_cdk.assertions import Match, Template

from stacks.haushalt_stack import API_HOST_PARAM, APP_ORIGIN, QUARTO_CLIENT_PARAM, QUARTO_POOL_PARAM, HaushaltStack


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


def test_api_checks_quarto_pool_tokens():
    t = template()
    t.has_resource_properties(
        "AWS::ApiGatewayV2::Authorizer",
        {
            "AuthorizerType": "JWT",
            "JwtConfiguration": {
                "Issuer": Match.object_like({"Fn::Join": Match.any_value()}),
                "Audience": [Match.object_like({"Ref": Match.string_like_regexp("SsmParameterValue.*webclientid")})],
            },
        },
    )
    params = t.to_json()["Parameters"]
    defaults = {p.get("Default") for p in params.values()}
    assert {QUARTO_POOL_PARAM, QUARTO_CLIENT_PARAM} <= defaults


def test_lambda_gets_allowed_users(monkeypatch):
    monkeypatch.setenv("FINANZEN_USERS", "jemand")
    template().has_resource_properties(
        "AWS::Lambda::Function",
        {"Environment": {"Variables": Match.object_like({"ALLOWED_USERS": "jemand"})}},
    )


def test_api_host_for_shared_app():
    template().has_resource_properties("AWS::SSM::Parameter", {"Name": API_HOST_PARAM, "Type": "String"})


def test_docs_bucket_allows_shared_app():
    buckets = template().find_resources("AWS::S3::Bucket", {"Properties": {"CorsConfiguration": Match.any_value()}})
    rules = next(iter(buckets.values()))["Properties"]["CorsConfiguration"]["CorsRules"]
    assert APP_ORIGIN in rules[0]["AllowedOrigins"]


def test_api_is_throttled():
    template().has_resource_properties(
        "AWS::ApiGatewayV2::Stage",
        {"DefaultRouteSettings": {"ThrottlingRateLimit": 20, "ThrottlingBurstLimit": 50}},
    )


def test_lambda_may_ask_assistent_for_review():
    t = template()
    t.has_resource_properties(
        "AWS::Lambda::Function",
        {"Timeout": 28, "Environment": {"Variables": Match.object_like({"ASSISTENT_FUNCTION": "quarto-assistent"})}},
    )
    text = json.dumps(t.to_json())
    assert "lambda:InvokeFunction" in text
    assert "function:quarto-assistent" in text
