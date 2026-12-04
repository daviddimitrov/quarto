import base64
import json
from decimal import Decimal

import pytest

from assistent import api, siri, sprache
from assistent.claude import Answer, Failed, NoAccess

KEY = "geheimer-schluessel"


class FakeClaude:
    def __init__(self, data=None, cost=Decimal("0.002"), error=None):
        self.data, self.cost, self.error = data, cost, error
        self.calls = []

    def ask(self, system, user, schema, max_tokens=2000):
        self.calls.append({"system": system, "user": user, "schema": schema, "max_tokens": max_tokens})
        if self.error:
            raise self.error
        return Answer(self.data, self.cost)


class FakeTable:
    def __init__(self, hashes):
        self.items = [{"PK": f"USER#u{i}", "SK": "PROFILE", "quick_key_hash": h} for i, h in enumerate(hashes)]

    def scan(self, **kwargs):
        return {"Items": self.items}


@pytest.fixture
def sent():
    return []


def deps_with(budget, sent, **kw):
    def sender(bereich, satz, key):
        sent.append((bereich, satz, key))
        return f"{bereich}: ok."

    return api.Deps(
        claude=FakeClaude(**kw), budget=budget, keys=siri.KeyCheck(FakeTable([siri.hash_key(KEY)])), sender=sender
    )


def http(path, body, *, method="POST", headers=None, raw=None, b64=False):
    text = raw if raw is not None else json.dumps(body)
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "headers": headers or {},
        "body": base64.b64encode(text.encode()).decode() if b64 else text,
        "isBase64Encoded": b64,
    }


PLAN_BODY = {"text": "Küche saugen ist erledigt", "aufgaben": {"heute": [{"id": "t1", "name": "Küche saugen"}]}}
ANSWER = {
    "antwort": "Ich hake Küche saugen ab.",
    "aktionen": [
        {
            "typ": "aufgabe_erledigt",
            "ref": "h1",
            "name": "",
            "menge": "",
            "einheit": "",
            "deadline": "",
            "arbeit": False,
        }
    ],
}


def call(deps, event):
    res = api.handler(event, deps=deps)
    ctype = res["headers"]["content-type"]
    return res["statusCode"], (json.loads(res["body"]) if ctype == "application/json" else res["body"])


def test_plan(budget, sent):
    deps = deps_with(budget, sent, data=ANSWER)
    status, body = call(deps, http("/api/assistent/plan", PLAN_BODY, b64=True))
    assert status == 200
    assert body["antwort"] == "Ich hake Küche saugen ab."
    assert body["aktionen"] == [
        {"typ": "aufgabe_erledigt", "ref": "t1", "liste": "heute", "text": "Erledigt: Küche saugen"}
    ]
    assert body["budget"] == {"verbraucht": 0.002, "grenze": 1.0}
    assert "Küche saugen ist erledigt" in deps.claude.calls[0]["user"]
    assert budget.spent() == Decimal("0.002")


def test_plan_ohne_antworttext(budget, sent):
    data = {"antwort": " ", "aktionen": ANSWER["aktionen"]}
    assert call(deps_with(budget, sent, data=data), http("/api/assistent/plan", PLAN_BODY))[1]["antwort"] == (
        "Soll ich das so machen?"
    )
    data = {"antwort": "", "aktionen": []}
    assert call(deps_with(budget, sent, data=data), http("/api/assistent/plan", PLAN_BODY))[1]["antwort"] == (
        "Das habe ich nicht verstanden."
    )


def test_plan_abgelehnt(budget, sent):
    status, body = call(deps_with(budget, sent, data=None), http("/api/assistent/plan", PLAN_BODY))
    assert status == 200
    assert body["aktionen"] == []
    assert budget.spent() == Decimal("0.002")


@pytest.mark.parametrize(("raw", "status"), [("[]", 400), ("kaputt", 400), (json.dumps({"text": "  "}), 400)])
def test_plan_falsche_eingabe(budget, sent, raw, status):
    assert call(deps_with(budget, sent), http("/api/assistent/plan", None, raw=raw))[0] == status


