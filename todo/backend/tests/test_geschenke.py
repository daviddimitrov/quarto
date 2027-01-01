import json

from conftest import USER, api, call

BASE = "/user/{userId}/geschenke"


def add_person(name, **extra):
    status, body = call(f"POST {BASE}/personen", {"name": name, **extra})
    assert status == 201
    return body


def add_idea(person_id, **fields):
    status, body = call(f"POST {BASE}/personen/{{personId}}/ideen", fields, path={"personId": person_id})
    assert status == 201, body
    return body


def test_leer_mit_standard_anlaessen(profile):
    status, body = call(f"GET {BASE}")
    assert status == 200
    assert body["personen"] == []
    assert "Geburtstag" in body["anlaesse"]
    assert "Weihnachten" in body["anlaesse"]
    assert body["mitglieder"] == [{"id": USER, "name": "David"}]


def test_person_und_ideen(profile):
    mama = add_person("  Mama ")
    add_person("Anton")
    idea = add_idea(mama["id"], name="Kochbuch", link="www.example.com/buch", notiz="Das grüne")
    assert idea["link"] == "https://www.example.com/buch"
    assert idea["verschenkt"] is None
    body = call(f"GET {BASE}")[1]
    assert [p["name"] for p in body["personen"]] == ["Anton", "Mama"]
    assert body["personen"][1]["ideen"][0]["notiz"] == "Das grüne"


def test_verschenken_und_zuruecknehmen(profile):
    mama = add_person("Mama")
    idea = add_idea(mama["id"], name="Schal")
    path = {"personId": mama["id"], "ideaId": idea["id"]}
    route = f"PUT {BASE}/personen/{{personId}}/ideen/{{ideaId}}"
    assert call(route, {"verschenkt": {"anlass": "Muttertag", "datum": "bad"}}, path=path)[0] == 400
    assert call(route, {"verschenkt": {"anlass": "Muttertag", "datum": "2026-05-10"}}, path=path)[0] == 200
    status, saved = call(route, {"verschenkt": {"anlass": "Muttertag", "datum": "2026"}}, path=path)
    assert status == 200
    assert saved["verschenkt"] == {"anlass": "Muttertag", "datum": "2026"}
    assert saved["name"] == "Schal"
    body = call(f"GET {BASE}")[1]
    assert "Muttertag" in body["anlaesse"]
    saved = call(route, {"verschenkt": None}, path=path)[1]
    assert saved["verschenkt"] is None


def test_ungueltiger_link_und_fehlender_name(profile):
    mama = add_person("Mama")
    route = f"POST {BASE}/personen/{{personId}}/ideen"
    assert call(route, {"name": "X", "link": "javascript:alert(1)"}, path={"personId": mama["id"]})[0] == 400
    assert call(route, {"name": " "}, path={"personId": mama["id"]})[0] == 400
    assert call(f"POST {BASE}/personen", {"name": ""})[0] == 400


def test_umbenennen_und_loeschen_mit_ideen(profile, db):
    mama = add_person("Mama")
    add_idea(mama["id"], name="Schal")
    status, renamed = call(f"PUT {BASE}/personen/{{personId}}", {"name": "Mutti"}, path={"personId": mama["id"]})
    assert status == 200
    assert renamed["name"] == "Mutti"
    assert call(f"DELETE {BASE}/personen/{{personId}}", path={"personId": mama["id"]})[0] == 200
    assert db.scan()["Items"] == [profile]
    assert call(f"DELETE {BASE}/personen/{{personId}}", path={"personId": mama["id"]})[0] == 404


def test_verborgen_vor_anderem_nutzer(profile, db):
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Lena"})
    lena = add_person("Lena", hiddenFrom=["u2", USER])
    assert lena["hiddenFrom"] == ["u2"]  # vor sich selbst verbergen geht nicht
    add_person("Mama")

    # Lena sieht ihre eigene Geschenkliste nicht und kann sie auch nicht ändern
    def as_lena(route, body=None, path=None):
        event = {
            "routeKey": route,
            "body": json.dumps(body) if body is not None else None,
            "pathParameters": {"userId": "u2", **(path or {})},
            "headers": {},
            "requestContext": {"authorizer": {"jwt": {"claims": {"cognito:username": "lena"}}}},
        }
        resp = api.lambda_handler(event, None)
        return resp["statusCode"], json.loads(resp["body"])

    body = as_lena(f"GET {BASE}")[1]
    assert [p["name"] for p in body["personen"]] == ["Mama"]
    spy = as_lena(f"POST {BASE}/personen/{{personId}}/ideen", {"name": "Spion"}, path={"personId": lena["id"]})
    assert spy[0] == 404
    assert as_lena(f"DELETE {BASE}/personen/{{personId}}", path={"personId": lena["id"]})[0] == 404
    # David sieht beide
    assert [p["name"] for p in call(f"GET {BASE}")[1]["personen"]] == ["Lena", "Mama"]


