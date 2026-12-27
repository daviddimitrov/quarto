import json
import pathlib

import pytest

import kinder
from conftest import call

BASE = "/user/{userId}/kinder"


@pytest.fixture(autouse=True)
def tag(monkeypatch):
    monkeypatch.setattr(kinder, "heute", lambda: "2027-01-10")


def load():
    return call(f"GET {BASE}")[1]


def neu(name="Kind A", **body):
    status, kind = call(f"POST {BASE}", {"name": name, **body})
    assert status == 200
    return kind["id"]


def put(kind_id, **body):
    return call(f"PUT {BASE}/{{kindId}}", body, path={"kindId": kind_id})


def test_kind_anlegen_umbenennen_loeschen(profile):
    a, b = neu(geburtstag="2024-02-29"), neu("Kind B")
    assert put(b, name=" Neuer  Name ")[1]["name"] == "Neuer Name"
    assert [(k["name"], k["geburtstag"]) for k in load()["kinder"]] == [("Kind A", "2024-02-29"), ("Neuer Name", "")]
    call(f"DELETE {BASE}/{{kindId}}", path={"kindId": a})
    assert [k["id"] for k in load()["kinder"]] == [b]
    assert put(a, name="Weg")[0] == 404
    assert len(load()["kinder"]) == 1


def test_noch_nicht_geboren(profile):
    a = neu(geburtstag="2027-04-15", erwartet=True)
    assert load()["kinder"][0]["erwartet"] is True
    geboren = put(a, geburtstag="2027-04-18", erwartet=False)[1]
    assert (geboren["geburtstag"], geboren["erwartet"]) == ("2027-04-18", False)


def test_nur_mitgeschickte_werte_aendern(profile, monkeypatch):
    a = neu()
    put(a, werte={"schuhe": "28", "allergien": "Nüsse\nNotfallset"})
    monkeypatch.setattr(kinder, "heute", lambda: "2027-06-01")
    werte = put(a, werte={"schuhe": "29", "kleidung": "116"})[1]["werte"]
    assert werte["schuhe"] == {"wert": "29", "stand": "2027-06-01"}
    assert werte["allergien"] == {"wert": "Nüsse\nNotfallset", "stand": "2027-01-10"}
    assert set(put(a, werte={"schuhe": "", "allergien": None})[1]["werte"]) == {"kleidung"}


def test_eigene_felder(profile):
    a = neu()
    put(a, felder={"f1": {"titel": "Einschlafen", "text": "zwei Bücher"}})
    put(a, felder={"f2": {"titel": "Trösten", "text": "Singen"}})
    assert set(load()["kinder"][0]["felder"]) == {"f1", "f2"}
    assert put(a, felder={"f1": None})[1]["felder"] == {"f2": {"titel": "Trösten", "text": "Singen"}}


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": " "},
        {"geburtstag": "31.12."},
        {"werte": {"quatsch": "1"}},
        {"werte": ["schuhe"]},
        {"werte": {"ausweis_bis": "bald"}},
        {"felder": {"a b": {"titel": "x", "text": "y"}}},
        {"felder": {"a": {"titel": "x", "text": ""}}},
        {"felder": {f"f{i}": None for i in range(51)}},
    ],
)
def test_ungueltige_angaben(profile, body):
    assert put(neu(), **body)[0] == 400


def test_kind_braucht_namen(profile):
    assert call(f"POST {BASE}", {"name": ""})[0] == 400


def test_kontakte(profile):
    a, b = neu(), neu("Kind B")
    praxis = {"rolle": "Kinderärztin", "name": "Dr. Muster", "telefon": "030 123", "website": "praxis.example"}
    kontakt = call(f"POST {BASE}/kontakte", {**praxis, "kinder": [a]})[1]
    assert (kontakt["website"], kontakt["kinder"]) == ("https://praxis.example", [a])
    pfad = {"kontaktId": kontakt["id"]}
    call(f"PUT {BASE}/kontakte/{{kontaktId}}", {**praxis, "telefon": "030 456", "kinder": [a, b]}, path=pfad)
    assert [(k["telefon"], k["kinder"]) for k in load()["kontakte"]] == [("030 456", [a, b])]

    for falsch in ({"kinder": []}, {"rolle": "", "name": ""}, {"website": "javascript:alert(1)"}):
        assert call(f"POST {BASE}/kontakte", {**praxis, "kinder": [a], **falsch})[0] == 400

    call(f"DELETE {BASE}/kontakte/{{kontaktId}}", path=pfad)
    assert load()["kontakte"] == []
    assert call(f"PUT {BASE}/kontakte/{{kontaktId}}", {**praxis, "kinder": [a]}, path=pfad)[0] == 404


def test_kontakt_bleibt_sichtbar_wenn_sein_kind_weg_ist(profile):
    a, b = neu(), neu("Kind B")
    call(f"POST {BASE}/kontakte", {"rolle": "Hebamme", "kinder": [a]})
    call(f"DELETE {BASE}/{{kindId}}", path={"kindId": a})
    assert load()["kontakte"][0]["kinder"] == [b]


def test_familie_darf_kinder():
    rollen = json.loads((pathlib.Path(__file__).parents[3] / "rollen.json").read_text())
    assert "kinder" in rollen["rollen"]["familie"]["bereiche"]
