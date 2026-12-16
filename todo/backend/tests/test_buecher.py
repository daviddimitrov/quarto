import io
import json

import pytest

import buecher
from conftest import USER, call

OPENLIBRARY = buecher.openlibrary  # echte Funktion, die Fixture ersetzt sie sonst


def vol(i, title, author="Blake Crouch", published="2019-06-11", cover=True):
    info = {"title": title, "authors": [author], "publishedDate": published}
    if cover:
        info["imageLinks"] = {"thumbnail": f"http://books.google.com/c?id={i}&edge=curl"}
    return {"id": i, "volumeInfo": info}


@pytest.fixture(autouse=True)
def fake_google(monkeypatch):
    calls = []

    def google(**params):
        calls.append(params)
        if "inauthor" in params["q"] and "intitle" not in params["q"]:
            return [
                vol("r1", "Recursion"),
                vol("r2", "Recursion: Roman"),
                vol("d1", "Dark Matter"),
                vol("n1", "Ohne Cover", cover=False),
            ]
        return [vol("x1", "Dark Matter", published="2016")]

    monkeypatch.setattr(buecher, "google", google)
    monkeypatch.setattr(buecher, "openlibrary", lambda title, author: None)
    return calls


def test_suche_liefert_https_cover():
    r = buecher.search("crouch")
    assert r[0] == {
        "googleId": "x1",
        "title": "Dark Matter",
        "author": "Blake Crouch",
        "published": "2016",
        "cover": "https://books.google.com/c?id=x1",
    }


def test_merken_lesen_bewerten():
    b = buecher.add(
        USER,
        {"googleId": "x1", "title": "Dark Matter", "author": "Blake Crouch", "status": "merk", "cover": "javascript:x"},
    )
    assert b["status"] == "merk"
    assert b["cover"] is None
    b = buecher.update(USER, "x1", {"status": "lese"})
    assert b["started"][:10] == buecher.today()
    assert len(b["started"]) == 16
    with pytest.raises(ValueError, match="rating"):
        buecher.update(USER, "x1", {"status": "gelesen"})
    b = buecher.update(USER, "x1", {"status": "gelesen", "rating": 0})
    assert (b["rating"], b["year"]) == (0, int(buecher.today()[:4]))
    assert b["finished"][:10] == buecher.today()
    assert buecher.add(USER, {"googleId": "../x", "status": "merk"}) is None


def test_lesedauer_bearbeiten():
    buecher.add(USER, {"googleId": "d1", "title": "Eva", "status": "lese"})
    b = buecher.update(USER, "d1", {"started": "2025-12-30T20:00", "finished": "kaputt"})
    assert (b["started"], b["finished"]) == ("2025-12-30T20:00", None)
    b = buecher.update(USER, "d1", {"status": "gelesen", "rating": 2, "finished": "2026-01-02T09:15"})
    assert (b["finished"], b["year"]) == ("2026-01-02T09:15", 2026)
    b = buecher.update(USER, "d1", {"status": "merk"})
    assert (b["finished"], b["started"]) == (None, "2025-12-30T20:00")  # Pause: Start bleibt


def test_import_einmalig_mit_covern(monkeypatch):
    books = buecher.list_books(USER, seed_owner=True)
    assert len(books) == 60  # 26 aus dem Sheet + 34 nachgetragen
    assert sum(b["rating"] == 0 for b in books if b["id"].startswith("nachtrag-")) == 3
    lese = [b for b in books if b["status"] == "lese"]
    assert [b["title"] for b in lese] == ["Morgen, morgen und wieder morgen"]
    for _ in range(4):  # je Aufruf höchstens 12 Cover-Suchen
        books = buecher.list_books(USER, seed_owner=True)
    assert [b["title"] for b in books if b["cover"]] == ["Dark Matter"]  # Testdaten kennen nur Dark Matter
    buecher.update(USER, "sheet-0", {"status": "gelesen", "rating": 3})
    assert len(buecher.list_books(USER, seed_owner=True)) == 60  # kein zweiter Import
    assert buecher.list_books("andere", seed_owner=False) == []


