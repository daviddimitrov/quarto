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


@pytest.fixture(autouse=True)
def frei():
    claude._blocked.clear()
    yield
    claude._blocked.clear()


def test_kosten():
    assert claude.cost_of(usage()) == Decimal("0.00022")
    assert claude.cost_of(usage(0, 0, cache_creation_input_tokens=1000, cache_read_input_tokens=1000)) == Decimal(
        "0.0001485"
    )


class FakeMessages:
    def __init__(self, response=None, error=None, blocked=()):
        self.response, self.error, self.kwargs, self.blocked, self.calls = response, error, None, blocked, []

    def create(self, **kwargs):
        self.kwargs = kwargs
        self.calls.append(kwargs["model"])
        if self.error:
            raise self.error
        if kwargs["model"] in self.blocked:
            raise denied()
        return self.response


def denied(text="kein Zugang"):
    request = httpx2.Request("POST", "https://bedrock-runtime.eu-central-1.amazonaws.com/model/x/invoke")
    return anthropic.PermissionDeniedError(text, response=httpx2.Response(403, request=request), body=None)


def fake(stop="end_turn", text='{"a": 1}', error=None, blocked=()):
    content = [SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=text)]
    messages = FakeMessages(SimpleNamespace(stop_reason=stop, content=content, usage=usage()), error, blocked)
    return SimpleNamespace(messages=messages)


def test_ask():
    client = fake()
    answer = Claude(client=client).ask("sys", "user", {"type": "object"})
    assert answer.data == {"a": 1}
    assert answer.cost == Decimal("0.00022")
    kw = client.messages.kwargs
    assert kw["output_config"] == {"format": {"type": "json_schema", "schema": {"type": "object"}}}
    assert kw["model"] == "eu.anthropic.claude-haiku-5-5"
    assert kw["extra_body"] is None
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
    with pytest.raises(NoAccess, match="PermissionDeniedError: kein Zugang"):
        Claude(client=fake(error=denied())).ask("s", "u", {})


def test_ersatzmodell_wenn_haiku_5_5_gesperrt():
    client = fake(blocked={"eu.anthropic.claude-haiku-5-5"})
    answer = Claude(client=client).ask("s", "u", {})
    assert answer.data == {"a": 1}
    assert answer.cost == Decimal("0.0022")
    assert client.messages.calls == ["eu.anthropic.claude-haiku-5-5", "eu.anthropic.claude-haiku-4-5-20251001-v1:0"]
    assert client.messages.kwargs["extra_body"] == {"anthropic_version": "bedrock-2023-05-31"}
    # Beim nächsten Mal gleich das Ersatzmodell
    client.messages.calls.clear()
    Claude(client=client).ask("s", "u", {})
    assert client.messages.calls == ["eu.anthropic.claude-haiku-4-5-20251001-v1:0"]


def test_beide_gesperrt():
    client = fake(blocked={m.id for m in claude.MODELS})
    with pytest.raises(NoAccess):
        Claude(client=client).ask("s", "u", {})
    client.messages.calls.clear()
    with pytest.raises(NoAccess):
        Claude(client=client).ask("s", "u", {})
    assert client.messages.calls == ["eu.anthropic.claude-haiku-4-5-20251001-v1:0"]


def test_bedrock_client_in_frankfurt(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    client = Claude().client()
    assert isinstance(client, anthropic.AnthropicBedrock)
    assert client.base_url.host == "bedrock-runtime.eu-central-1.amazonaws.com"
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


def test_ask_mit_timeout_und_bildern():
    client = fake()
    options = {}

    def with_options(**kw):
        options.update(kw)
        return client

    client.with_options = with_options
    blocks = [{"type": "image", "source": {}}, {"type": "text", "text": "lies"}]
    Claude(client=client).ask("sys", blocks, {"type": "object"}, timeout=24.0)
    assert options == {"timeout": 24.0, "max_retries": 0}
    assert client.messages.kwargs["messages"] == [{"role": "user", "content": blocks}]