def test_ostern_und_monate():
    from datetime import date

    import geschenke

    assert geschenke.ostern(2026) == date(2026, 4, 5)
    assert geschenke.ostern(2027) == date(2027, 3, 28)
    assert geschenke.on("muttertag", 2026) == date(2026, 5, 10)
    assert geschenke.on("muttertag", 2027) == date(2027, 5, 9)
    assert geschenke.months_before(date(2026, 12, 24), 2) == date(2026, 10, 24)
    assert geschenke.months_before(date(2027, 1, 15), 2) == date(2026, 11, 15)
    assert geschenke.months_before(date(2026, 5, 31), 1) == date(2026, 4, 30)
    assert geschenke.next_date("12-24", date(2026, 12, 25)) == date(2027, 12, 24)


def test_termin_legt_todo_mit_unteraufgaben_an(profile, db):
    from datetime import date

    import geschenke

    judith = add_person("Judith")
    rosa = add_person("Rosa")
    route = f"POST {BASE}/termine"
    assert call(route, {"name": "Weihnachten", "regel": "13-01"})[0] == 400
    status, termin = call(route, {"name": "Weihnachten", "regel": "12-24", "personen": [judith["id"], rosa["id"]]})
    assert status == 201, termin
    body = call(f"GET {BASE}")[1]
    assert body["termine"][0]["personen"] == [judith["id"], rosa["id"]]

    assert geschenke.create_todos(date(2026, 10, 23)) == []
    assert geschenke.create_todos(date(2026, 10, 24)) == ["Geschenke Weihnachten"]
    assert geschenke.create_todos(date(2026, 10, 25)) == []  # nur einmal pro Jahr
    tasks = [i for i in db.scan()["Items"] if i["SK"].startswith("TASK#")]
    assert len(tasks) == 1
    t = tasks[0]
    assert t["PK"] == f"USER#{USER}"
    assert t["long_term"]
    assert t["deadline"] == "2026-11-24"
    assert [s["name"] for s in t["subtasks"]] == ["Judith", "Rosa"]
    assert geschenke.create_todos(date(2027, 10, 24)) == ["Geschenke Weihnachten"]

    path = {"terminId": termin["id"]}
    assert call(f"DELETE {BASE}/termine/{{terminId}}", path=path)[0] == 200
    assert call(f"GET {BASE}")[1]["termine"] == []


def test_post_versand_todo(profile, db, monkeypatch):
    from datetime import date

    import geschenke

    monkeypatch.setattr(api, "today", lambda: date(2026, 12, 11))

    oma = add_person("Oma")
    rosa = add_person("Rosa")
    assert oma["post"] is False
    termin = call(
        f"POST {BASE}/termine", {"name": "Weihnachten", "regel": "12-24", "personen": [oma["id"], rosa["id"]]}
    )[1]
    assert geschenke.create_todos(date(2026, 10, 24)) == ["Geschenke Weihnachten"]

    # Schalter nachträglich: Versand-To-do kommt sofort, Haupt-To-do nicht doppelt
    status, body = call(f"PUT {BASE}/personen/{{personId}}", {"post": True}, path={"personId": oma["id"]})
    assert status == 400  # Name fehlt
    status, body = call(
        f"PUT {BASE}/personen/{{personId}}", {"name": "Oma", "post": True}, path={"personId": oma["id"]}
    )
    assert status == 200
    assert body["post"] is True
    assert call(f"GET {BASE}")[1]["personen"][0]["post"] is True
    # Speichern hat das Versand-To-do schon angelegt, der nächste Lauf nicht noch einmal
    assert geschenke.create_todos(date(2026, 12, 12)) == []
    task = next(i for i in db.scan()["Items"] if i.get("name") == "Geschenk an Oma verschicken")
    assert task["deadline"] == "2026-12-17"
    assert task["PK"] == f"USER#{USER}"

    # Nächstes Jahr beide zusammen, und weniger als eine Woche vorher keins mehr
    assert geschenke.create_todos(date(2027, 10, 24)) == ["Geschenke Weihnachten", "Geschenk an Oma verschicken"]
    call(
        f"PUT {BASE}/termine/{{terminId}}",
        {"name": "Geburtstag", "regel": "12-20", "personen": [oma["id"]]},
        path={"terminId": termin["id"]},
    )
    assert geschenke.create_todos(date(2028, 12, 14)) == ["Geschenke Geburtstag Oma"]


