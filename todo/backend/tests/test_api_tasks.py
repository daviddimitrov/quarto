from datetime import timedelta

import api
from conftest import USER, add_task, call


def iso(days=0):
    return (api.today() + timedelta(days=days)).isoformat()


def test_ohne_login_oder_fremder_nutzer_verboten(profile):
    assert call("GET /user/{userId}/tasks", login="")[0] == 403
    assert call("GET /user/{userId}/tasks", path={"userId": "fremd"})[0] == 403


def test_unbekannte_route():
    assert call("GET /nichts")[0] == 404


def test_users(profile):
    status, body = call("GET /user")
    assert status == 200
    assert body["name"] == "David"


def test_anlegen_lesen_aendern_loeschen(profile, db):
    status, body = call("POST /task", {"name": "Bad", "duration": 10, "dueDate": iso()})
    assert status == 201
    tid = body["task"]["id"]
    assert call("GET /user/{userId}/task/{taskId}", path={"taskId": tid})[1]["name"] == "Bad"
    status, body = call("PUT /user/{userId}/task/{taskId}", {"name": "Bad putzen"}, path={"taskId": tid})
    assert body["name"] == "Bad putzen"
    assert body["woche"] is False
    assert call("PUT /user/{userId}/task/{taskId}", {"woche": True}, path={"taskId": tid})[1]["woche"] is True
    assert call("DELETE /user/{userId}/task/{taskId}", path={"taskId": tid})[0] == 200
    assert call("GET /user/{userId}/task/{taskId}", path={"taskId": tid})[0] == 404


def test_tageszeit_setzen_pruefen_loeschen(profile, db):
    tid = call("POST /task", {"name": "Pillen", "tageszeit": "morgens"})[1]["task"]["id"]

    def put(body):
        return call("PUT /user/{userId}/task/{taskId}", body, path={"taskId": tid})[1]["tageszeit"]

    assert put({"name": "Pillen"}) == "morgens"
    assert put({"tageszeit": "abends"}) == "abends"
    assert put({"tageszeit": "nachts"}) is None
    assert put({"tageszeit": "mittags"}) is None
    assert put({"tageszeit": None}) is None


def test_anlegen_ohne_name(profile):
    assert call("POST /task", {"duration": 5})[0] == 400


def test_listen_heute_alle_einmalig_arbeit(profile, db):
    add_task(db, "a", today=1, ordnung=2)
    add_task(db, "b", today=1, ordnung=1)
    add_task(db, "c", due_date=iso(3))
    add_task(db, "l", long_term=True)
    add_task(db, "w", today=1, kontext="arbeit")
    assert [t["id"] for t in call("GET /user/{userId}/tasks/today")[1]] == ["b", "a"]
    assert {t["id"] for t in call("GET /user/{userId}/tasks")[1]} == {"a", "b", "c"}
    assert [t["id"] for t in call("GET /user/{userId}/tasks/long")[1]] == ["l"]
    arbeit = call("GET /user/{userId}/tasks/today", query={"kontext": "arbeit"})[1]
    assert [t["id"] for t in arbeit] == ["w"]


def test_erledigen_einmalig_und_wiederkehrend(profile, db):
    add_task(db, "once", today=1, duration=5)
    sub = [{"id": "s", "name": "x", "done": True}]
    add_task(db, "rep", today=1, duration=10, rhythm=7, due_date=iso(), subtasks=sub)
    assert call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "once"})[0] == 202
    assert api.get_item(USER, "once") is None
    call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "rep"})
    rep = api.get_item(USER, "rep")
    assert rep["due_date"] == iso(7)
    assert rep["today"] == 0
    assert rep["subtasks"][0]["done"] is False
    assert call("GET /user/{userId}/profile")[1]["doneToday"] == 15
    assert call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "weg"})[0] == 404


def test_heute_umschalten_und_verschieben(profile, db):
    add_task(db, "t", today=0)
    call("PATCH /user/{userId}/task/{taskId}/today", path={"taskId": "t"})
    assert api.get_item(USER, "t")["today"] == 1
    call("PATCH /user/{userId}/task/{taskId}/tomorrow", path={"taskId": "t"})
    assert api.get_item(USER, "t")["due_date"] == iso(1)
    call("PATCH /user/{userId}/task/{taskId}/next-week", path={"taskId": "t"})
    assert api.get_item(USER, "t")["due_date"] == iso(7)
    assert call("PATCH /user/{userId}/task/{taskId}/today", path={"taskId": "x"})[0] == 404
    assert call("PATCH /user/{userId}/task/{taskId}/tomorrow", path={"taskId": "x"})[0] == 404


