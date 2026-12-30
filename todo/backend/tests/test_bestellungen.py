"""Bestellungen aus Gmail. Alle Shops und Beträge sind Beispiele, der Assistent ist gemockt."""

import io
import json
from datetime import date

import boto3
import pytest

import api
import bestellungen
from collect_today import collect_for_user, query_all
from conftest import USER, call

GET = "GET /user/{userId}/bestellungen"
PUT = "PUT /user/{userId}/bestellungen/{bestellId}"


def daten(**felder):
    return {
        "art": "bestellung",
        "shop": "Zalando",
        "nummer": "100-1",
        "betrag": 89.95,
        "zu_bezahlen": False,
        "bezahlen_bis": None,
        "rueckgabe_bis": None,
        "rueckgabe_tage": None,
        "rueckgabe_moeglich": True,
        **felder,
    }


@pytest.fixture
def am(monkeypatch, profile):
    def set_day(iso):
        monkeypatch.setattr(bestellungen, "heute", lambda: date.fromisoformat(iso))

    set_day("2027-03-01")
    return set_day


def mail(tag, **felder):
    bestellungen.eintragen(USER, daten(**felder), date.fromisoformat(tag))


def items(prefix):
    return [i for i in query_all(f"USER#{USER}") if i["SK"].startswith(prefix)]


def test_frage_fuenf_tage_nach_versand_bis_zur_frist(am):
    mail("2027-03-01", rueckgabe_tage=30)
    mail("2027-03-02", art="versand", betrag=None)
    assert len(items("BESTELLUNG#")) == 1
    am("2027-03-06")
    assert call(GET) == (200, [])
    am("2027-03-07")
    [frage] = call(GET)[1]
    assert {k: frage[k] for k in ("shop", "betrag", "bis", "geschaetzt")} == {
        "shop": "Zalando",
        "betrag": 89.95,
        "bis": "2027-04-01",
        "geschaetzt": False,
    }
    am("2027-04-02")
    assert call(GET) == (200, [])


def test_ohne_versandmail_und_ohne_frist(am):
    mail("2027-03-01")
    am("2027-03-10")
    assert call(GET) == (200, [])
    am("2027-03-11")
    [frage] = call(GET)[1]
    assert (frage["bis"], frage["geschaetzt"]) == ("2027-03-15", True)


def test_keine_frage_ohne_rueckgabe(am):
    mail("2027-03-01", rueckgabe_moeglich=False)
    am("2027-03-12")
    assert call(GET) == (200, [])


def test_bezahlen_nur_einmal_und_frist_wird_nachgetragen(am):
    mail("2027-03-01", zu_bezahlen=True)
    [todo] = items("TASK#")
    assert (todo["name"], todo["deadline"], todo["due_date"]) == (
        "Zalando bezahlen (89,95 €)",
        "2027-03-15",
        "2027-03-02",
    )
    # Klarna nennt eine eigene Nummer, Betrag und Shop passen
    mail("2027-03-03", art="rechnung", nummer="K-77", zu_bezahlen=True, bezahlen_bis="2027-04-01")
    [todo] = items("TASK#")
    assert todo["deadline"] == "2027-04-01"
    assert len(items("BESTELLUNG#")) == 1


def test_erledigte_rechnung_kommt_nicht_wieder(am, db):
    mail("2027-03-01", zu_bezahlen=True)
    db.delete_item(Key={"PK": f"USER#{USER}", "SK": items("TASK#")[0]["SK"]})
    mail("2027-03-10", art="rechnung", zu_bezahlen=True, bezahlen_bis="2027-04-01")
    assert items("TASK#") == []


def test_zweite_bestellung_im_selben_shop_bleibt_getrennt(am):
    mail("2027-03-01")
    mail("2027-03-02", nummer="100-2")
    mail("2027-03-02", nummer="", betrag=12.0)
    mail("2027-03-02", nummer="", betrag=5.0, shop="Thalia")
    assert len(items("BESTELLUNG#")) == 4


def test_etwas_zurueck_legt_todo_an_und_aendert_die_rechnung(am):
    mail("2027-03-01", art="versand", zu_bezahlen=True, rueckgabe_bis="2027-03-28")
    am("2027-03-06")
    [frage] = call(GET)[1]
    assert call(PUT, {"antwort": "zurueck"}, path={"bestellId": frage["id"]}) == (200, [])
    # Doppelt getippt ändert nichts mehr
    assert call(PUT, {"antwort": "behalten"}, path={"bestellId": frage["id"]}) == (200, [])
    todos = {t["name"]: t["deadline"] for t in items("TASK#")}
    assert todos == {"Zalando zurückschicken": "2027-03-28", "Zalando bezahlen (minus Rückgabe)": "2027-03-15"}


