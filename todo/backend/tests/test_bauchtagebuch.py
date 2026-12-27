"""Alle Pläne und Einträge hier sind erfunden."""

from datetime import date

import pytest

import bauchtagebuch
import push
from conftest import USER, call

GET = "GET /user/{userId}/bauchtagebuch"
AENDERN = "PUT /user/{userId}/bauchtagebuch"
PUT = "PUT /user/{userId}/bauchtagebuch/{datum}"
PLAN = """\
01.03.2027 | 10.03.2027 | normal | | Essen wie immer
11.03.2027 | 17.03.2027 | ohne | Nüsse | Müsli ohne Nüsse kaufen

18.03.2027 | 19.03.2027 | gegenprobe | Nüsse
20.03.2027 | 21.03.2027 | info | | Ausflug
22.03.2027 | 26.03.2027 | Ohne | Tomaten | Auch kein Ketchup"""
# Außerhalb von „ohne“ und „gegenprobe“ fehlt die Frage nach der Diät
VOLL = {f: optionen[-1] for f, optionen in bauchtagebuch.FELDER.items() if f != "diaet"}


@pytest.fixture
def am(monkeypatch):
    """Stellt den heutigen Tag ein."""
    monkeypatch.setattr(bauchtagebuch, "START", date(2026, 12, 28))

    def set_day(iso):
        monkeypatch.setattr(bauchtagebuch, "heute", lambda: date.fromisoformat(iso))

    return set_day


def put(datum, **body):
    return call(PUT, body, path={"datum": datum})


def plan(text):
    return call(AENDERN, {"plan": text})


def namen():
    return [t["name"] for t in push.all_today(bauchtagebuch.query_all(f"USER#{USER}"))]


def test_erst_ab_start_dann_taeglich(profile, am):
    am("2026-12-27")
    assert call(GET)[1]["offen"] is False
    assert put("2026-12-27", **VOLL)[0] == 400
    am("2026-12-28")
    assert call(GET)[1]["offen"] is True
    s = put("2026-12-28", **VOLL)[1]
    assert s["offen"] is False
    assert s["eintraege"] == [{"datum": "2026-12-28", "werte": VOLL}]


def test_nachtragen_und_aendern(profile, am):
    am("2027-01-20")
    assert put("2026-12-28", **VOLL)[0] == 200
    s = put("2026-12-28", **{**VOLL, "schmerzen": "leicht"})[1]
    assert [e["werte"]["schmerzen"] for e in s["eintraege"]] == ["leicht"]
    for datum in ("2027-01-21", "20270110", "Unsinn"):
        assert put(datum, **VOLL)[0] == 400


def test_pflicht_und_ausgeblendete_felder(profile, am):
    am("2027-03-11")
    plan(PLAN)
    assert put("2027-03-01", **{**VOLL, "krank": None})[0] == 400
    assert put("2027-03-01", **{**VOLL, "form": "hart"})[0] == 400
    werte = put("2027-03-01", **{**VOLL, "stuhlgang": "keiner", "diaet": "ja"})[1]["eintraege"][0]["werte"]
    assert not {"form", "drang", "diaet"} & set(werte)
    # In „ohne“ gehört die Diät dazu
    assert put("2027-03-11", **VOLL)[0] == 400
    assert put("2027-03-11", **VOLL, diaet="teilweise")[1]["eintraege"][1]["werte"]["diaet"] == "teilweise"


@pytest.mark.parametrize(
    ("wert", "status"),
    [
        ("nichts", 200),
        ("Kaffee", 200),
        ("Kaffee, Gluten", 200),
        ("Gluten, Kaffee", 400),
        ("Kaffee, Kaffee", 400),
        ("Kaffee, Steine", 400),
        ("", 400),
        (["Kaffee"], 400),
    ],
)
def test_mehrfachauswahl(profile, am, wert, status):
    am("2026-12-28")
    assert put("2026-12-28", **{**VOLL, "gegessen": wert})[0] == status


def test_plan_speichern_und_aendern(profile, am):
    am("2027-03-01")
    put("2027-03-01", **VOLL)
    s = plan(PLAN)[1]
    assert s["plan"] == PLAN
    assert [(p["von"], p["art"], p["lebensmittel"]) for p in s["phasen"]] == [
        ("2027-03-01", "normal", ""),
        ("2027-03-11", "ohne", "Nüsse"),
        ("2027-03-18", "gegenprobe", "Nüsse"),
        ("2027-03-20", "info", ""),
        ("2027-03-22", "ohne", "Tomaten"),
    ]
    assert plan("Unsinn")[0] == 400
    assert call(GET)[1]["plan"] == PLAN
    s = plan("")[1]
    assert s["phasen"] == []
    assert len(s["eintraege"]) == 1