def test_ersatz_vorschlaege(profile, db):
    add_task(db, "faellig", due_date=iso(-1), duration=5, priority=2)
    add_task(db, "spaeter", due_date=iso(2), duration=5)
    add_task(db, "zu_lang", due_date=iso(-1), duration=60)
    add_task(db, "heute", due_date=iso(), duration=5, today=1)
    add_task(db, "ever", due_date=iso(-3), duration=5, evergreen=True)
    add_task(db, "heute_faellig", due_date=iso(), duration=5)
    status, body = call("GET /user/{userId}/tasks/replacements", query={"exclude": "heute_faellig"})
    assert status == 200
    # Nur bis heute fällig, ohne Zeitgrenze, nach Priorität
    assert [t["id"] for t in body] == ["faellig", "zu_lang"]
    alle = call("GET /user/{userId}/tasks/replacements")[1]
    assert [t["id"] for t in alle] == ["faellig", "zu_lang", "heute_faellig"]


def test_neu_verteilen(profile, db):
    add_task(db, "alt1", due_date=iso(-10), duration=10, rhythm=7)
    add_task(db, "alt2", due_date=iso(-3), duration=10, rhythm=7)
    status, body = call("POST /user/{userId}/redistribute")
    assert status == 200
    assert body["moved"] == 2
    assert all(api.get_item(USER, t)["due_date"] > iso() for t in ("alt1", "alt2"))


def test_collect_manuell(profile, db):
    add_task(db, "f", due_date=iso(-1), duration=5, rhythm=7)
    status, _ = call("PATCH /user/{userId}/tasks/today")
    assert status == 202
    assert api.get_item(USER, "f")["today"] == 1


def test_profil_lesen_und_schreiben(profile):
    status, body = call("GET /user/{userId}/profile")
    assert body["dailyLimit"] == 15
    assert body["plantaConnected"] is False
    ok = {"dailyLimit": 20, "maxLimit": 40}
    status, body = call("PUT /user/{userId}/profile", ok)
    assert status == 200
    assert body["maxLimit"] == 40
    assert call("PUT /user/{userId}/profile", {"dailyLimit": "x", "maxLimit": 1})[0] == 400
    assert call("PUT /user/{userId}/profile", {"dailyLimit": 50, "maxLimit": 40})[0] == 400
    assert call("GET /user/{userId}/profile")[1]["abendAb"] == "18:00"
    assert call("PUT /user/{userId}/profile", {**ok, "abendAb": "17:30"})[1]["abendAb"] == "17:30"
    assert call("PUT /user/{userId}/profile", {**ok, "abendAb": "17:10"})[0] == 400
    assert call("PUT /user/{userId}/profile", {**ok, "abendAb": "01:00"})[0] == 400


def test_ort_fuer_das_wetter(profile):
    put, ok = "PUT /user/{userId}/profile", {"dailyLimit": 20, "maxLimit": 40}
    assert call("GET /user/{userId}/profile")[1]["ort"] is None
    ort = {"name": "Musterstadt, Hessen", "lat": 50.12345, "lon": 8.0}
    gespeichert = {"name": "Musterstadt, Hessen", "lat": 50.12, "lon": 8}
    assert call(put, {**ok, "ort": ort})[1]["ort"] == gespeichert
    assert call(put, ok)[1]["ort"] == gespeichert
    for falsch in ("Musterstadt", {"name": "X"}, {**ort, "lat": 91}, {**ort, "lon": float("nan")}, {**ort, "name": ""}):
        assert call(put, {**ok, "ort": falsch})[0] == 400
    assert call(put, {**ok, "ort": None})[1]["ort"] is None


def test_mitteilungen_einstellen(profile, db):
    get, put = "GET /user/{userId}/push/settings", "PUT /user/{userId}/push/settings"
    db.put_item(Item={"PK": "USER#j", "SK": "PROFILE", "name": "judith"})
    an = {"todo": True, "einkauf": True, "freizeit": True, "morgens": "07:30", "name": "Judith"}
    assert call(get) == (200, an)
    assert call(put, {"freizeit": False}) == (200, {**an, "freizeit": False})
    assert call(put, {"morgens": "06:45"})[1]["morgens"] == "06:45"
    assert call(get)[1]["freizeit"] is False
    for bad in ({}, {"todo": "ja"}, {"morgens": "07:10"}, {"morgens": "24:00"}):
        assert call(put, bad)[0] == 400