@pytest.mark.parametrize(("error", "status"), [(NoAccess(), 503), (Failed(), 502)])
def test_plan_ohne_claude(budget, sent, error, status):
    code, body = call(deps_with(budget, sent, error=error), http("/api/assistent/plan", PLAN_BODY))
    assert code == status
    assert body["error"]
    assert budget.spent() == 0


def test_plan_zeigt_grund_von_bedrock(budget, sent):
    error = NoAccess("NotFoundError: model not found")
    code, body = call(deps_with(budget, sent, error=error), http("/api/assistent/plan", PLAN_BODY))
    assert code == 503
    assert body["error"] == f"{api.NO_ACCESS} (NotFoundError: model not found)"


def test_budget_aufgebraucht(budget, sent):
    budget.add(Decimal("1.00"))
    deps = deps_with(budget, sent, data=ANSWER)
    assert call(deps, http("/api/assistent/plan", PLAN_BODY))[0] == 429
    status, text = call(deps, http("/api/assistent/quick", {"text": "Milch"}, headers={"X-Quarto-Key": KEY}))
    assert (status, text) == (200, api.EMPTY)
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": ["a"]}, deps=deps) == {
        "kategorien": {}
    }
    assert deps.claude.calls == []


def test_unbekannte_route(budget, sent):
    assert call(deps_with(budget, sent), http("/api/assistent/plan", {}, method="GET"))[0] == 404


SPLIT = {
    "befehle": [
        {"bereich": "einkauf", "satz": "Milch und Eier"},
        {"bereich": "todo", "satz": "Müll rausbringen bis morgen"},
        {"bereich": "finanzen", "satz": "x"},
        {"bereich": "todo", "satz": " "},
        "kaputt",
    ],
    "antwort": "",
}


def test_siri(budget, sent):
    deps = deps_with(budget, sent, data=SPLIT)
    event = http("/api/assistent/quick", {"text": "Milch und Eier und erinner mich morgen an den Müll"})
    event["headers"] = {"X-Quarto-Key": KEY}
    status, text = call(deps, event)
    assert (status, text) == (200, "einkauf: ok. todo: ok.")
    assert sent == [("einkauf", "Milch und Eier", KEY), ("todo", "Müll rausbringen bis morgen", KEY)]
    assert deps.claude.calls[0]["user"] == "Milch und Eier und erinner mich morgen an den Müll"


def test_siri_klartext_und_hinweis(budget, sent):
    deps = deps_with(budget, sent, data={"befehle": [], "antwort": "Finanzen kann ich nicht."})
    event = http("/api/assistent/quick", None, raw="Wie viel Geld habe ich?", headers={"x-quarto-key": KEY})
    assert call(deps, event) == (200, "Finanzen kann ich nicht.")
    deps = deps_with(budget, sent, data={"befehle": [], "antwort": ""})
    assert call(deps, event) == (200, "Ich habe nichts verstanden.")
    deps = deps_with(budget, sent, data=None)
    assert call(deps, event) == (200, "Dabei kann ich nicht helfen.")


def test_siri_schluessel_und_fehler(budget, sent):
    deps = deps_with(budget, sent, data=SPLIT)
    assert call(deps, http("/api/assistent/quick", {"text": "Milch"}))[0] == 403
    assert call(deps, http("/api/assistent/quick", {"text": "Milch"}, headers={"X-Quarto-Key": "falsch"}))[0] == 403
    assert call(deps, http("/api/assistent/quick", {"text": ""}, headers={"X-Quarto-Key": KEY}))[0] == 400
    for error, text in ((NoAccess(), api.NO_ACCESS), (Failed(), api.FAILED)):
        deps = deps_with(budget, sent, error=error)
        assert call(deps, http("/api/assistent/quick", {"text": "Milch"}, headers={"X-Quarto-Key": KEY})) == (200, text)
    assert sent == []


