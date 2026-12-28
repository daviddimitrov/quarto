"""Morgen planen: Vorschlag wie der Nachtlauf, danach gilt der Plan."""

from datetime import date, datetime

import pytest

import collect_today
import morgen
import push
from conftest import USER, add_task, call

GET, PUT = "GET /user/{userId}/morgen", "PUT /user/{userId}/morgen"
HEUTE, MORGEN = "2026-12-28", "2026-12-29"  # Montag, Dienstag


@pytest.fixture
def uhr(monkeypatch):
    """Stellt die Uhr für Planen und Nachtlauf."""

    def am(tag, stunde=19):
        jetzt = datetime.combine(date.fromisoformat(tag), datetime.min.time()).replace(hour=stunde)

        class Fixed(datetime):
            @classmethod
            def now(cls, tz=None):
                return jetzt.replace(tzinfo=tz)

        monkeypatch.setattr(collect_today, "datetime", Fixed)
        monkeypatch.setattr(morgen, "datetime", Fixed)

    am(HEUTE)
    return am


def nacht(uhr, tag=MORGEN):
    uhr(tag, 3)
    collect_today.collect_for_user(USER, nightly=True)


def auf_heute():
    return {i["id"] for i in collect_today.query_all(f"USER#{USER}") if i["SK"].startswith("TASK#") and i["today"] == 1}


def item(tid):
    return next(i for i in collect_today.query_all(f"USER#{USER}") if i["SK"] == f"TASK#{tid}")


@pytest.fixture
def liste(profile, db, uhr):
    add_task(db, "bad", due_date=MORGEN, duration=15, rhythm=7)
    add_task(db, "kueche", due_date=MORGEN, duration=10, rhythm=9)
    add_task(db, "spaeter", due_date="2027-01-05", duration=5, rhythm=7)
    add_task(db, "outlook", due_date=MORGEN, kontext="arbeit", rhythm=7)
    add_task(db, "steuer", long_term=True, deadline=MORGEN)
    add_task(db, "keller", long_term=True)
    add_task(db, "rest", spontan=True, today=1)
    add_task(db, "liegengeblieben", spontan=True)
    add_task(db, "naechste_woche", spontan=True, due_date="2027-01-04")
    add_task(db, "pflanze", planta_key="p:w", today=1)
    add_task(db, "waesche", evergreen=True, tageszeit="morgens", subtasks=[{"id": "s", "name": "Farbe", "done": True}])


def test_ohne_plan_trifft_der_vorschlag_den_nachtlauf(liste, uhr):
    status, s = call(GET)
    assert status == 200
    assert (s["datum"], s["geplant"], s["budget"]) == (MORGEN, False, 15)
    assert set(s["drin"]) == {"bad", "outlook", "steuer", "rest"}
    assert {t["id"] for t in s["aufgaben"]} == {"bad", "kueche", "outlook", "steuer", "keller", "rest"}
    assert [e["id"] for e in s["evergreens"]] == ["waesche"]
    nacht(uhr)
    assert auf_heute() == {*s["drin"], "pflanze"}


def test_plan_gilt_und_rausgenommenes_kommt_danach_wieder(liste, uhr):
    plan = {"datum": MORGEN, "drin": ["kueche", "keller", "waesche", "gibtsnicht"]}
    s = call(PUT, plan)[1]
    assert s["geplant"]
    assert set(s["drin"]) == {"kueche", "keller", "waesche"}
    # Doppelt gesendet legt die Evergreen-Kopie nicht doppelt an
    assert call(PUT, plan)[1] == s
    nacht(uhr)
    kopie = f"ev-waesche-{MORGEN}"
    assert auf_heute() == {"kueche", "keller", kopie, "pflanze"}
    assert item(kopie)["subtasks"] == [{"id": "s", "name": "Farbe", "done": False}]
    assert "due_date" not in item(kopie)
    # Am Tag danach ohne Plan: Serien nach Budget, Spontanes ist zurück
    nacht(uhr, "2026-12-30")
    assert {"rest", "steuer", "bad"} <= auf_heute()
    assert not [i for i in collect_today.query_all(f"USER#{USER}") if i["SK"].startswith("PLAN#")]


def test_plan_aendern_nimmt_evergreen_zurueck(liste):
    call(PUT, {"datum": MORGEN, "drin": ["waesche"]})
    assert call(PUT, {"datum": MORGEN, "drin": []})[1]["drin"] == []
    assert not [i for i in collect_today.query_all(f"USER#{USER}") if i["SK"].startswith("TASK#ev-")]


def test_nach_dem_planen_erledigt_verschoben_oder_neu(liste, db, uhr):
    call(PUT, {"datum": MORGEN, "drin": ["bad", "kueche", "outlook"]})
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "TASK#bad"},
        UpdateExpression="SET due_date = :d",
        ExpressionAttributeValues={":d": "2027-01-04"},
    )
    add_task(db, "neu", due_date=MORGEN, duration=5, rhythm=7)
    nacht(uhr)
    assert auf_heute() == {"kueche", "outlook", "neu", "pflanze"}


def test_arbeit_nur_vor_werktagen(liste, uhr):
    uhr("2027-01-01")
    assert "outlook" not in {t["id"] for t in call(GET)[1]["aufgaben"]}


def test_falsche_eingaben(liste):
    assert call(PUT, {"datum": HEUTE, "drin": []})[0] == 400
    assert call(PUT, {"datum": MORGEN})[0] == 400


def test_todo_zaehlt_bis_geplant_ist(profile, db, uhr):
    items = lambda: collect_today.query_all(f"USER#{USER}")  # noqa: E731
    assert push.evening_message(items())["title"] == "Noch 1 To-do"
    assert morgen.todos([{**profile, "rolle": "familie"}]) == []
    assert morgen.todos([]) == []
    call(PUT, {"datum": MORGEN, "drin": []})
    assert push.evening_message(items()) is None


def test_auszeit_im_vorschlag_wie_im_nachtlauf(liste, db, uhr):
    """Pausiertes fehlt. Am letzten Abend rechnet der Plan schon mit den Terminen, die der Nachtlauf setzt."""
    auszeit = "PUT /user/{userId}/auszeit"
    call(auszeit, {"vacation": {"von": MORGEN, "bis": MORGEN}})
    assert {t["id"] for t in call(GET)[1]["aufgaben"]} == {"bad", "kueche", "steuer", "keller", "rest"}
    call(auszeit, {"vacation": {"von": "2026-12-27", "bis": HEUTE}, "zuhause": {"bad": True}})
    call(auszeit, {"travel": {"von": "2026-12-27", "bis": HEUTE}})
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "TASK#bad"},
        UpdateExpression="SET due_date = :d",
        ExpressionAttributeValues={":d": "2026-12-27"},
    )
    s = call(PUT, {"datum": MORGEN, "drin": ["bad"]})[1]
    assert next(t for t in s["aufgaben"] if t["id"] == "bad")["dueDate"] == MORGEN
    nacht(uhr)
    assert auf_heute() == {"bad", "pflanze"}
    assert item("bad")["due_date"] == MORGEN
