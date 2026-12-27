from datetime import date

import pytest

import push
import tagebuch
from conftest import USER, call

GET = "GET /user/{userId}/tagebuch"
SCHALTEN = "PUT /user/{userId}/tagebuch"
PUT = "PUT /user/{userId}/tagebuch/{datum}"
VOLL = {f: optionen[-1] for f, optionen in tagebuch.FELDER.items()}


@pytest.fixture
def am(monkeypatch):
    """Stellt den heutigen Tag ein."""
    monkeypatch.setattr(tagebuch, "START", date(2026, 12, 28))

    def set_day(iso):
        monkeypatch.setattr(tagebuch, "heute", lambda: date.fromisoformat(iso))

    return set_day


def put(datum, **body):
    return call(PUT, body, path={"datum": datum})


def test_erst_ab_start_dann_taeglich(profile, am):
    am("2026-12-27")
    assert call(GET)[1]["offen"] is False
    assert put("2026-12-27", **VOLL)[0] == 400
    am("2026-12-28")
    assert call(GET)[1]["offen"] is True
    s = put("2026-12-28", **VOLL)[1]
    assert s["offen"] is False
    assert s["eintraege"] == [{"datum": "2026-12-28", "werte": VOLL}]
    am("2026-12-29")
    assert call(GET)[1]["offen"] is True


def test_nachtragen_und_aendern(profile, am):
    am("2027-01-20")
    assert put("2026-12-28", **VOLL)[0] == 200
    s = put("2026-12-28", **{**VOLL, "stimmung": "mittel"})[1]
    assert [e["werte"]["stimmung"] for e in s["eintraege"]] == ["mittel"]
    for datum in ("2027-01-21", "20270110", "Unsinn"):
        assert put(datum, **VOLL)[0] == 400


def test_pflicht_und_ausgeblendete_felder(profile, am):
    am("2026-12-28")
    assert put("2026-12-28", **{**VOLL, "schlaf": None})[0] == 400
    assert put("2026-12-28", **{**VOLL, "dosis": "15 mg"})[0] == 400
    assert put("2026-12-28", **{**VOLL, "einnahme": None})[0] == 400
    werte = put("2026-12-28", **{**VOLL, "dosis": "0 mg"})[1]["eintraege"][0]["werte"]
    assert not {"einnahme", "wirkung_endet"} & set(werte)
    werte = put("2026-12-28", **{**VOLL, "einnahme": "vergessen"})[1]["eintraege"][0]["werte"]
    assert werte["einnahme"] == "vergessen"
    assert "wirkung_endet" not in werte


def test_zaehlt_mit_und_laesst_sich_ausschalten(profile, am):
    am("2026-12-28")

    def items():
        return tagebuch.query_all(f"USER#{USER}")

    assert [t["name"] for t in push.all_today(items())] == ["Tagebuch"]
    assert call(SCHALTEN, {"aus": True})[1]["offen"] is False
    assert push.all_today(items()) == []
    assert call(SCHALTEN, {"aus": False})[1]["offen"] is True
    # Konten ohne To-Do bekommen nichts
    assert tagebuch.todos([{**profile, "rolle": "familie"}]) == []
    assert tagebuch.todos([]) == []