CATS = [{"key": "kuehlregal", "label": "Kühlregal"}, {"key": "drogerie", "label": "Drogerie"}, "sonstiges"]


def test_kategorie(budget, sent):
    data = {
        "zuordnung": [
            {"artikel": "hafermilch", "kategorie": "kuehlregal"},
            {"artikel": "Klopapier", "kategorie": "drogerie"},
            {"artikel": "Klopapier", "kategorie": "sonstiges"},
            {"artikel": "Erfunden", "kategorie": "drogerie"},
            {"artikel": "Brot", "kategorie": "baeckerei"},
            "kaputt",
        ]
    }
    deps = deps_with(budget, sent, data=data)
    event = {
        "aktion": "kategorie",
        "artikel": ["Hafermilch", "Klopapier", "Brot", "Hafermilch", ""],
        "kategorien": CATS,
    }
    assert api.handler(event, deps=deps) == {"kategorien": {"Hafermilch": "kuehlregal", "Klopapier": "drogerie"}}
    call_ = deps.claude.calls[0]
    assert call_["schema"]["properties"]["zuordnung"]["items"]["properties"]["kategorie"]["enum"] == [
        "kuehlregal",
        "drogerie",
        "sonstiges",
    ]
    assert "- kuehlregal: Kühlregal" in call_["user"]
    assert "- Brot" in call_["user"]
    assert budget.spent() == Decimal("0.002")


def test_kategorie_leer_oder_fehler(budget, sent):
    deps = deps_with(budget, sent, error=Failed())
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": CATS}, deps=deps) == {
        "kategorien": {}
    }
    assert api.handler({"aktion": "kategorie", "artikel": [], "kategorien": CATS}, deps=deps) == {"kategorien": {}}
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": "x"}, deps=deps) == {
        "kategorien": {}
    }
    deps = deps_with(budget, sent, data=None)
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": CATS}, deps=deps) == {
        "kategorien": {}
    }


AUDIO = base64.b64encode(b"\x01\x00" * 16_000 * 2).decode()
AUDIO_BODY = {"audio": AUDIO, "aufgaben": PLAN_BODY["aufgaben"]}


def test_plan_mit_aufnahme(budget, sent):
    deps = deps_with(budget, sent, data=ANSWER)
    heard = []
    deps.transcribe = lambda pcm: heard.append(len(pcm)) or "Küche saugen ist erledigt"
    status, body = call(deps, http("/api/assistent/plan", AUDIO_BODY))
    assert status == 200
    assert body["text"] == "Küche saugen ist erledigt"
    assert body["aktionen"][0]["ref"] == "t1"
    assert heard == [64_000]
    assert "Küche saugen ist erledigt" in deps.claude.calls[0]["user"]
    # 15 Sekunden Transcribe (Minimum) plus Claude
    assert budget.spent() == Decimal("0.002") + sprache.cost_of(b"\x00" * 64_000)


def test_plan_aufnahme_ohne_sprache(budget, sent):
    deps = deps_with(budget, sent, data=ANSWER)
    deps.transcribe = lambda pcm: ""
    status, body = call(deps, http("/api/assistent/plan", AUDIO_BODY))
    assert (status, body["error"]) == (400, api.NOT_HEARD)
    assert deps.claude.calls == []
    assert budget.spent() > 0


def test_plan_aufnahme_kaputt(budget, sent):
    deps = deps_with(budget, sent, data=ANSWER)
    status, body = call(deps, http("/api/assistent/plan", {"audio": "???"}))
    assert (status, body["error"]) == (400, api.NOT_HEARD)
    assert budget.spent() == 0


def test_plan_transcribe_weg(budget, sent):
    deps = deps_with(budget, sent, data=ANSWER)

    def broken(pcm):
        raise sprache.Failed

    deps.transcribe = broken
    status, body = call(deps, http("/api/assistent/plan", AUDIO_BODY))
    assert (status, body["error"]) == (502, api.NO_SPEECH)
    assert budget.spent() == 0
