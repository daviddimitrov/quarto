"""Rollen: Konten mit Cognito-Gruppe sehen nur ihre Bereiche, serverseitig geprüft."""

import json
import pathlib

import pytest

import api
import media
import rechte
from conftest import USER, call

ROLLEN = (pathlib.Path(__file__).parents[3] / "rollen.json").read_text()


@pytest.fixture(autouse=True)
def rollen(monkeypatch):
    monkeypatch.setenv("ROLLEN", ROLLEN)
    monkeypatch.setenv("HAUSHALT_USER", "david")


def as_judith(route, body=None, path=None, groups="[familie]", user_id=None):
    """Wie conftest.call, aber mit Gruppen-Claim so, wie das HTTP-API ihn weiterreicht (Text)."""
    params = dict(path or {})
    if user_id:
        params["userId"] = user_id
    event = {
        "routeKey": route,
        "body": json.dumps(body) if body is not None else None,
        "pathParameters": params,
        "queryStringParameters": None,
        "headers": {},
        "requestContext": {"authorizer": {"jwt": {"claims": {"cognito:username": "judith", "cognito:groups": groups}}}},
    }
    resp = api.lambda_handler(event, None)
    return resp["statusCode"], json.loads(resp["body"])


def judith_id():
    status, me = as_judith("GET /user")
    assert status == 200
    return me["id"]


def test_gruppen_aus_text_und_liste():
    assert rechte.gruppen({"cognito:groups": "[familie andere]"}) == ["familie", "andere"]
    assert rechte.gruppen({"cognito:groups": ["familie"]}) == ["familie"]
    assert rechte.gruppen({}) == []


def test_bereiche(monkeypatch):
    monkeypatch.setenv("ROLLEN", ROLLEN)
    assert rechte.bereiche({}) == rechte.ALLE
    assert rechte.bereiche({"cognito:groups": "[familie]"}) == {
        "kino",
        "buecher",
        "geschenke",
        "einkauf",
        "dinner",
        "vorrat",
    }
    # Unbekannte Gruppe: nichts erlaubt
    assert rechte.bereiche({"cognito:groups": "[gast]"}) == frozenset()
    # Ohne Konfiguration bleibt eine Rolle gesperrt
    monkeypatch.delenv("ROLLEN")
    assert rechte.bereiche({"cognito:groups": "[familie]"}) == frozenset()


def test_route_area():
    assert api.route_area("GET /user") is None
    assert api.route_area("GET /media/search") == "kino"
    assert api.route_area("DELETE /user/{userId}/media/{mediaId}") == "kino"
    assert api.route_area("PUT /user/{userId}/aufbruch") == "aufbruch"
    assert api.route_area("GET /user/{userId}/tasks/today") == "todo"
    assert api.route_area("POST /task") == "todo"
    assert api.route_area("POST /user/{userId}/push") == "todo"
    assert api.route_area("PUT /user/{userId}/geschenke/personen/{personId}") == "geschenke"
    assert api.route_area("GET /books/search") == "buecher"
    assert api.route_area("PUT /user/{userId}/books/{bookId}") == "buecher"


def test_profil_wird_beim_ersten_aufruf_angelegt(profile, db):
    uid = judith_id()
    assert uid != USER
    item = db.get_item(Key={"PK": f"USER#{uid}", "SK": "PROFILE"})["Item"]
    assert item["name"] == "Judith"
    assert item["rolle"] == "familie"
    # Zweiter Aufruf legt nichts doppelt an
    api._LOGIN_CACHE.clear()
    assert judith_id() == uid


def test_ohne_gruppe_kein_profil_und_kein_zugriff(db):
    status, _ = call("GET /user", login="fremd")
    assert status == 403


