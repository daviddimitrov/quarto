import io
import json
from datetime import date

import pytest

from haushalt import api, rueckblick
from test_api import call, seed


class FakeWriter:
    def __init__(self, sentences=None, error=None):
        self.sentences = sentences or ["Wir lagen 200 € unter Budget.", "Netflix ist 2 € teurer geworden."]
        self.error = error
        self.facts = []

    def write(self, data):
        self.facts.append(data)
        if self.error:
            raise rueckblick.Unavailable(self.error)
        return self.sentences


@pytest.fixture
def writer(monkeypatch):
    fake = FakeWriter()
    monkeypatch.setattr(api, "_writer", fake)
    return fake


def close_two_months(repo):
    seed(repo)
    call(repo, "PUT", "/api/contracts/netflix", {"name": "Netflix", "kind": "abo", "turnus": 1, "amount": 13})
    call(repo, "PUT", "/api/contracts/gez", {"name": "GEZ", "turnus": 3, "amount": 55.08})
    call(repo, "PUT", "/api/contracts/kfz", {"name": "Kfz", "turnus": 12, "amount": 600, "ends": "2027-01-15"})
    for month, life, fun in (("2026-08", 1400, 900), ("2026-09", 1700, 1000), ("2026-10", 1550, 1050)):
        call(repo, "PUT", f"/api/months/{month}", {"life_spent": life, "fun_spent": fun})
    call(repo, "PUT", "/api/months/2026-09", {"balances": {"hohe_kante": 13500, "etf": 900}})
    call(repo, "PUT", "/api/months/2026-10", {"balances": {"hohe_kante": 14000, "etf": 1000}})
    # Oktober: Verträge abgehakt → Stand wird gemerkt
    status, october = call(repo, "PUT", "/api/months/2026-10", {"steps": {"vertraege": True}})
    assert status == 200
    assert october["vertraege"]["netflix"] == {"name": "Netflix", "monthly": 13}
    assert october["vertraege"]["gez"]["monthly"] == 18.36
    # November: Netflix teurer, GEZ gekündigt, Streaming neu
    call(repo, "PUT", "/api/contracts/netflix", {"name": "Netflix", "kind": "abo", "turnus": 1, "amount": 15})
    call(repo, "PUT", "/api/contracts/gez", {"name": "GEZ", "turnus": 3, "amount": 55.08, "active": False})
    call(repo, "PUT", "/api/contracts/disney", {"name": "Disney+", "kind": "abo", "turnus": 1, "amount": 10})
    call(repo, "PUT", "/api/months/2026-11", {"life_spent": 1500, "fun_spent": 1000, "abo_checks": {"disney": "keep"}})
    call(repo, "PUT", "/api/months/2026-11", {"balances": {"hohe_kante": 14500, "etf": 900}})


def test_rueckblick_rechnet_fakten_und_speichert(repo, writer, monkeypatch):
    close_two_months(repo)
    monkeypatch.setattr(api, "date", type("D", (), {"today": staticmethod(lambda: date(2026, 12, 4))}))
    status, body = call(repo, "POST", "/api/months/2026-11/rueckblick")
    assert status == 200, body
    assert body == {"saetze": writer.sentences, "erstellt": "2026-12-04"}

    facts = writer.facts[0]
    assert facts["monat"] == "November 2026"
    spending = facts["ausgaben"]
    assert spending["life"] == 1500
    assert spending["bilanz"] == 200
    assert spending["vormonat"] == {"life": 1550, "fun": 1050}
    assert spending["schnitt_letzte_3_monate"] == {"life": 1550, "fun": 983.33}
    assert spending["ueberwiesen"] == {"Urlaub": 160, "Quatschgeld": 40}
    fixed = facts["fixkosten"]
    assert fixed["vormonat_pro_monat"] == 2081.36
    assert fixed["jetzt_pro_monat"] == 2075
    changes = {c["vertrag"]: c for c in fixed["aenderungen"]}
    assert changes["Netflix"] == {"vertrag": "Netflix", "vorher_pro_monat": 13, "jetzt_pro_monat": 15, "differenz": 2}
    assert changes["Disney+"]["neu"] is True
    assert changes["GEZ"]["weggefallen"] is True
    assert facts["vertraege_enden_bald"] == [{"vertrag": "Kfz", "endet_am": "2027-01-15", "in_wochen": 6}]
    assert facts["vermoegen"] == {"stand": 15400, "veraenderung": 400, "veraenderung_vormonat": 600}
    assert facts["sparziele"][0]["ziel"] == "Hohe Kante"

    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert view["rueckblick"]["saetze"] == writer.sentences
    _, state = call(repo, "GET", "/api/state")
    assert "netflix" in state["months"]["2026-11"]["vertraege"]


def test_rueckblick_ohne_vormonat_und_ausgaben(repo, writer):
    seed(repo)
    status, _ = call(repo, "POST", "/api/months/2026-11/rueckblick")
    assert status == 409
    call(repo, "PUT", "/api/months/2026-11", {"life_spent": 1500, "fun_spent": 1000})
    status, _ = call(repo, "POST", "/api/months/2026-11/rueckblick")
    assert status == 200
    facts = writer.facts[0]
    assert "aenderungen" not in facts["fixkosten"]
    assert "vormonat" not in facts["ausgaben"]
    assert "vermoegen" not in facts


def test_rueckblick_fehler_kommt_in_der_app_an(repo, monkeypatch):
    seed(repo)
    call(repo, "PUT", "/api/months/2026-11", {"life_spent": 1500, "fun_spent": 1000})
    monkeypatch.setattr(api, "_writer", FakeWriter(error="Budget leer"))
    status, body = call(repo, "POST", "/api/months/2026-11/rueckblick")
    assert (status, body) == (503, {"error": "Budget leer"})
    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert view["rueckblick"] is None


class FakeLambda:
    def __init__(self, answer=None, error=None, function_error=False):
        self.answer, self.error, self.function_error = answer, error, function_error
        self.calls = []

    def invoke(self, FunctionName, Payload):
        self.calls.append((FunctionName, json.loads(Payload)))
        if self.error:
            raise self.error
        res = {"Payload": io.BytesIO(json.dumps(self.answer).encode())}
        if self.function_error:
            res["FunctionError"] = "Unhandled"
        return res


def test_writer_ruft_den_assistenten():
    client = FakeLambda({"saetze": ["a", "b"]})
    sentences = rueckblick.Writer(client).write({"monat": "November 2026"})
    assert sentences == ["a", "b"]
    assert client.calls == [("quarto-assistent", {"aktion": "rueckblick", "fakten": {"monat": "November 2026"}})]


@pytest.mark.parametrize(
    ("client", "message"),
    [
        (FakeLambda({"error": "budget"}), "KI-Budget"),
        (FakeLambda({"error": "zugang"}), "Bedrock"),
        (FakeLambda({"error": "unbekannte Aktion"}), "nicht geklappt"),
        (FakeLambda({"saetze": ["a"]}, function_error=True), "nicht geklappt"),
        (FakeLambda(error=TimeoutError("weg")), "nicht geklappt"),
    ],
)
def test_writer_fehler(client, message):
    with pytest.raises(rueckblick.Unavailable, match=message):
        rueckblick.Writer(client).write({"monat": "x"})


def test_label():
    assert rueckblick.label("2026-03") == "März 2026"
