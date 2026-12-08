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
