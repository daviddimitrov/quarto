import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.assistent_stack import API_HOST_PARAM, FUNCTION_NAME, AssistentStack


@pytest.fixture(scope="module")
def template() -> Template:
    # Ohne Bundling: das SDK wird nur beim echten Synth für arm64 eingepackt
    app = cdk.App(context={"aws:cdk:bundling-stacks": []})
    stack = AssistentStack(app, "Test", env=cdk.Environment(account="123456789012", region="eu-central-1"))
    return Template.from_stack(stack)


def test_lambda_hat_festen_namen_und_grenze(template):
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "FunctionName": FUNCTION_NAME,
            "Handler": "assistent.api.handler",
            "Architectures": ["arm64"],
            "Timeout": 25,
            "Environment": {
                "Variables": Match.object_like(
                    {
                        "MONTHLY_LIMIT_USD": "1.00",
                        "BEDROCK_REGION": "eu-central-1",
                    }
                )
            },
        },
    )


def test_plan_braucht_login_siri_nicht(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "POST /api/assistent/plan", "AuthorizationType": "JWT"}
    )
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "POST /api/assistent/quick", "AuthorizationType": "NONE"}
    )
    assert len(template.find_resources("AWS::ApiGatewayV2::Route")) == 2


def test_drosselung(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Stage",
        {
            "DefaultRouteSettings": {"ThrottlingRateLimit": 2, "ThrottlingBurstLimit": 5},
            "RouteSettings": {"POST /api/assistent/quick": {"ThrottlingRateLimit": 1, "ThrottlingBurstLimit": 3}},
        },
    )


def test_darf_bedrock_aufrufen_ohne_schluessel(template):
    text = str(template.find_resources("AWS::IAM::Policy"))
    assert "bedrock:InvokeModel" in text
    assert "inference-profile/eu.anthropic.claude-haiku-5-5" in text
    assert "foundation-model/anthropic.claude-haiku-5-5" in text
    assert "inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0" in text
    assert "foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0" in text
    assert "transcribe:StartStreamTranscription" in text
    assert "ssm:GetParameter" not in text


def test_api_host_fuer_cloudfront(template):
    template.has_resource_properties("AWS::SSM::Parameter", {"Name": API_HOST_PARAM})
