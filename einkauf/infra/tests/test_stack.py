import json

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.einkauf_stack import API_HOST_PARAM, EinkaufStack


@pytest.fixture(scope="module")
def template() -> Template:
    app = cdk.App()
    stack = EinkaufStack(app, "Test", env=cdk.Environment(account="123456789012", region="eu-central-1"))
    return Template.from_stack(stack)


def test_table_is_protected(template):
    template.has_resource(
        "AWS::DynamoDB::GlobalTable",
        {
            "DeletionPolicy": "Retain",
            "Properties": Match.object_like(
                {
                    "Replicas": Match.array_with(
                        [
                            Match.object_like(
                                {
                                    "DeletionProtectionEnabled": True,
                                    "PointInTimeRecoverySpecification": {"PointInTimeRecoveryEnabled": True},
                                }
                            )
                        ]
                    )
                }
            ),
        },
    )


def test_api_route_requires_auth(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "ANY /api/einkauf/{proxy+}", "AuthorizationType": "JWT"}
    )
    routes = template.find_resources("AWS::ApiGatewayV2::Route")
    props = [r["Properties"] for r in routes.values()]
    open_routes = [p["RouteKey"] for p in props if p.get("AuthorizationType") != "JWT"]
    assert open_routes == ["POST /api/einkauf/quick"]
    assert len(routes) == 2


def test_api_host_for_cloudfront(template):
    template.has_resource_properties("AWS::SSM::Parameter", {"Name": API_HOST_PARAM})


def test_lambda_reads_own_table(template):
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "einkauf.api.handler", "Environment": {"Variables": {"TABLE_NAME": Match.any_value()}}},
    )


def test_api_is_throttled(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Stage",
        {"DefaultRouteSettings": {"ThrottlingRateLimit": 20, "ThrottlingBurstLimit": 50}},
    )


def test_siri_route_is_throttled_and_reads_quarto_profiles(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Stage",
        {"RouteSettings": {"POST /api/einkauf/quick": {"ThrottlingRateLimit": 1, "ThrottlingBurstLimit": 5}}},
    )
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Environment": {"Variables": Match.object_like({"QUICK_KEY_TABLE": "quarto"})}},
    )
    policies = template.find_resources("AWS::IAM::Policy")
    text = str(policies)
    assert ":table/quarto" in text


def test_lambda_may_ask_the_assistant_for_categories(template):
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Environment": {"Variables": Match.object_like({"ASSISTENT_FUNCTION": "quarto-assistent"})}},
    )
    text = str(template.find_resources("AWS::IAM::Policy"))
    assert "lambda:InvokeFunction" in text
    assert "function:quarto-assistent" in text


def test_lambda_knows_the_roles(template):
    fns = template.find_resources("AWS::Lambda::Function", {"Properties": {"Handler": "einkauf.api.handler"}})
    env = next(iter(fns.values()))["Properties"]["Environment"]["Variables"]
    assert "einkauf" in json.loads(env["ROLLEN"])["rollen"]["familie"]["bereiche"]