def test_besorgt_und_bewertung(profile):
    mama = add_person("Mama")
    path = {"personId": mama["id"], "ideaId": add_idea(mama["id"], name="Schal")["id"]}
    route = f"PUT {BASE}/personen/{{personId}}/ideen/{{ideaId}}"
    assert call(route, {"besorgt": True}, path=path)[1]["besorgt"] is True
    given = {"anlass": "Ostern", "datum": "2026", "gut": False}
    saved = call(route, {"verschenkt": given}, path=path)[1]
    assert saved["verschenkt"] == given
    assert saved["besorgt"] is True
    assert call(route, {"verschenkt": {**given, "gut": "ja"}}, path=path)[1]["verschenkt"] == {
        "anlass": "Ostern",
        "datum": "2026",
    }


def test_geburtstag_legt_anlass_an_und_folgt_der_person(profile):
    from datetime import date

    import geschenke

    route = f"PUT {BASE}/personen/{{personId}}"
    assert call(f"POST {BASE}/personen", {"name": "Mama", "geburtstag": "02-30"})[0] == 400
    assert call(f"POST {BASE}/personen", {"name": "Mama", "geburtstag": "ostern"})[0] == 400
    unbekannt = add_person("Mama", geburtstag=None)
    path = {"personId": unbekannt["id"]}
    assert unbekannt["geburtstag"] is None
    assert call(f"GET {BASE}")[1]["termine"] == []

    # Nachgetragen: Anlass entsteht, umbenennen und verschieben legt keinen zweiten an
    assert call(route, {"name": "Mama", "geburtstag": "05-12"}, path=path)[1]["geburtstag"] == "05-12"
    assert call(route, {"name": "Mutti", "geburtstag": "05-13"}, path=path)[0] == 200
    body = call(f"GET {BASE}")[1]
    assert [(t["name"], t["regel"], t["geburtstag"]) for t in body["termine"]] == [
        ("Geburtstag Mutti", "05-13", unbekannt["id"])
    ]
    assert body["personen"][0]["geburtstag"] == "05-13"
    assert "Geburtstag Mutti" not in body["anlaesse"]
    assert geschenke.create_todos(date(2027, 3, 13)) == ["Geschenke Geburtstag Mutti"]

    # Ohne Angabe bleibt er, mit „Weiß ich nicht“ oder ohne Person ist er weg
    assert call(route, {"name": "Mutti"}, path=path)[1]["geburtstag"] == "05-13"
    assert call(route, {"name": "Mutti", "geburtstag": None}, path=path)[1]["geburtstag"] is None
    assert call(f"GET {BASE}")[1]["termine"] == []
    call(route, {"name": "Mutti", "geburtstag": "05-13"}, path=path)
    assert call(f"DELETE {BASE}/personen/{{personId}}", path=path)[0] == 200
    assert call(f"GET {BASE}")[1]["termine"] == []


def test_von_hand_angelegte_geburtstage_werden_uebernommen(profile):
    otto = add_person("Otto")
    lina = add_person("Lina")
    for name, regel, personen in [
        ("Otto", "07-01", [otto]),
        ("Linas Geburtstag", "08-01", [lina]),
        ("Lina Namenstag", "09-01", [lina]),
        ("Ostern", "ostern", [lina]),
        ("Geburtstag", "06-01", [otto, lina]),
    ]:
        body = {"name": name, "regel": regel, "personen": [p["id"] for p in personen]}
        assert call(f"POST {BASE}/termine", body)[0] == 201
    body = call(f"GET {BASE}")[1]
    assert {p["name"]: p["geburtstag"] for p in body["personen"]} == {"Otto": "07-01", "Lina": "08-01"}
    assert sum(bool(t["geburtstag"]) for t in body["termine"]) == 2

    path = {"personId": otto["id"]}
    call(f"PUT {BASE}/personen/{{personId}}", {"name": "Ottilie", "geburtstag": "07-02"}, path=path)
    after = call(f"GET {BASE}")[1]["termine"]
    assert len(after) == 5
    assert next(t for t in after if t["geburtstag"] == otto["id"])["name"] == "Geburtstag Ottilie"

    # Löschen nimmt nur den eigenen Geburtstag mit, nicht den gemeinsamen Anlass
    assert call(f"DELETE {BASE}/personen/{{personId}}", path=path)[0] == 200
    assert len(call(f"GET {BASE}")[1]["termine"]) == 4
