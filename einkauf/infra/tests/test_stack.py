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
    template.resource_count_is("AWS::ApiGatewayV2::Route", 1)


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