def test_push_abo_und_test(profile, no_network, db):
    sub = {"endpoint": "https://push.example/abc", "keys": {"p256dh": "k", "auth": "a"}}
    assert call("POST /user/{userId}/push", {"subscription": sub})[0] == 201
    assert call("POST /user/{userId}/push", {"subscription": {"endpoint": "http://x"}})[0] == 400
    assert call("POST /user/{userId}/push/test")[0] == 200
    assert no_network
    assert call("DELETE /user/{userId}/push", {"endpoint": sub["endpoint"]})[0] == 200


def test_abhaken_schickt_keine_mitteilung(profile, no_network, db):
    call("POST /user/{userId}/push", {"subscription": {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}}})
    call("POST /task", {"name": "Neu", "today": 1, "duration": 5})
    assert not no_network


def test_fehler_im_handler_wird_500(profile, monkeypatch):
    def boom(p, b):
        raise RuntimeError("kaputt")

    monkeypatch.setitem(api.ROUTES, "GET /user/{userId}/tasks", boom)
    assert call("GET /user/{userId}/tasks")[0] == 500


def test_heute_und_einmalig_gemeinsam_arbeit_nur_werktags(profile, db, monkeypatch):
    from datetime import date

    add_task(db, "p", today=1, ordnung=1)
    add_task(db, "a", today=1, ordnung=2, kontext="arbeit")
    add_task(db, "lp", long_term=True)
    add_task(db, "la", long_term=True, kontext="arbeit")
    monkeypatch.setattr(api, "today", lambda: date(2026, 11, 30))  # Montag
    heute = call("GET /user/{userId}/tasks/today", query={"kontext": "alle"})[1]
    assert [(t["id"], t["kontext"]) for t in heute] == [("p", "privat"), ("a", "arbeit")]
    assert {t["id"] for t in call("GET /user/{userId}/tasks/long", query={"kontext": "alle"})[1]} == {"lp", "la"}
    monkeypatch.setattr(api, "today", lambda: date(2026, 11, 29))  # Sonntag
    assert [t["id"] for t in call("GET /user/{userId}/tasks/today", query={"kontext": "alle"})[1]] == ["p"]
    assert [t["id"] for t in call("GET /user/{userId}/tasks/long", query={"kontext": "alle"})[1]] == ["lp"]
    # Alle zeigt Arbeit immer
    assert [t["id"] for t in call("GET /user/{userId}/tasks", query={"kontext": "arbeit"})[1]] == ["a"]


def test_heute_erledigt_liste_und_aufraeumen(profile, db):
    import collect_today

    add_task(db, "a", name="Bad", today=1, duration=5)
    add_task(db, "w", name="Bericht", today=1, kontext="arbeit")
    call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "a"})
    call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "w"})
    done = call("GET /user/{userId}/tasks/done")[1]
    names = [d["name"] for d in done]
    assert names[0] == "Bad"
    assert ("Bericht" in names) == (api.today().weekday() < 5)
    db.put_item(Item={"PK": f"USER#{USER}", "SK": "DONE#2000-01-01#x", "task_id": "x", "name": "alt"})
    collect_today.collect_for_user(USER, nightly=True)
    keys = [i["SK"] for i in api.query_all(f"USER#{USER}") if i["SK"].startswith("DONE#")]
    assert "DONE#2000-01-01#x" not in keys
    assert len(keys) == 2


DONE = "PATCH /user/{userId}/task/{taskId}/done"


def test_erledigtes_wieder_oeffnen(profile, db):
    schritte = [{"id": "s", "name": "Ecke", "done": True}]
    add_task(db, "serie", today=1, duration=5, rhythm=7, due_date="2026-11-20", zuletzt="2026-11-13", subtasks=schritte)
    add_task(db, "einmal", today=1, notiz="Link", long_term=True)
    for tid in ("serie", "einmal"):
        call(DONE, {"op": tid}, {"taskId": tid})
    call("PUT /user/{userId}/task/{taskId}", {"name": "Umbenannt"}, {"taskId": "serie"})
    assert [d["task"]["today"] for d in call("GET /user/{userId}/tasks/done")[1]] == [1, 1]

    for tid in ("serie", "einmal"):
        assert call(DONE, {"undone": True}, {"taskId": tid})[0] == 202
    serie = api.get_item(USER, "serie")
    assert (serie["today"], serie["due_date"], serie["zuletzt"]) == (1, "2026-11-20", "2026-11-13")
    assert serie["subtasks"] == schritte
    # Änderungen nach dem Abhaken bleiben
    assert serie["name"] == "Umbenannt"
    assert api.get_item(USER, "einmal")["notiz"] == "Link"
    assert call("GET /user/{userId}/tasks/done")[1] == []
    assert api.get_profile(USER)["done_minutes"] == 0
    # Zweiter Versuch ändert nichts, danach geht Abhaken wieder
    assert call(DONE, {"undone": True}, {"taskId": "serie"})[0] == 404
    assert call(DONE, {"op": "neu"}, {"taskId": "serie"})[0] == 202
    assert api.get_item(USER, "serie")["today"] == 0


