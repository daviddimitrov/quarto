from datetime import date, timedelta

import pytest

import gluecksmomente
import push
from conftest import USER, call

GET = "GET /user/{userId}/gluecksmomente"
PUT = "PUT /user/{userId}/gluecksmomente/{datum}"


@pytest.fixture
def am(monkeypatch):
    """Stellt den heutigen Tag ein."""
    monkeypatch.setattr(gluecksmomente, "START", date(2026, 12, 28))

    def set_day(iso):
        monkeypatch.setattr(gluecksmomente, "heute", lambda: date.fromisoformat(iso))

    return set_day


def put(datum, **body):
    return call(PUT, body, path={"datum": datum})


def test_vor_dem_start_nichts_offen(profile, am):
    am("2026-12-27")
    s = call(GET)[1]
    assert (s["offen"], s["wahl"], s["momente"]) == (False, None, [])
    assert put("2026-12-27", text="zu früh")[0] == 400


def test_woche_nachtragen_und_waehlen(profile, am):
    am("2026-12-30")
    assert call(GET)[1]["offen"] is True
    assert put("2026-12-30", text=" Kuss von Rosa ")[1]["offen"] is False
    # Nachtragen in der laufenden Woche, nicht in der Zukunft
    assert put("2026-12-28", text="Kaffee")[0] == 200
    assert put("2026-12-31", text="morgen")[0] == 400
    assert put("2026-12-30x", text="Unsinn")[0] == 400
    am("2027-01-03")
    # Am Sonntag erst nach dem Eintrag, auch „Heute nicht“ zählt als Eintrag
    assert call(GET)[1]["wahl"] is None
    s = put("2027-01-03", text="")[1]
    assert s["wahl"] == {"stufe": 1, "kandidaten": ["2026-12-28", "2026-12-30"]}
    assert put("2027-01-03", stufe=1)[0] == 400
    assert put("2026-12-30", stufe=2)[0] == 400
    s = put("2026-12-30", stufe=1)[1]
    assert s["wahl"] is None
    assert {"datum": "2026-12-30", "text": "Kuss von Rosa", "stufe": 1} in s["momente"]
    # Doppelt gesendet schadet nicht, leeren geht nicht mehr
    assert put("2026-12-30", stufe=1)[0] == 200
    assert put("2026-12-30", text="")[0] == 400
    assert put("2026-12-30", text="Kuss")[1]["momente"][1] == {"datum": "2026-12-30", "text": "Kuss", "stufe": 1}


def test_verpasster_sonntag_kommt_am_montag(profile, am):
    am("2026-12-29")
    put("2026-12-29", text="Spaziergang")
    am("2027-01-04")
    assert call(GET)[1]["wahl"] == {"stufe": 1, "kandidaten": ["2026-12-29"]}
    assert put("2026-12-29", text="zu spät")[0] == 400


def test_die_ersten_zwei_tage(profile, am, monkeypatch):
    """Start am Samstag, 26.12.: am Sonntag die Wahl der Woche, aber keine für Monat und Jahr."""
    monkeypatch.setattr(gluecksmomente, "START", date(2026, 12, 26))
    am("2026-12-26")
    assert call(GET)[1]["offen"] is True
    assert put("2026-12-25", text="zu früh")[0] == 400
    put("2026-12-26", text="Weihnachten")
    am("2026-12-27")
    assert put("2026-12-27", text="Schnee")[1]["wahl"] == {"stufe": 1, "kandidaten": ["2026-12-26", "2026-12-27"]}
    assert put("2026-12-26", stufe=1)[1]["wahl"] is None
    am("2027-01-01")
    assert call(GET)[1]["wahl"] is None


def test_ganzes_jahr(profile, am):
    """Jeden Tag ein Eintrag, jede Wahl sofort: 52 Wochen, 12 Monate, 1 Jahr, an den richtigen Tagen."""
    tag, wahlen = date(2026, 12, 28), []
    momente = []
    while tag <= date(2027, 12, 31):
        assert gluecksmomente.offene_wahl(momente, tag) is None
        momente.append({"datum": tag.isoformat(), "text": "x", "stufe": 0})
        while wahl := gluecksmomente.offene_wahl(momente, tag):
            wahlen.append((tag, wahl["stufe"], len(wahl["kandidaten"])))
            next(m for m in momente if m["datum"] == wahl["kandidaten"][0])["stufe"] = wahl["stufe"]
        tag += timedelta(days=1)
    wochen = [w for w in wahlen if w[1] == 1]
    monate = [w for w in wahlen if w[1] == 2]
    assert len(wochen) == 52
    assert all(t.weekday() == 6 and n == 7 for t, _, n in wochen)
    assert len(monate) == 12
    assert monate[0] == (date(2027, 1, 31), 2, 5)
    assert monate[1] == (date(2027, 2, 28), 2, 4)
    assert [w for w in wahlen if w[1] == 3] == [(date(2027, 12, 31), 3, 12)]


def test_mitteilungen(profile, db, am, monkeypatch):
    am("2027-01-03")
    items = [profile]
    assert push.evening_message(items)["title"] == "Noch 1 To-do"
    monkeypatch.setattr(push, "waits_for_evening", lambda t, now, start: t.get("tageszeit") == "abends")
    assert push.open_today_count(items) == 0
    monkeypatch.setattr(push, "waits_for_evening", lambda t, now, start: False)
    assert push.open_today_count(items) == 1
    # Judith hat kein To-Do und bekommt nichts
    assert push.open_today_count([{**profile, "rolle": "familie"}]) == 0
    put("2027-01-03", text="Schnee")
    assert [t["name"] for t in push.all_today(gluecksmomente.query_all(f"USER#{USER}"))] == ["Glücksmoment der Woche"]
