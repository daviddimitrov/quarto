from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

from assistent import budget as budget_mod
from assistent import claude
from assistent.claude import Claude, Failed, NoAccess


def usage(i=1000, o=200, **kw):
    return SimpleNamespace(input_tokens=i, output_tokens=o, **kw)


def test_kosten():
    assert claude.cost_of(usage()) == Decimal("0.00022")
    assert claude.cost_of(usage(0, 0, cache_creation_input_tokens=1000, cache_read_input_tokens=1000)) == Decimal(
        "0.0001485"
    )


class FakeMessages:
    def __init__(self, response=None, error=None):
        self.response, self.error, self.kwargs = response, error, None

    def create(self, **kwargs):
        self.kwargs = kwargs
        if self.error:
            raise self.error
        return self.response


def fake(stop="end_turn", text='{"a": 1}', error=None):
    content = [SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=text)]
    messages = FakeMessages(SimpleNamespace(stop_reason=stop, content=content, usage=usage()), error)
    return SimpleNamespace(messages=messages)


def test_ask():
    client = fake()
    answer = Claude(client=client).ask("sys", "user", {"type": "object"})
    assert answer.data == {"a": 1}
    assert answer.cost == Decimal("0.00022")
    kw = client.messages.kwargs
    assert kw["model"] == "anthropic.claude-haiku-5-5"
    assert kw["output_config"] == {"effort": "low", "format": {"type": "json_schema", "schema": {"type": "object"}}}
    assert kw["messages"] == [{"role": "user", "content": "user"}]


def test_ask_ablehnung_und_fehler():
    assert Claude(client=fake(stop="refusal")).ask("s", "u", {}).data is None
    assert Claude(client=fake(text="[1]")).ask("s", "u", {}).data is None
    with pytest.raises(Failed):
        Claude(client=fake(stop="max_tokens")).ask("s", "u", {})
    with pytest.raises(Failed):
        Claude(client=fake(text="kein json")).ask("s", "u", {})
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    with pytest.raises(Failed):
        Claude(client=fake(error=anthropic.APIConnectionError(request=request))).ask("s", "u", {})


def test_kein_modellzugang():
    request = httpx2.Request("POST", "https://bedrock-mantle.eu-west-1.api.aws/anthropic/v1/messages")
    response = httpx2.Response(403, request=request)
    error = anthropic.PermissionDeniedError("kein Zugang", response=response, body=None)
    with pytest.raises(NoAccess, match="PermissionDeniedError: kein Zugang"):
        Claude(client=fake(error=error)).ask("s", "u", {})


def test_bedrock_client_in_irland(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    client = Claude().client()
    assert isinstance(client, anthropic.AnthropicBedrockMantle)
    assert str(client.base_url) == "https://bedrock-mantle.eu-west-1.api.aws/anthropic/"
    assert Claude(client=client).client() is client


def test_budget(budget):
    assert budget.spent() == 0
    assert not budget.exhausted()
    assert budget.add(Decimal("0.6")) == Decimal("0.6")
    assert budget.add(Decimal("0.4")) == Decimal("1.0")
    assert budget.exhausted()


def test_monat_in_berlin():
    # Silvester 23:30 UTC ist in Berlin schon Neujahr
    assert budget_mod.month(datetime.fromisoformat("2026-12-31T23:30:00+00:00")) == "2027-01"


def test_budget_aus_umgebung(monkeypatch, table):
    monkeypatch.setenv("MONTHLY_LIMIT_USD", "2.50")
    monkeypatch.setenv("TABLE_NAME", "t")
    b = budget_mod.Budget()
    assert b.limit == Decimal("2.50")
    assert b.spent() == 0