@pytest.mark.parametrize(
    ("text", "meldung"),
    [
        ("01.03.2027 | 02.03.2027", "Zeile 1: Es fehlt etwas"),
        ("\n31.02.2027 | 02.03.2027 | info", "Zeile 2: „31.02.2027“ ist kein gültiges Datum"),
        ("02.03.2027 | 01.03.2027 | info", "Zeile 1: „bis“ liegt vor „von“"),
        ("01.03.2027 | 02.03.2027 | mit", "Zeile 1: Art „mit“ gibt es nicht"),
        ("01.03.2027 | 02.03.2027 | ohne | | Hinweis", "Zeile 1: Bei „ohne“ fehlt das Lebensmittel"),
        ("01.03.2027 | 02.03.2027 | gegenprobe", "Zeile 1: Bei „gegenprobe“ fehlt das Lebensmittel"),
        ("01.03.2027 | 05.03.2027 | info\n05.03.2027 | 06.03.2027 | info", "Zeile 2: Der Zeitraum überschneidet"),
        ("05.03.2027 | 06.03.2027 | info\n01.03.2027 | 31.03.2027 | info", "sich mit Zeile 1"),
        ("x" * 10_001, "zu lang"),
        (None, "zu lang"),
    ],
)
def test_plan_fehler(profile, am, text, meldung):
    am("2027-03-01")
    status, antwort = plan(text)
    assert status == 400
    assert meldung in antwort["message"]


def wechsel_am(am, iso):
    am(iso)
    return [(w["name"], w["hinweis"]) for w in call(GET)[1]["wechsel"]]


def test_wechsel_am_vortag(profile, am):
    am("2027-02-28")
    plan(PLAN)
    # 1. und 22. März 2027 sind Montage, dort kommt das To-do schon samstags
    assert wechsel_am(am, "2027-02-26") == []
    assert wechsel_am(am, "2027-02-27") == [("Ab Montag: Normal essen", "Essen wie immer")]
    assert wechsel_am(am, "2027-02-28") == [("Ab morgen: Normal essen", "Essen wie immer")]
    assert wechsel_am(am, "2027-03-01") == []
    assert wechsel_am(am, "2027-03-09") == []
    assert wechsel_am(am, "2027-03-10") == [("Ab morgen: Ohne Nüsse", "Müsli ohne Nüsse kaufen")]
    # Ohne Hinweis kein To-do
    assert wechsel_am(am, "2027-03-17") == []
    assert wechsel_am(am, "2027-03-19") == [("Ab morgen: Ausflug", "")]
    assert wechsel_am(am, "2027-03-20") == [("Ab Montag: Ohne Tomaten", "Auch kein Ketchup")]


def test_wechsel_abhaken(profile, am):
    am("2027-03-20")
    plan(PLAN)
    assert namen() == ["Ab Montag: Ohne Tomaten", "Bauchtagebuch"]
    assert call(AENDERN, {"wechsel": "2027-03-23"})[0] == 400
    assert call(AENDERN, {"wechsel": "2027-03-22"})[1]["wechsel"][0]["erledigt"] is True
    # Bleibt am Sonntag und nach einer Änderung am Plan abgehakt
    am("2027-03-21")
    plan(PLAN + "\n")
    assert namen() == ["Bauchtagebuch"]


def test_zaehlt_mit_und_laesst_sich_ausschalten(profile, am):
    am("2027-03-10")
    plan(PLAN)
    items = bauchtagebuch.query_all(f"USER#{USER}")
    # Der Wechsel zählt schon tagsüber, der Eintrag erst abends
    assert [t.get("tageszeit") for t in bauchtagebuch.todos(items)] == [None, "abends"]
    aus = call(AENDERN, {"aus": True})[1]
    assert (aus["offen"], aus["wechsel"], aus["plan"]) == (False, [], PLAN)
    assert namen() == []
    assert call(AENDERN, {"aus": False})[1]["offen"] is True
    assert namen() == ["Ab morgen: Ohne Nüsse", "Bauchtagebuch"]
    # Konten ohne To-Do bekommen nichts
    assert bauchtagebuch.todos([{**profile, "rolle": "familie"}]) == []
    assert bauchtagebuch.todos([]) == []