def test_routen(profile):
    status, body = call("GET /books/search", query={"q": "c"})
    assert status == 200
    assert body == []
    status, body = call("POST /user/{userId}/books", {"googleId": "x1", "status": "lese", "title": "Dark Matter"})
    assert status == 201
    status, body = call("PUT /user/{userId}/books/{bookId}", {"status": "gelesen", "rating": 5}, path={"bookId": "x1"})
    assert status == 400
    status, _ = call("DELETE /user/{userId}/books/{bookId}", path={"bookId": "x1"})
    assert status == 204


def test_suche_meldet_google_fehler(profile, monkeypatch):
    import io
    import urllib.error

    def kaputt(**params):
        raise urllib.error.HTTPError("u", 403, "Forbidden", {}, io.BytesIO(b"API key not valid"))

    monkeypatch.setattr(buecher, "google", kaputt)
    status, body = call("GET /books/search", query={"q": "Thrones"})
    assert status == 502
    assert "403" in body["message"]
    buecher.seed(USER)
    buecher.fill_covers(USER, [i for i in buecher.query_all(f"USER#{USER}") if i["SK"].startswith("BOOK#")])
    assert not any(i.get("cover_lookup") for i in buecher.query_all(f"USER#{USER}"))  # nach Fehler erneut versuchen


def test_cover_aus_anderer_ausgabe(monkeypatch):
    def google(q, **params):
        if q.startswith("intitle"):
            return [vol("a", "Eva", "Verena Kessler", cover=False), vol("w", "8 Wochen", "Eva Lohmann")]
        return [vol("x", "Evangelium", "Jemand"), vol("b", "Eva: Roman", "Verena Kessler")]

    monkeypatch.setattr(buecher, "google", google)
    assert buecher.lookup("Eva", "Verena Kessler")["googleId"] == "b"
    assert buecher.lookup("Kuckuckskind", "Eva Lohmann") is None  # lieber Platzhalter als falsches Cover
    panem = buecher.volume(vol("p", "Die Tribute von Panem X. Das Lied von Vogel und Schlange", "Suzanne Collins"))
    assert buecher.matches(panem, "Die Tribute von Panem X \u2013 Das Lied von Vogel und Schlange", "Suzanne Collins")


def test_falsche_importcover_neu_pruefen_und_selbst_waehlen(monkeypatch):
    buecher.seed(USER)
    buecher.table.update_item(
        Key=buecher.key(USER, "sheet-0"),
        UpdateExpression="SET cover = :c",
        ExpressionAttributeValues={":c": "https://alt"},
    )
    monkeypatch.setattr(buecher, "lookup", lambda t, a: None)
    books = {b["id"]: b for b in buecher.list_books(USER)}
    assert books["sheet-0"]["cover"] is None
    b = buecher.update(USER, "sheet-0", {"cover": "https://neu"})
    assert b["cover"] == "https://neu"
    assert {b["id"]: b for b in buecher.list_books(USER)}["sheet-0"]["cover"] == "https://neu"


def test_open_library_als_ersatz(monkeypatch):
    docs = {
        "docs": [
            {"title": "Kaskaden", "author_name": ["Louise Böhm"], "cover_i": 1},
            {"title": "Kuckuckskind", "author_name": ["Eva Lohmann"], "cover_i": 42},
        ]
    }
    monkeypatch.setattr(buecher.urllib.request, "urlopen", lambda req, timeout: io.BytesIO(json.dumps(docs).encode()))
    assert OPENLIBRARY("Kuckuckskind", "Eva Lohmann") == "https://covers.openlibrary.org/b/id/42-M.jpg"
    assert OPENLIBRARY("Gym", "Verena Kessler") is None
    monkeypatch.setattr(buecher, "openlibrary", lambda t, a: "https://covers.openlibrary.org/b/id/42-M.jpg")
    assert buecher.lookup("Kuckuckskind", "Eva Lohmann")["cover"].endswith("42-M.jpg")
