"""Google-Kalender für „Morgen planen“: Zeiten, Zusammenführen, Ausfälle. Google selbst ist gemockt."""

import urllib.error
from datetime import date

import boto3
import pytest

import api
import kalender
import morgen
from conftest import call

GET = "GET /user/{userId}/morgen/termine"
TAG = date(2026, 12, 29)


def zeit(start, ende, name="Termin", wer="", uid=None):
    return {"uid": uid or name, "name": name, "wer": wer, "ganztag": False, "start": start, "ende": ende}


def ganztag(start, ende, name):
    return {**zeit(start, ende, name), "ganztag": True}


@pytest.fixture
def google(profile, monkeypatch):
    """Adresse in SSM und die Antwort des Apps Scripts. Eine Exception als `fehler` wird geworfen."""
    ssm = boto3.client("ssm")
    ssm.put_parameter(Name=kalender.URL_PARAM, Value="https://script.google.com/macros/s/x/exec\n", Type="SecureString")
    antwort = {"events": [], "fehlt": [], "urls": [], "fehler": None, "aussetzer": []}

    def anfrage(url, sekunden):
        antwort["urls"].append(url)
        if antwort["fehler"]:
            raise antwort["fehler"]
        if antwort["aussetzer"]:
            raise antwort["aussetzer"].pop()
        return antwort

    monkeypatch.setattr(kalender.time, "sleep", lambda s: None)

    monkeypatch.setattr(kalender, "anfrage", anfrage)
    monkeypatch.setattr(morgen, "morgen", lambda: TAG)
    monkeypatch.setenv("HAUSHALT_USER", "david")
    yield antwort
    ssm.delete_parameter(Name=kalender.URL_PARAM)


def test_ganztaegig_zuerst_dann_nach_uhrzeit(google):
    google["events"] = [
        zeit("2026-12-29T17:00:00.000Z", "2026-12-29T18:30:00.000Z", "Yoga", "Judith"),
        zeit("2026-12-29T08:00:00.000Z", "2026-12-29T08:45:00.000Z", "Kinderarzt"),
        ganztag("2026-12-29", "2026-12-30", "Geburtstag"),
        ganztag("2026-12-28", "2026-12-29", "gestern"),
    ]
    status, body = call(GET)
    assert status == 200
    assert body == {
        "termine": [
            {"name": "Geburtstag", "wer": None, "von": None, "bis": None},
            {"name": "Kinderarzt", "wer": None, "von": "09:00", "bis": "09:45"},
            {"name": "Yoga", "wer": "Judith", "von": "18:00", "bis": "19:30"},
        ],
        "fehler": False,
    }
    assert google["urls"] == [
        "https://script.google.com/macros/s/x/exec"
        "?von=2026-12-29T00%3A00%3A00%2B01%3A00&bis=2026-12-30T00%3A00%3A00%2B01%3A00"
    ]


def test_heute_statt_morgen(google, monkeypatch):
    monkeypatch.setattr(api, "today", lambda: date(2026, 12, 28))
    google["events"] = [ganztag("2026-12-28", "2026-12-29", "heute"), ganztag("2026-12-29", "2026-12-30", "morgen")]
    assert [t["name"] for t in call(GET, query={"tag": "heute"})[1]["termine"]] == ["heute"]
    assert "?von=2026-12-28T" in google["urls"][0]


def test_gleicher_termin_nur_einmal(google):
    von, bis = "2026-12-29T08:00:00.000Z", "2026-12-29T09:00:00.000Z"
    google["events"] = [zeit(von, bis, "Kita", uid="a"), zeit(von, bis, "Kita", "Judith", uid="a")]
    assert [(t["name"], t["wer"]) for t in call(GET)[1]["termine"]] == [("Kita", None)]


def test_fehlender_kalender_und_ausfall_werden_gemeldet(google, capsys):
    google["events"] = [zeit("2026-12-29T08:00:00.000Z", "2026-12-29T09:00:00.000Z")]
    google["fehlt"] = ["Zweiter Kalender"]
    body = call(GET)[1]
    assert len(body["termine"]) == 1
    assert body["fehler"] is True
    google["fehler"] = urllib.error.HTTPError(google["urls"][0], 403, "gesperrt", {}, None)
    assert call(GET) == (200, {"termine": [], "fehler": True})
    assert "macros" not in capsys.readouterr().out


def test_aussetzer_von_google_werden_wiederholt(google):
    google["events"] = [zeit("2026-12-29T08:00:00.000Z", "2026-12-29T09:00:00.000Z")]
    html_statt_json = ValueError("Expecting value")
    google["aussetzer"] = [html_statt_json, urllib.error.HTTPError("x", 404, "weg", {}, None)]
    body = call(GET)[1]
    assert len(body["termine"]) == 1
    assert body["fehler"] is False
    assert len(google["urls"]) == 3


def test_ueber_mitternacht_und_mehrtaegig():
    def zeiten(start, ende):
        t = kalender.termin(zeit(start, ende), TAG)
        return t and (t["von"], t["bis"])

    assert zeiten("2026-12-28T22:00:00+01:00", "2026-12-29T01:00:00+01:00") == ("00:00", "01:00")
    assert zeiten("2026-12-29T20:00:00+01:00", "2026-12-30T02:00:00+01:00") == ("20:00", "02:00")
    assert zeiten("2026-12-28T10:00:00+01:00", "2026-12-31T10:00:00+01:00") == (None, None)
    assert zeiten("2026-12-28T20:00:00+01:00", "2026-12-29T00:00:00+01:00") is None
    assert zeiten("2026-12-30T00:00:00+01:00", "2026-12-30T01:00:00+01:00") is None


def test_nur_apps_script_adressen():
    with pytest.raises(ValueError, match="Apps-Script"):
        kalender.anfrage("http://example.org/", 1)


def test_ohne_einrichtung_und_fuer_andere_konten_leer(profile, monkeypatch):
    monkeypatch.setattr(kalender, "anfrage", lambda *a: pytest.fail("Google gefragt"))
    monkeypatch.setenv("HAUSHALT_USER", "david")
    assert call(GET) == (200, {"termine": [], "fehler": False})
    monkeypatch.setenv("HAUSHALT_USER", "andere")
    monkeypatch.setattr(kalender, "termine", lambda tag: pytest.fail("fremde Termine"))
    assert call(GET) == (200, {"termine": [], "fehler": False})