def test_wieder_oeffnen_ohne_gemerkten_stand(profile, db):
    add_task(db, "serie", today=0, rhythm=7, due_date="2099-01-01")
    for tid in ("serie", "weg"):
        sk = f"DONE#{api.today().isoformat()}#{tid}"
        db.put_item(Item={"PK": f"USER#{USER}", "SK": sk, "task_id": tid, "name": tid, "kontext": "privat"})
        assert call(DONE, {"undone": True}, {"taskId": tid})[0] == 202
    assert api.get_item(USER, "serie")["due_date"] == api.today().isoformat()
    assert api.get_item(USER, "weg")["today"] == 1


def test_planta_laesst_sich_nicht_wieder_oeffnen(profile, db):
    item = add_task(db, "p", today=1, planta_key="x")
    api.record_done(USER, item)
    assert call("GET /user/{userId}/tasks/done")[1][0]["task"] is None
    assert call(DONE, {"undone": True}, {"taskId": "p"})[0] == 404


def test_verschobene_evergreen_kopie_unter_einmalig(profile, db):
    add_task(db, "weg", spontan=True, today=0, due_date="2099-01-01")
    add_task(db, "heute", spontan=True, today=1)
    add_task(db, "ohne", spontan=True, today=0)
    long = call("GET /user/{userId}/tasks/long")[1]
    assert [t["id"] for t in long] == ["weg"]
    assert long[0]["spontan"] is True
    assert long[0]["dueDate"] == "2099-01-01"


def test_abhaken_nach_mitternacht_zaehlt_zum_vortag(profile, db, monkeypatch):
    from datetime import datetime

    class Nacht(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 1, 0, 32, tzinfo=tz)

    monkeypatch.setattr(api, "datetime", Nacht)
    assert str(api.today()) == "2026-11-30"
    add_task(db, "zahnseide", today=1, duration=2, rhythm=1, due_date="2026-11-29")
    call("PATCH /user/{userId}/task/{taskId}/done", path={"taskId": "zahnseide"})
    assert api.get_item(USER, "zahnseide")["due_date"] == "2026-12-01"
    assert [d["name"] for d in call("GET /user/{userId}/tasks/done")[1]] == ["zahnseide"]

    class Morgen(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 1, 2, 0, tzinfo=tz)

    monkeypatch.setattr(api, "datetime", Morgen)
    assert str(api.today()) == "2026-12-01"


def test_deadline_nachtraeglich_setzen_und_entfernen(profile, db):
    add_task(db, "steuer", long_term=True, today=0)
    status, dto = call("PUT /user/{userId}/task/{taskId}", {"deadline": "2026-12-11"}, path={"taskId": "steuer"})
    assert status == 200
    assert dto["deadline"] == "2026-12-11"
    call("PUT /user/{userId}/task/{taskId}", {"deadline": ""}, path={"taskId": "steuer"})
    assert "deadline" not in api.get_item(USER, "steuer")


OP = "0123456789abcdef0123456789abcdef"


def test_offline_doppelt_erledigt_zaehlt_einmal(profile, db):
    add_task(db, "rep", today=1, duration=10, rhythm=7, due_date=iso())
    for _ in range(2):
        assert call("PATCH /user/{userId}/task/{taskId}/done", {"op": OP}, path={"taskId": "rep"})[0] == 202
    assert api.get_item(USER, "rep")["due_date"] == iso(7)
    # Bearbeiten lässt den Tag des letzten Abhakens stehen
    call("PUT /user/{userId}/task/{taskId}", {"name": "Neu"}, path={"taskId": "rep"})
    assert call("GET /user/{userId}/task/{taskId}", path={"taskId": "rep"})[1]["zuletzt"] == iso()
    assert call("GET /user/{userId}/profile")[1]["doneToday"] == 10
    # Eine neue Änderung zählt wieder
    call("PATCH /user/{userId}/task/{taskId}/done", {"op": "f" * 32}, path={"taskId": "rep"})
    assert call("GET /user/{userId}/profile")[1]["doneToday"] == 20


