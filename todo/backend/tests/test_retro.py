import json
from datetime import date

import pytest

import push
import retro
from conftest import USER, call

BASE = "/user/{userId}/retro"
FERTIG = {
    "naehe": 4,
    "worte": ["vertraut", "müde"],
    "dahinter": "",
    "danke": [{"was": "Tee gekocht", "zeigt": "Du siehst mich"}],
    "moment": "Der Spaziergang",
    "gelungen": "Der Umzug",
    "herz": {"nichts": True},
    "wunsch": "Ein Abend ohne Handys",
}
THEMA = {"situation": "Abends", "gefuehle": ["allein"], "brauche": "Zeit", "blick": "Beide sind müde", "anteil": ""}


@pytest.fixture
def paar(profile, db, monkeypatch):
    """David (ohne Rolle) und Judith (Rolle familie), beide mit einem Gerät, dazu ein Gast ohne Retro."""
    rollen = {"familie": {"bereiche": ["retro"]}, "gast": {"bereiche": []}}
    monkeypatch.setenv("ROLLEN", json.dumps({"rollen": rollen}))
    for uid, name, rolle in (("j", "Judith", "familie"), ("g", "Gast", "gast")):
        db.put_item(Item={"PK": f"USER#{uid}", "SK": "PROFILE", "name": name, "rolle": rolle})
    for uid in (USER, "j", "g"):
        push.save_subscription(uid, {"endpoint": f"https://{uid}", "keys": {"p256dh": "k", "auth": "a"}})
    tag = {"heute": date(2027, 1, 1)}
    monkeypatch.setattr(retro, "heute", lambda: tag["heute"])
    # Die Seite lädt immer zuerst, dabei öffnet die Runde
    retro.load(USER)
    return tag


def als(wer, method, pfad="", body=None):
    uid = {"david": USER, "judith": "j"}[wer]
    return call(f"{method} {BASE}{pfad}", body, path={"userId": uid}, login=wer)


def antworten(wer, a=FERTIG, fertig=True, nr=1):
    return als(wer, "PUT", "/antworten", {"nr": nr, "antworten": a, "fertig": fertig})


def test_still_ausfuellen_bleibt_geheim_bis_beide_fertig_sind(paar, no_network):
    r = als("david", "GET")[1]["runde"]
    assert (r["nr"], r["bereit"], [p["name"] for p in r["personen"]]) == (1, False, ["David", "Judith"])
    # Ein halber Entwurf geht, fertig melden nicht
    assert antworten("david", {"naehe": 2}, fertig=False)[0] == 200
    assert antworten("david", {**FERTIG, "wunsch": " "})[0] == 400
    assert antworten("david")[0] == 200
    r = als("judith", "GET")[1]["runde"]
    assert [(p["ich"], p["fertig"], p["antworten"]) for p in r["personen"]] == [
        (False, True, None),
        (True, False, None),
    ]
    assert "Tee gekocht" not in json.dumps(r)
    # Solange Judith schreibt, darf David noch ändern, und gemeinsam geht es noch nicht los
    assert antworten("david", {**FERTIG, "naehe": 5})[0] == 200
    assert als("david", "PUT", "/gespraech", {"nr": 1, "gespraech": {"seite": 1}})[0] == 400
    # Judith erfährt genau einmal, dass David fertig ist
    assert [m["title"] for m in no_network] == ["David ist fertig mit der Retro"]
    no_network.clear()
    status, s = antworten("judith", {**FERTIG, "herz": THEMA})
    assert (status, s["runde"]["bereit"]) == (200, True)
    assert [p["antworten"]["naehe"] for p in s["runde"]["personen"]] == [5, 4]
    assert [m["title"] for m in no_network] == ["Eure Retro ist bereit"] * 2
    # Jetzt steht alles fest
    assert antworten("david")[0] == 400


