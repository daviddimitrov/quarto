"""Inaktive Serien ruhen, bis man sie von Hand wieder einschaltet."""

from test_api_tasks import iso

import api
import collect_today
import morgen
import push
from conftest import USER, add_task, call

PUT = "PUT /user/{userId}/task/{taskId}"


def test_inaktive_serie_kommt_nirgends_vor(profile, db):
    # ASAP und lange überfällig, käme sonst immer
    add_task(db, "advent", due_date=iso(-10), duration=5, rhythm=1, priority=1, today=1)
    status, body = call(PUT, {"inaktiv": True}, {"taskId": "advent"})
    assert status == 200
    assert body["inaktiv"] is True
    assert body["today"] == 0
    # Ein schon gespeicherter Plan holt sie auch nicht zurück
    plan = {"drin": ["advent"], "stand": {"advent": iso(-10)}}
    tasks = [api.get_item(USER, "advent")]
    assert collect_today.auswahl(plan, tasks, api.today(), 15)[0] == set()
    collect_today.collect_for_user(USER, nightly=True)
    assert api.get_item(USER, "advent")["today"] == 0
    items = collect_today.query_all(f"USER#{USER}")
    assert morgen.stand(items)["aufgaben"] == []
    assert push.morning_message(items, iso()) is None
    assert call("GET /user/{userId}/tasks/replacements")[1] == []
    assert call("POST /user/{userId}/redistribute")[1]["moved"] == 0
    # In Alle bleibt sie sichtbar
    assert [t["inaktiv"] for t in call("GET /user/{userId}/tasks")[1]] == [True]


def test_einschalten_macht_abgelaufenes_heute_faellig(profile, db):
    add_task(db, "alt", due_date=iso(-300), rhythm=1, inaktiv=True)
    add_task(db, "neu", due_date=iso(5), rhythm=7, inaktiv=True)
    assert call(PUT, {"inaktiv": False}, {"taskId": "alt"})[1]["dueDate"] == iso()
    assert call(PUT, {"inaktiv": False}, {"taskId": "neu"})[1]["dueDate"] == iso(5)
    collect_today.collect_for_user(USER, nightly=True)
    assert api.get_item(USER, "alt")["today"] == 1