@pytest.mark.parametrize(
    "route",
    [
        "GET /user/{userId}/tasks",
        "GET /user/{userId}/tasks/today",
        "GET /user/{userId}/profile",
        "PUT /user/{userId}/profile",
        "POST /user/{userId}/quick-key",
        "GET /user/{userId}/aufbruch",
        "PUT /user/{userId}/aufbruch",
        "POST /user/{userId}/push",
        "PUT /user/{userId}/notifications",
        "POST /user/{userId}/planta",
    ],
)
def test_todo_und_aufbruch_gesperrt(profile, route):
    uid = judith_id()
    assert as_judith(route, {}, user_id=uid)[0] == 403


def test_aufgabe_anlegen_gesperrt(profile):
    uid = judith_id()
    status, _ = as_judith("POST /task", {"name": "Geheim", "user_id": uid})
    assert status == 403


def test_kino_eigene_und_gemeinsame_liste(profile, monkeypatch):
    monkeypatch.setattr(media, "tmdb", lambda path, **params: {"title": "Film", "release_dates": {"results": []}})
    media.store(USER, "movie", 7, {"title": "Davids Film"})
    media.store(media.SHARED, "movie", 6, {"title": "Gemeinsam"})
    uid = judith_id()
    status, items = as_judith("GET /user/{userId}/media", user_id=uid)
    assert status == 200
    assert [i["title"] for i in items] == ["Gemeinsam"]
    status, item = as_judith("POST /user/{userId}/media", {"type": "movie", "tmdbId": 8}, user_id=uid)
    assert status == 201
    # Landet in Judiths eigener Liste, David sieht sie nicht
    assert [i["title"] for i in call("GET /user/{userId}/media")[1]] == ["Davids Film", "Gemeinsam"]
    route = "PATCH /user/{userId}/media/{mediaId}/watched"
    assert as_judith(route, path={"mediaId": item["id"]}, user_id=uid)[0] == 200
    # Davids eigener Film ist für Judith nicht erreichbar
    assert as_judith(route, path={"mediaId": "movie-7"}, user_id=uid)[0] == 404


def test_fremde_nutzer_id_bleibt_gesperrt(profile):
    judith_id()
    assert as_judith("GET /user/{userId}/media", user_id=USER)[0] == 403


def test_unbekannte_gruppe_darf_nichts(profile):
    status, _ = as_judith("GET /user/{userId}/media", groups="[gast]", user_id="x")
    assert status == 403


def test_hauptkonto_unveraendert(profile):
    assert call("GET /user/{userId}/tasks")[0] == 200
    assert call("GET /user/{userId}/aufbruch")[0] == 200
    assert call("GET /user/{userId}/media")[0] == 200


def test_geschenke_familie_sieht_nur_freigegebene_listen(profile):
    uid = judith_id()
    base = "/user/{userId}/geschenke"
    status, fuer_judith = call(f"POST {base}/personen", {"name": "Judith", "hiddenFrom": [uid]})
    assert status == 201
    call(f"POST {base}/personen", {"name": "Mama"})
    status, body = as_judith(f"GET {base}", user_id=uid)
    assert status == 200
    assert [x["name"] for x in body["personen"]] == ["Mama"]
    # Wer vor wem verborgen ist, sieht sie nicht
    assert body["mitglieder"] == []
    route = f"PUT {base}/personen/{{personId}}"
    assert as_judith(route, {"name": "Judith"}, path={"personId": fuer_judith["id"]}, user_id=uid)[0] == 404


