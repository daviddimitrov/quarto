import pytest

import buecher
from conftest import USER, call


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
    assert b["started"] == buecher.today()
    with pytest.raises(ValueError, match="rating"):
        buecher.update(USER, "x1", {"status": "gelesen"})
    b = buecher.update(USER, "x1", {"status": "gelesen", "rating": 0})
    assert (b["rating"], b["year"]) == (0, int(buecher.today()[:4]))
    assert buecher.add(USER, {"googleId": "../x", "status": "merk"}) is None


def test_import_einmalig_mit_covern(monkeypatch):
    books = buecher.list_books(USER, seed_owner=True)
    assert len(books) == 26
    lese = [b for b in books if b["status"] == "lese"]
    assert [b["title"] for b in lese] == ["Morgen, morgen und wieder morgen"]
    assert sum(1 for b in books if b["cover"]) == 12  # höchstens 12 Nachschläge pro Aufruf
    buecher.update(USER, "sheet-0", {"status": "gelesen", "rating": 3})
    assert len(buecher.list_books(USER, seed_owner=True)) == 26  # kein zweiter Import
    assert buecher.list_books("andere", seed_owner=False) == []


def test_vorschlaege_ohne_eigene_und_duplikate():
    buecher.add(USER, {"googleId": "d1", "title": "Dark Matter", "author": "Blake Crouch", "status": "lese"})
    s = buecher.suggestions(USER)
    assert [x["googleId"] for x in s] == ["r1"]
    assert s[0]["reason"] == "Mehr von Blake Crouch"
    buecher.dismiss(USER, "r1")
    assert buecher.suggestions(USER) == []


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
            return [vol("a", "Eva", "Verena Kessler", cover=False)]
        return [vol("x", "Evangelium", "Verena Kessler"), vol("b", "Eva: Roman", "Verena Kessler")]

    monkeypatch.setattr(buecher, "google", google)
    assert buecher.lookup("Eva", "Verena Kessler")["googleId"] == "b"
