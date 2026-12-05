from datetime import timedelta

import api
import aufbruch
from conftest import USER, call

# Relativ zu heute: Ein Plan von gestern gilt als vorbei, feste Daten veralten sonst
GESTERN = (api.today() - timedelta(days=1)).isoformat()
HEUTE = api.today().isoformat()

PLAN = {
    "date": GESTERN,
    "arrival": "08:30",
    "steps": [
        {"name": "Aufstehen", "start": "06:20", "minutes": 0},
        {"name": "Waschen", "start": "06:20", "minutes": 25},
        {"name": "Kaffee", "start": "06:45", "minutes": 10},
        {"name": "Losgehen", "start": "06:55", "minutes": 5},
        {"name": "Bahn", "start": "07:12", "fixed": True},
    ],
}


def test_vorlage_ohne_verlauf(profile, db):
    status, body = call("GET /user/{userId}/aufbruch")
    assert status == 200
    assert body["plan"] is None
    assert [s["name"] for s in body["steps"]][:2] == ["Bahn", "Taxi"]
    assert body["before"] == {}


def test_plan_speichern_und_vorschlaege(profile, db):
    assert call("PUT /user/{userId}/aufbruch", PLAN)[0] == 200
    plan2 = {**PLAN, "date": HEUTE, "steps": [{**PLAN["steps"][1], "minutes": 15}, *PLAN["steps"][2:]]}
    call("PUT /user/{userId}/aufbruch", plan2)
    call("PUT /user/{userId}/aufbruch", plan2)  # gleiches Datum zählt nur einmal
    body = call("GET /user/{userId}/aufbruch")[1]
    assert body["plan"]["date"] == HEUTE
    waschen = next(s for s in body["steps"] if s["name"] == "Waschen")
    assert waschen["minutes"] == 15
    assert body["before"]["Ankunft"] == ["Bahn"]
    assert body["before"]["Bahn"] == ["Losgehen"]
    assert body["before"]["Waschen"] == ["Aufstehen"]


def test_neuer_schritt_landet_in_vorlage_und_loeschen(profile, db):
    plan = {**PLAN, "steps": [{"name": "Rosa in die Kita", "start": "07:00", "minutes": 15}]}
    call("PUT /user/{userId}/aufbruch", plan)
    names = [s["name"] for s in call("GET /user/{userId}/aufbruch")[1]["steps"]]
    assert "Rosa in die Kita" in names
    steps = [{"name": "Bahn", "fixed": True}, {"name": "bahn"}]
    body = call("PUT /user/{userId}/aufbruch/steps", {"steps": steps})[1]
    assert body["steps"] == [{"name": "Bahn", "minutes": 0, "fixed": True}]
    assert call("DELETE /user/{userId}/aufbruch")[0] == 200
    assert call("GET /user/{userId}/aufbruch")[1]["plan"] is None


def test_ungueltiger_plan(profile, db):
    assert call("PUT /user/{userId}/aufbruch", {"date": "morgen", "arrival": "8:30"})[0] == 400
    bad = {**PLAN, "steps": [{"name": "Kaffee", "start": "25:00"}]}
    assert call("PUT /user/{userId}/aufbruch", bad)[0] == 400


def test_alter_plan_verschwindet(profile, db, monkeypatch):
    aufbruch.save_plan(USER, {**PLAN, "date": "2026-01-01"})
    assert aufbruch.get_plan(USER, "2026-12-03") is None
