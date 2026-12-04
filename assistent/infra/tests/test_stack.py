import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.assistent_stack import FUNCTION_NAME, AssistentStack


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
            "Timeout": 28,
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


def test_kein_http_api_und_kein_transcribe(template):
    assert template.find_resources("AWS::ApiGatewayV2::Api") == {}
    assert template.find_resources("AWS::SSM::Parameter") == {}
    assert "transcribe" not in str(template.find_resources("AWS::IAM::Policy"))


def test_darf_bedrock_aufrufen_ohne_schluessel(template):
    text = str(template.find_resources("AWS::IAM::Policy"))
    assert "bedrock:InvokeModel" in text
    assert "inference-profile/eu.anthropic.claude-haiku-5-5" in text
    assert "foundation-model/anthropic.claude-haiku-5-5" in text
    assert "inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0" in text
    assert "foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0" in text
    assert "ssm:GetParameter" not in text