def test_behalten_legt_nichts_an(am):
    mail("2027-03-01", art="versand")
    am("2027-03-06")
    [frage] = call(GET)[1]
    assert call(PUT, {"antwort": "behalten"}, path={"bestellId": frage["id"]}) == (200, [])
    assert items("TASK#") == []


def test_antwort_wird_geprueft(am):
    assert call(PUT, {"antwort": "vielleicht"}, path={"bestellId": "x"})[0] == 400
    assert call(PUT, {"antwort": "behalten"}, path={"bestellId": "x"})[0] == 404


def test_storno_raeumt_auf(am):
    mail("2027-03-01", zu_bezahlen=True)
    mail("2027-03-02", art="storno")
    mail("2027-03-02", art="storno", nummer="unbekannt")
    assert items("TASK#") == items("BESTELLUNG#") == []


def test_nachtlauf_nicht_heute_kommt_wieder_und_altes_geht(db, profile):
    db.put_item(
        Item={
            "PK": f"USER#{USER}",
            "SK": "TASK#t",
            "id": "t",
            "name": "X bezahlen",
            "spontan": True,
            "today": 0,
            "deadline": "2099-01-01",
        }
    )
    db.put_item(Item={"PK": f"USER#{USER}", "SK": "BESTELLUNG#alt", "id": "alt", "bestellt": "2020-01-01"})
    collect_for_user(USER, nightly=True)
    assert items("TASK#")[0]["today"] == 1
    assert items("BESTELLUNG#") == []


# ---------- Eingang vom Skript ----------


@pytest.fixture
def skript(am, monkeypatch):
    """Schickt eine Mail wie das Apps Script. `antwort` ist die Antwort des Assistenten."""
    ssm = boto3.client("ssm")
    ssm.put_parameter(Name=bestellungen.KEY_PARAM, Value="geheim\n", Type="SecureString")
    monkeypatch.setenv("HAUSHALT_USER", "david")
    assistent = {"antwort": {"bestellung": daten()}, "fragen": []}
    echt = boto3.client

    class Lambda:
        def invoke(self, FunctionName, Payload):  # noqa: N803 - Name von boto3
            assistent["fragen"].append(json.loads(Payload))
            if isinstance(assistent["antwort"], Exception):
                raise assistent["antwort"]
            return {"Payload": io.BytesIO(json.dumps(assistent["antwort"]).encode())}

    monkeypatch.setattr(bestellungen.boto3, "client", lambda n, **k: Lambda() if n == "lambda" else echt(n, **k))

    def senden(key="geheim", body=None):
        body = body or {"von": "a", "betreff": "b", "datum": "2027-03-01", "text": "c"}
        event = {"routeKey": "POST /bestellmail", "headers": {"X-Quarto-Key": key}, "body": json.dumps(body)}
        return api.lambda_handler(event, None)["statusCode"]

    assistent["senden"] = senden
    yield assistent
    ssm.delete_parameter(Name=bestellungen.KEY_PARAM)


def test_mail_wird_eingetragen(skript):
    assert skript["senden"]() == 200
    assert skript["fragen"] == [
        {"aktion": "bestellung", "von": "a", "betreff": "b", "datum": "2027-03-01", "text": "c"}
    ]
    [b] = items("BESTELLUNG#")
    assert "text" not in b
    assert b["shop"] == "Zalando"


def test_falscher_schluessel_und_nicht_eingerichtet(skript, monkeypatch):
    assert skript["senden"](key="falsch") == 403
    assert skript["senden"](key="ä") == 403
    monkeypatch.setattr(bestellungen, "schluessel", lambda: None)
    assert skript["senden"](key="") == 403
    assert skript["fragen"] == []


def test_keine_bestellmail_und_fehler(skript):
    skript["antwort"] = {"bestellung": None}
    assert skript["senden"]() == 200
    assert items("BESTELLUNG#") == []
    for antwort, status in (
        ({"fehler": "budget"}, 503),
        ({"fehler": "fehler"}, 502),
        (RuntimeError("weg"), 503),
    ):
        skript["antwort"] = antwort
        assert skript["senden"]() == status
    assert skript["senden"](body={"von": "a"}) == 400