def test_gespraech_abschluss_und_naechste_runde(paar):
    antworten("david")
    antworten("judith", {**FERTIG, "herz": THEMA})
    stand = {"seite": 7, "schritte": ["", "Erst reden"], "wuensche": ["ja", "quatsch"], "verschoben": [False, True]}
    s = als("judith", "PUT", "/gespraech", {"nr": 1, "gespraech": stand})[1]
    assert s["runde"]["gespraech"] == {**stand, "wuensche": ["ja", ""], "pause": 0}
    paar["heute"] = date(2027, 1, 10)
    s = als("david", "PUT", "/gespraech", {"nr": 1, "gespraech": stand, "fertig": True})[1]
    assert (s["runde"], s["naechste"]) == (None, "2027-02-07")
    alt = s["frueher"][0]
    assert (alt["datum"], alt["personen"][1]["antworten"]["herz"]["situation"]) == ("2027-01-10", "Abends")
    # Abgeschlossen ist abgeschlossen
    assert als("david", "PUT", "/gespraech", {"nr": 1, "gespraech": stand})[0] == 400
    # Der Abstand gilt sofort, auch für die nächste Runde
    assert als("judith", "PUT", "", {"wochen": 2})[1]["naechste"] == "2027-01-24"
    for falsch in (0, 13, "2", True, None):
        assert als("david", "PUT", "", {"wochen": falsch})[0] == 400
    paar["heute"] = date(2027, 1, 24)
    s = als("david", "GET")[1]
    assert (s["runde"]["nr"], s["naechste"], len(s["frueher"])) == (2, None, 1)


def test_todo_kommt_mit_der_runde_und_geht_mit_dem_gespraech(paar):
    def todos(uid=USER):
        return [i for i in retro.query_all(f"USER#{uid}") if i["SK"].startswith("TASK#")]

    [t] = todos()
    assert (t["name"], t["long_term"], t["today"]) == ("Retro machen", True, 0)
    assert t["deadline"] == "2027-01-01"
    # Judith hat keinen To-Do-Bereich
    assert todos("j") == []
    # Ausfüllen und ein halbes Gespräch ändern nichts, neu laden legt nichts doppelt an
    antworten("david")
    antworten("judith")
    als("judith", "PUT", "/gespraech", {"nr": 1, "gespraech": {"seite": 2}})
    als("david", "GET")
    assert len(todos()) == 1
    # Abschluss an Judiths Handy hakt es bei David ab
    assert als("judith", "PUT", "/gespraech", {"nr": 1, "fertig": True})[0] == 200
    als("david", "GET")
    assert todos() == []
    assert [i["name"] for i in retro.query_all(f"USER#{USER}") if i["SK"].startswith("DONE#")] == ["Retro machen"]
    # Nach vier Wochen das nächste. Auch wenn es schon von Hand weg ist, geht der Abschluss
    paar["heute"] = date(2027, 1, 29)
    als("judith", "GET")
    [t] = todos()
    assert call("DELETE /user/{userId}/task/{taskId}", path={"taskId": t["id"]})[0] == 200
    antworten("david", nr=2)
    antworten("judith", nr=2)
    assert als("david", "PUT", "/gespraech", {"nr": 2, "fertig": True})[0] == 200


def test_schon_offene_runde_bekommt_ihr_todo_nachtraeglich_genau_einmal(profile, db):
    db.put_item(Item={"PK": "RETRO", "SK": "RUNDE#0001", "start": "2026-12-29", f"fertig#{USER}": True})
    key = {"PK": f"USER#{USER}", "SK": "TASK#retro-1"}
    # Die Erinnerung um 18 Uhr läuft auch an Tagen ohne Mitteilung und reicht dafür
    db.put_item(Item={"PK": "USER#j", "SK": "PROFILE", "name": "Judith"})
    profile = [p for p in db.scan()["Items"] if p["SK"] == "PROFILE"]
    assert retro.erinnerungen(profile, "", date(2026, 12, 30)) == {}
    t = db.get_item(Key=key)["Item"]
    assert (t["name"], t["deadline"]) == ("Retro machen", "2026-12-30")
    db.delete_item(Key=key)
    runde = retro.load(USER, date(2027, 1, 1))["runde"]
    assert (runde["nr"], runde["personen"][0]["fertig"]) == (1, True)
    assert "Item" not in db.get_item(Key=key)