def test_geschenke_familie_kann_sichtbarkeit_nicht_aendern(profile):
    uid = judith_id()
    base = "/user/{userId}/geschenke"
    status, papa = as_judith(f"POST {base}/personen", {"name": "Papa", "hiddenFrom": [USER]}, user_id=uid)
    assert status == 201
    assert papa["hiddenFrom"] == []
    _, mama = call(f"POST {base}/personen", {"name": "Mama", "hiddenFrom": ["jemand"]})
    route = f"PUT {base}/personen/{{personId}}"
    status, _ = as_judith(route, {"name": "Mama", "hiddenFrom": []}, path={"personId": mama["id"]}, user_id=uid)
    assert status == 200
    davids = {x["name"]: x for x in call(f"GET {base}")[1]["personen"]}
    assert davids["Papa"]["hiddenFrom"] == []
    assert davids["Mama"]["hiddenFrom"] == ["jemand"]
    # Ideen eintragen darf sie
    idea = f"POST {base}/personen/{{personId}}/ideen"
    assert as_judith(idea, {"name": "Buch"}, path={"personId": mama["id"]}, user_id=uid)[0] == 201


def test_geschenke_familie_sieht_keine_anlaesse(profile):
    uid = judith_id()
    base = "/user/{userId}/geschenke"
    assert call(f"POST {base}/termine", {"name": "Jahrestag", "regel": "06-01"})[0] == 201
    assert as_judith(f"GET {base}", user_id=uid)[1]["termine"] == []
    assert as_judith(f"POST {base}/termine", {"name": "X", "regel": "01-01"}, user_id=uid)[0] == 403


def test_buecher_eigene_liste_je_konto(profile, monkeypatch):
    import buecher

    monkeypatch.setattr(buecher, "lookup", lambda title, author: None)
    monkeypatch.setattr(buecher, "openlibrary", lambda title, author: None)
    monkeypatch.setattr(buecher, "google", lambda **params: [])
    monkeypatch.setattr(buecher, "first_year", lambda title, author: None)
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda title, author: None)
    uid = judith_id()
    book = {"googleId": "j1", "title": "Momo", "author": "Ende", "status": "merk", "cover": "https://x/c.jpg"}
    assert as_judith("POST /user/{userId}/books", book, user_id=uid)[0] == 201
    status, hers = as_judith("GET /user/{userId}/books", user_id=uid)
    assert status == 200
    assert len(hers) == 45  # Momo + Judiths Import aus To Do
    assert "Momo" in [b["title"] for b in hers]
    assert all(b["title"] != "Momo" for b in call("GET /user/{userId}/books")[1])


def test_geschenke_privat_nur_fuer_ersteller(profile):
    uid = judith_id()
    base = "/user/{userId}/geschenke"
    status, david = as_judith(f"POST {base}/personen", {"name": "David"}, user_id=uid)
    assert status == 201
    assert david["eigen"]
    route = f"PUT {base}/personen/{{personId}}"
    status, david = as_judith(route, {"name": "David", "privat": True}, path={"personId": david["id"]}, user_id=uid)
    assert status == 200
    assert david["privat"]
    assert [x["name"] for x in as_judith(f"GET {base}", user_id=uid)[1]["personen"]] == ["David"]
    assert call(f"GET {base}")[1]["personen"] == []
    assert call(route, {"name": "X"}, path={"personId": david["id"]})[0] == 404
    # Fremde Listen darf sie nicht privat schalten, auch alte ohne owner nicht
    _, mama = call(f"POST {base}/personen", {"name": "Mama"})
    api.table.update_item(
        Key={"PK": "GESCHENKE", "SK": f"PERSON#{mama['id']}"},
        UpdateExpression="REMOVE #o",
        ExpressionAttributeNames={"#o": "owner"},
    )
    status, mama_j = as_judith(route, {"name": "Mama", "privat": True}, path={"personId": mama["id"]}, user_id=uid)
    assert status == 200
    assert not mama_j["privat"]
    assert not mama_j["eigen"]
    # Das Hauptkonto darf alte Listen ohne owner privat schalten
    status, mama_d = call(route, {"name": "Mama", "privat": True}, path={"personId": mama["id"]})
    assert status == 200
    assert mama_d["privat"]
    assert as_judith(f"GET {base}", user_id=uid)[1]["personen"][0]["name"] == "David"
    assert len(as_judith(f"GET {base}", user_id=uid)[1]["personen"]) == 1
