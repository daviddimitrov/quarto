import api
import collect_today
from conftest import USER, add_task, call
from ordering import group, renumber, slot


def test_gruppen():
    assert group({"spontan": True}) == 0
    assert group({"rhythm": 7}) == 1
    assert group({"long_term": True}) == 2


def test_slot_ans_ende_der_gruppe():
    tasks = [{"spontan": True, "ordnung": 1000}, {"ordnung": 2000}, {"long_term": True, "ordnung": 3000}]
    assert slot(tasks, 0) == 1500
    assert slot(tasks, 1) == 2500
    assert slot(tasks, 2) == 4000
    assert slot([{"ordnung": 2000}], 0) == 1000
    assert slot([], 1) == 1000
    assert slot([{"ordnung": 2000}, {"long_term": True, "ordnung": 2000}], 1) == 2001


def test_renumber_behaelt_handreihenfolge_in_der_gruppe():
    tasks = [
        {"id": "l", "long_term": True, "ordnung": 1},
        {"id": "s2", "ordnung": 9},
        {"id": "e", "spontan": True, "ordnung": 50},
        {"id": "s1", "ordnung": 3},
    ]
    assert [(t["id"], o) for t, o in renumber(tasks)] == [("e", 1000), ("s1", 2000), ("s2", 3000), ("l", 4000)]


def test_nachtlauf_sortiert_heute(profile, db):
    add_task(db, "einmal", today=1, long_term=True, ordnung=100)
    add_task(db, "serie", today=1, rhythm=1, duration=5, due_date="2000-01-01", ordnung=200)
    add_task(db, "ever", today=1, spontan=True, ordnung=300)
    collect_today.collect_for_user(USER, nightly=True)
    items = {i: api.get_item(USER, i) for i in ["ever", "serie", "einmal"]}
    assert items["ever"]["ordnung"] == 1000
    assert items["serie"]["ordnung"] == 2000
    if items["einmal"]["today"] == 1:
        assert items["einmal"]["ordnung"] == 3000


def test_neue_aufgaben_landen_in_ihrer_gruppe(profile, db):
    add_task(db, "serie", today=1, rhythm=1, ordnung=1000)
    add_task(db, "einmal", today=1, long_term=True, ordnung=2000)
    add_task(db, "spaeter", today=0, long_term=True, ordnung=500)
    call("POST /task", {"name": "Duschen", "spontan": True})
    ever = next(t for t in api.query_all(f"USER#{USER}") if t.get("name") == "Duschen")
    assert ever["ordnung"] < 1000
    call("PATCH /user/{userId}/task/{taskId}/today", path={"taskId": "spaeter"})
    assert api.get_item(USER, "spaeter")["ordnung"] > 2000
