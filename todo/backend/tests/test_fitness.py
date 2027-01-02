from datetime import date

import pytest

import api
import fitness
from conftest import USER, call

BASE = "/user/{userId}/fitness"
BRUST = {"id": "a", "name": "Brustpresse", "einstellung": "Sitz 5", "saetze": 2, "wdh": 10, "kg": 25}
PLANKE = {"id": "b", "name": "Planke", "einstellung": "", "saetze": 1, "wdh": 30, "kg": 0}


@pytest.fixture(autouse=True)
def samstag(monkeypatch):
    monkeypatch.setattr(api, "today", lambda: date(2027, 1, 9))


def plan(*uebungen):
    return call(f"PUT {BASE}/plan", {"uebungen": list(uebungen)})


def training(start, *saetze, uebung=BRUST):
    u = {"id": uebung["id"], "name": uebung["name"], "saetze": [{"kg": kg, "wdh": wdh} for kg, wdh in saetze]}
    return call(f"PUT {BASE}/trainings/{{start}}", {"uebungen": [u]}, path={"start": start})


def task(db):
    return db.get_item(Key={"PK": f"USER#{USER}", "SK": "TASK#fitness"}).get("Item")


def test_plan_legt_einmal_das_wochen_todo_an(profile, db):
    assert call(f"GET {BASE}") == (200, {"uebungen": [], "trainings": []})
    plan()
    assert task(db) is None
    assert plan(BRUST)[1]["uebungen"] == [BRUST]
    assert (task(db)["name"], task(db)["rhythm"], task(db)["today"]) == ("Training", "7", 1)
    # Gelöscht bleibt gelöscht
    db.delete_item(Key={"PK": f"USER#{USER}", "SK": "TASK#fitness"})
    plan(BRUST, PLANKE)
    assert task(db) is None


def test_training_hakt_ab_und_steigert(profile, db):
    plan(BRUST, PLANKE)
    status, s = training("2027-01-09T1015", (25, 10), (25, 12))
    assert (status, s["uebungen"][0]["kg"], s["uebungen"][1]["kg"]) == (200, 27.5, 0)
    assert s["trainings"][0]["start"] == "2027-01-09T1015"
    assert (task(db)["today"], task(db)["due_date"]) == (0, "2027-01-16")
    # Nach einem Funkloch noch einmal geschickt: nichts doppelt
    s = training("2027-01-09T1015", (25, 10), (25, 12))[1]
    assert (len(s["trainings"]), s["uebungen"][0]["kg"]) == (1, 27.5)
    # Ziel verfehlt oder Satz ausgelassen: Gewicht bleibt, auch das gesenkte
    assert training("2027-01-16T1000", (27.5, 10), (27.5, 8))[1]["uebungen"][0]["kg"] == 27.5
    assert training("2027-01-16T1100", (27.5, 10))[1]["uebungen"][0]["kg"] == 27.5
    assert training("2027-01-16T1200", (27.5, 6), (22.5, 10))[1]["uebungen"][0]["kg"] == 22.5
    # Ohne Gewicht wird nichts daraus
    assert training("2027-01-16T1300", (0, 40), uebung=PLANKE)[1]["uebungen"][1]["kg"] == 0
    s = call(f"DELETE {BASE}/trainings/{{start}}", path={"start": "2027-01-16T1300"})[1]
    assert len(s["trainings"]) == 4


def test_von_hand_abgehakt_zaehlt_nicht_doppelt(profile, db):
    plan(BRUST)
    assert fitness.todo_offen(USER, api.today())
    call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "fitness"})
    assert not fitness.todo_offen(USER, api.today())


@pytest.mark.parametrize(
    "falsch",
    [{"name": " "}, {"id": "a#b"}, {"saetze": 0}, {"wdh": "x"}, {"kg": -1}, {"kg": "NaN"}, {"kg": None}],
)
def test_ungueltiges(profile, falsch):
    assert plan({**BRUST, **falsch})[0] == 400


def test_ungueltiges_training(profile):
    assert training("gestern", (25, 10))[0] == 400
    assert training("2027-01-09T1015")[0] == 400
    assert call(f"PUT {BASE}/trainings/{{start}}", {"uebungen": []}, path={"start": "2027-01-09T1015"})[0] == 400
    assert call(f"PUT {BASE}/plan", {"uebungen": "x"})[0] == 400