def test_offline_heute_mit_ziel_statt_umschalten(profile, db):
    add_task(db, "t", today=0)
    for _ in range(2):
        call("PATCH /user/{userId}/task/{taskId}/today", {"today": 1}, path={"taskId": "t"})
    assert api.get_item(USER, "t")["today"] == 1
    call("PATCH /user/{userId}/task/{taskId}/today", {"today": 0}, path={"taskId": "t"})
    call("PATCH /user/{userId}/task/{taskId}/today", {"today": 0}, path={"taskId": "t"})
    assert api.get_item(USER, "t")["today"] == 0


def test_offline_doppelt_angelegt_gibt_es_einmal(profile, db):
    first = call("POST /task", {"name": "Milch", "longTerm": True, "op": OP})
    again = call("POST /task", {"name": "Milch", "longTerm": True, "op": OP})
    assert first[0] == again[0] == 201
    assert first[1]["task"]["id"] == again[1]["task"]["id"]
    tasks = [i for i in api.query_all(f"USER#{USER}") if i["SK"].startswith("TASK#")]
    assert len(tasks) == 1
    # Ungültige Kennungen werden ignoriert
    call("POST /task", {"name": "Brot", "op": "kaputt"})
    assert "op" not in api.get_item(USER, call("POST /task", {"name": "Eier"})[1]["task"]["id"])


def test_am_vortag_erledigt(profile, db):
    add_task(db, "zahnseide", today=1, duration=2, rhythm=1, due_date=iso(-1))
    add_task(db, "woche", rhythm=2, due_date=iso(-1))
    call("PATCH /user/{userId}/task/{taskId}/done", {"yesterday": True}, path={"taskId": "zahnseide"})
    call("PATCH /user/{userId}/task/{taskId}/done", {"yesterday": True}, path={"taskId": "woche"})
    assert api.get_item(USER, "zahnseide")["due_date"] == iso()
    assert api.get_item(USER, "woche")["due_date"] == iso(1)
    assert api.get_item(USER, "woche")["zuletzt"] == iso(-1)
    assert call("GET /user/{userId}/tasks/done")[1] == []
    assert call("GET /user/{userId}/profile")[1]["doneToday"] == 0


def test_einzelner_unteraufgaben_haken_laesst_andere_stehen(profile, db):
    sub = [{"id": "m", "name": "Morgens", "done": False}, {"id": "r", "name": "Rosa", "done": True}]
    add_task(db, "pillen", today=1, rhythm=1, due_date=iso(), subtasks=sub)
    status, body = call(
        "PUT /user/{userId}/task/{taskId}", {"subtaskDone": {"id": "m", "done": True}}, path={"taskId": "pillen"}
    )
    assert status == 200
    assert [(s["name"], s["done"]) for s in body["subtasks"]] == [("Morgens", True), ("Rosa", True)]


def test_auszeit_planen_und_beenden(profile, db):
    route = "PUT /user/{userId}/auszeit"
    heute = lambda: {t["id"] for t in call("GET /user/{userId}/tasks/today", query={"kontext": "alle"})[1]}  # noqa: E731
    add_task(db, "bad", today=1, due_date=iso(-3), rhythm=7)
    add_task(db, "medizin", today=1, due_date=iso(), rhythm=1)
    add_task(db, "pflanze", today=1, planta_key="p:w")
    zeit = {"von": iso(-3), "bis": iso(3)}
    status, body = call(route, {"travel": zeit, "zuhause": {"bad": True}})
    assert (status, body["travelTo"], body["vacationTo"]) == (200, iso(3), None)
    assert heute() == {"medizin"}
    alle = call("GET /user/{userId}/tasks", query={"kontext": "privat"})[1]
    assert {t["id"] for t in alle if t["pausiert"]} == {"bad", "pflanze"}
    # Unterwegs Angelegtes kommt ohne Zutun
    add_task(db, "neu", today=1, spontan=True)
    assert heute() == {"medizin", "neu"}
    # Die Zeitlimits lassen die Auszeit in Ruhe
    assert call("PUT /user/{userId}/profile", {"dailyLimit": 20, "maxLimit": 40})[1]["travelTo"] == iso(3)
    # Früher zurück: drei freie Tage, nur Pausiertes rückt
    assert call(route, {"travel": None})[1]["travelTo"] is None
    assert api.get_item(USER, "bad")["due_date"] == iso()
    assert api.get_item(USER, "medizin")["due_date"] == iso()
    # Vor dem Start abgesagt: nichts rückt
    call(route, {"travel": {"von": iso(1), "bis": iso(3)}})
    call(route, {"travel": None})
    assert api.get_item(USER, "bad")["due_date"] == iso()
    for kaputt in ({"von": iso(3), "bis": iso()}, {"von": iso()}, {"von": "x", "bis": "y"}, "x"):
        assert call(route, {"vacation": kaputt})[0] == 400