def test_todo_ohne_datum_bekommt_es_nachtraeglich(profile, db):
    runde, key = {"PK": "RETRO", "SK": "RUNDE#0001"}, {"PK": f"USER#{USER}", "SK": "TASK#retro-1"}

    def laden(tag, **felder):
        """Stand vom 01.01.: To-do angelegt, aber ohne Datum gemerkt."""
        db.put_item(Item={**runde, "start": "2026-12-29", "todo": True})
        db.delete_item(Key=key)
        if felder:
            db.put_item(Item={**key, "id": "retro-1", **felder})
        retro.load(USER, tag)
        retro.load(USER, date(2027, 1, 5))
        return db.get_item(Key=key).get("Item", {}).get("deadline")

    assert laden(date(2027, 1, 1), name="Retro machen") == "2027-01-01"
    assert laden(date(2027, 1, 1), name="Retro machen", deadline="2027-01-09") == "2027-01-09"
    # Schon abgehakt: kommt nicht wieder
    assert laden(date(2027, 1, 1)) is None


def test_eingaben_werden_gesaeubert(paar):
    wild = {
        "naehe": True,
        "worte": ["müde", "böse", "verliebt", "einsam", "albern"],
        "danke": [{"was": "x" * 3000}, "quatsch", {}],
        "herz": "nein",
        "wunsch": 5,
        "fremd": "weg",
    }
    a = retro.antworten_aus(wild)
    assert (a["naehe"], a["worte"], a["wunsch"], a["herz"]["nichts"]) == (0, ["verliebt", "albern", "müde"], "", False)
    assert (len(a["danke"]), len(a["danke"][0]["was"]), "fremd" in a) == (1, 2000, False)
    als("david", "GET")
    assert antworten("david", None, fertig=False)[0] == 200
    for nr in ("1", 2, None):
        assert antworten("david", nr=nr)[0] == 400


def test_erinnerung_alle_drei_tage_nur_an_offene(paar, db, no_network):
    profile = db.scan()["Items"]
    profile = [p for p in profile if p["SK"] == "PROFILE"]

    def am(tag):
        paar["heute"] = date(2027, 1, tag)
        no_network.clear()
        push.send_retro(profile)
        return [m["title"] for m in no_network]

    assert am(1) == ["Zeit für eure Retro"] * 2
    antworten("david")
    assert [am(t) for t in (2, 3, 5)] == [[], [], []]
    assert am(4) == ["Deine Retro ist noch offen"]
    assert no_network[0]["url"].endswith("#/freizeit/retro")
    antworten("judith")
    assert am(7) == []
    als("david", "PUT", "/gespraech", {"nr": 1, "fertig": True})
    assert am(10) == []
    # Mitteilungen aus: nichts, auch nicht „bereit“
    for p in profile:
        p["push_freizeit"] = False
    paar["heute"] = date(2027, 2, 4)
    no_network.clear()
    assert push.send_retro(profile) == {}
    # Allein gibt es keine Retro
    assert retro.erinnerungen(profile[:1], "") == {}


def test_fertig_mitteilung_nur_an_den_anderen(paar, db, monkeypatch):
    an = []
    monkeypatch.setattr(push, "send_to_user", lambda uid, m, *a: an.append((uid, m["title"])))
    antworten("judith", fertig=False)
    assert an == []
    antworten("judith")
    # Noch mal geöffnet und wieder fertig: keine zweite Mitteilung
    antworten("judith", fertig=False)
    antworten("judith")
    assert an == [(USER, "Judith ist fertig mit der Retro")]


def test_mitteilung_scheitert_leise(paar, monkeypatch, capsys):
    monkeypatch.setattr(push, "send_to_user", lambda *a: 1 / 0)
    assert antworten("david")[0] == 200
    assert antworten("judith")[0] == 200
    assert "nicht gesendet" in capsys.readouterr().out
