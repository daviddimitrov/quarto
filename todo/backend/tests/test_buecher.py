import io
import json

import pytest

import buecher
from conftest import USER, call

OPENLIBRARY = buecher.openlibrary  # echte Funktion, die Fixture ersetzt sie sonst
FIRST_YEAR = buecher.first_year
DNB_SACHBUCH = buecher.dnb_sachbuch
PAGE_COUNT = buecher.page_count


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
    monkeypatch.setattr(buecher, "first_year", lambda title, author: None)
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda title, author: None)
    monkeypatch.setattr(buecher, "page_count", lambda title, author: None)
    return calls


def test_suche_liefert_https_cover():
    r = buecher.search("crouch")
    assert r[0] == {
        "googleId": "x1",
        "title": "Dark Matter",
        "author": "Blake Crouch",
        "published": "2016",
        "cover": "https://books.google.com/c?id=x1",
        "genre": None,
        "pages": None,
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


def test_nachtrag_mit_jahr_und_tagen():
    buecher.add(USER, {"googleId": "n1", "title": "Eva", "status": "merk"})
    with pytest.raises(ValueError, match="days"):
        buecher.update(USER, "n1", {"status": "gelesen", "rating": 2, "days": 0})
    b = buecher.update(USER, "n1", {"status": "gelesen", "rating": 2, "year": 2023, "days": 5})
    assert (b["year"], b["days"], b["finished"]) == (2023, 5, None)
    b = buecher.update(USER, "n1", {"days": None, "year": 3000})  # Jahr in der Zukunft gilt nicht
    assert (b["year"], b["days"]) == (2023, None)
    b = buecher.update(USER, "n1", {"days": 3})
    assert buecher.update(USER, "n1", {"again": True})["reads"][0]["days"] == 3


def test_import_einmalig_mit_covern(monkeypatch):
    books = buecher.list_books(USER, seeds=buecher.SEEDS)
    assert len(books) == 60  # 26 aus dem Sheet + 34 nachgetragen
    assert sum(b["rating"] == 0 for b in books if b["id"].startswith("nachtrag-")) == 3
    lese = [b for b in books if b["status"] == "lese"]
    assert [b["title"] for b in lese] == ["Morgen, morgen und wieder morgen"]
    for _ in range(4):  # je Aufruf höchstens 12 Cover-Suchen
        books = buecher.list_books(USER, seeds=buecher.SEEDS)
    assert [b["title"] for b in books if b["cover"]] == ["Dark Matter"]  # Testdaten kennen nur Dark Matter
    buecher.update(USER, "sheet-0", {"status": "gelesen", "rating": 3})
    assert len(buecher.list_books(USER, seeds=buecher.SEEDS)) == 60  # kein zweiter Import
    assert buecher.list_books("andere") == []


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


def test_gemeinsamer_rueckblick_zeigt_nur_andere_mit_buechern(profile, db, monkeypatch):
    monkeypatch.setenv("ROLLEN", '{"rollen": {"familie": {"bereiche": ["buecher"]}, "gast": {"bereiche": []}}}')
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith", "rolle": "familie"})
    db.put_item(Item={"PK": "USER#u3", "SK": "PROFILE", "name": "Gast", "rolle": "gast"})
    db.put_item(Item={"PK": "USER#u4", "SK": "PROFILE", "name": "Leer"})
    for uid in ("u2", "u3"):
        buecher.add(uid, {"googleId": "m1", "title": "Momo", "status": "lese"})
        buecher.update(uid, "m1", {"status": "gelesen", "rating": 3, "finished": "2025-05-01T20:00"})
    buecher.add("u2", {"googleId": "m2", "title": "Später", "status": "lese"})
    buecher.update("u2", "m2", {"status": "gelesen", "rating": 1, "finished": "2026-02-01T20:00"})
    buecher.add("u2", {"googleId": "m3", "title": "Merkbuch", "status": "merk"})
    status, body = call("GET /user/{userId}/books/together", query={"year": "2025"})
    assert status == 200
    momo = {"id": "m1", "title": "Momo", "author": "", "cover": None, "rating": 3, "sachbuch": False, "pages": None}
    assert body == [{"name": "Judith", "books": [momo]}]
    assert call("GET /user/{userId}/books/together", query={"year": "x"})[0] == 400


def test_cover_nur_von_bekannten_hosts(profile, monkeypatch):
    class Resp(io.BytesIO):
        headers = type("H", (), {"get_content_type": lambda self: "image/jpeg"})()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(buecher.urllib.request, "urlopen", lambda url, timeout: Resp(b"jpg"))
    assert buecher.cover_data("https://books.google.com/books/content?id=1") == "data:image/jpeg;base64,anBn"
    assert buecher.cover_data("https://evil.example/x.jpg") is None
    status, body = call("GET /books/cover", query={"url": "http://169.254.169.254/"})
    assert status == 400
    status, body = call("GET /books/cover", query={"url": "https://covers.openlibrary.org/b/id/1-M.jpg"})
    assert body == {"data": "data:image/jpeg;base64,anBn"}


def test_push_am_erscheinungstag(profile, no_network):
    import media
    import push

    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    buecher.add(USER, {"googleId": "s1", "title": "Sonnenaufgang", "status": "merk", "published": media.today()})
    buecher.add(USER, {"googleId": "s2", "title": "Später", "status": "merk", "published": "2099-01-01"})
    media.scheduled_handler({}, None)
    assert [m["title"] for m in no_network] == ["Heute erscheint „Sonnenaufgang“"]
    assert no_network[0]["body"] == "Steht auf deiner Merkliste."


def test_genre_deutsch_und_genaueste_stufe():
    assert buecher.genre_of(["Fiction / Science Fiction / General"]) == "Science-Fiction"
    assert buecher.genre_of(["Fiction"]) == "Roman"
    assert buecher.genre_of(["Kochen"]) == "Kochen"
    assert buecher.genre_of([]) is None


def test_genre_wird_einmal_nachgeschlagen(monkeypatch):
    def google(**params):
        info = {"title": "Dark Matter", "authors": ["Blake Crouch"], "categories": ["Fiction / Thrillers / General"]}
        return [{"id": "d", "volumeInfo": info}]

    monkeypatch.setattr(buecher, "google", google)
    buecher.add(USER, {"googleId": "d1", "title": "Dark Matter", "author": "Blake Crouch", "status": "lese"})
    buecher.update(USER, "d1", {"status": "gelesen", "rating": 2})
    buecher.table.update_item(Key=buecher.key(USER, "d1"), UpdateExpression="REMOVE genre_v")
    assert [b["genre"] for b in buecher.list_books(USER)] == ["Thriller"]
    monkeypatch.setattr(buecher, "google", lambda **p: pytest.fail("schon nachgeschlagen"))
    buecher.list_books(USER)


def test_erstausgabe_statt_neuauflage(monkeypatch):
    docs = {
        "docs": [
            {"title": "1984", "author_name": ["George Orwell"], "first_publish_year": 1950},
            {"title": "1984", "author_name": ["George Orwell"], "first_publish_year": 1949},
            {"title": "1984", "author_name": ["Jemand"], "first_publish_year": 1900},
        ]
    }
    monkeypatch.setattr(buecher.urllib.request, "urlopen", lambda req, timeout: io.BytesIO(json.dumps(docs).encode()))
    assert FIRST_YEAR("1984", "George Orwell") == 1949
    assert FIRST_YEAR("Gym", "Verena Kessler") is None

    monkeypatch.setattr(buecher, "first_year", lambda t, a: 1949)
    buecher.add(USER, {"googleId": "o", "title": "1984", "author": "George Orwell", "status": "lese"})
    buecher.update(USER, "o", {"status": "gelesen", "rating": 3})
    assert [b["firstYear"] for b in buecher.list_books(USER)] == [1949]
    monkeypatch.setattr(buecher, "first_year", lambda t, a: pytest.fail("schon nachgeschlagen"))
    buecher.list_books(USER)


def test_erstausgabe_fehler_spaeter_erneut(monkeypatch):
    def kaputt(t, a):
        raise OSError("weg")

    monkeypatch.setattr(buecher, "first_year", kaputt)
    buecher.add(USER, {"googleId": "o", "title": "1984", "status": "lese"})
    buecher.update(USER, "o", {"status": "gelesen", "rating": 3})
    assert [b["firstYear"] for b in buecher.list_books(USER)] == [None]
    monkeypatch.setattr(buecher, "first_year", lambda t, a: 1949)
    assert [b["firstYear"] for b in buecher.list_books(USER)] == [1949]


def test_krone_nur_ein_buch_je_jahr():
    for i in ("a", "b"):
        buecher.add(USER, {"googleId": i, "title": i, "status": "lese"})
        buecher.update(USER, i, {"status": "gelesen", "rating": 3, "finished": "2026-05-01T20:00"})
    buecher.update(USER, "a", {"crown": True})
    buecher.update(USER, "b", {"crown": True})
    assert {b["id"]: b["crown"] for b in buecher.list_books(USER)} == {"a": False, "b": True}
    buecher.add(USER, {"googleId": "m", "title": "m", "status": "merk"})
    with pytest.raises(ValueError, match="Krone"):
        buecher.update(USER, "m", {"crown": True})
    assert buecher.update(USER, "b", {"crown": False})["crown"] is False


def marc(title, *groups):
    fields = "".join(
        f'<datafield tag="082"><subfield code="a">{g}</subfield><subfield code="2">23sdnb</subfield></datafield>'
        for g in groups
    )
    return f'<record xmlns="x"><datafield tag="245"><subfield code="a">{title}</subfield></datafield>{fields}</record>'


def test_dnb_erkennt_sachbuch(monkeypatch):
    answers = {}

    def urlopen(url, timeout):
        assert url.startswith("https://services.dnb.de/sru/dnb?")
        return io.BytesIO(answers["xml"].encode())

    monkeypatch.setattr(buecher.urllib.request, "urlopen", urlopen)
    answers["xml"] = marc("&#152;Das&#156; Geburtsbuch", "610") + marc("Ganz anders", "B")
    assert DNB_SACHBUCH("Das Geburtsbuch", "Nora Imlau") is True  # fremder Titel zählt nicht
    answers["xml"] = marc("Trauriger Tiger", "360") + marc("Trauriger Tiger", "830", "B")
    assert DNB_SACHBUCH("Trauriger Tiger", "Neige Sinno") is False  # eine Ausgabe Belletristik reicht
    answers["xml"] = marc("Mythen, Macht und Muttermund", "900")
    assert DNB_SACHBUCH("Mythen, Macht & Muttermund", "Helena Barop") is True
    answers["xml"] = marc("Persepolis", "741.5")
    assert DNB_SACHBUCH("Persepolis", "Marjane Satrapi") is None  # Comic: unbekannt, dann Google
    answers["xml"] = ""
    assert DNB_SACHBUCH("8 Wochen", "") is None


def test_sachbuch_erkennen_und_umschalten(monkeypatch):
    for book_id, title in (("a", "Homo Deus"), ("b", "Eva"), ("c", "Persepolis")):
        buecher.add(USER, {"googleId": book_id, "title": title, "status": "lese"})
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda t, a: {"Homo Deus": True, "Eva": False}.get(t))
    books = {b["id"]: b["sachbuch"] for b in buecher.list_books(USER)}
    assert books == {"a": True, "b": False, "c": False}
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda t, a: pytest.fail("schon erkannt"))
    buecher.list_books(USER)
    assert buecher.update(USER, "b", {"sachbuch": True})["sachbuch"] is True


def test_dnb_fehler_spaeter_erneut(monkeypatch):
    buecher.add(USER, {"googleId": "a", "title": "Eva", "status": "lese"})

    def kaputt(t, a):
        raise TimeoutError

    monkeypatch.setattr(buecher, "dnb_sachbuch", kaputt)
    buecher.list_books(USER)
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda t, a: True)
    assert buecher.list_books(USER)[0]["sachbuch"] is True


def test_judiths_import():
    books = buecher.list_books(USER, seeds=buecher.JUDITH_SEEDS)
    assert len(books) == 44
    assert sum(b["sachbuch"] for b in books) == 11
    assert all(b["status"] == "gelesen" and b["rating"] in (1, 2, 3) for b in books)
    eva = next(b for b in books if b["title"] == "8 Wochen")
    assert (eva["started"], eva["finished"], eva["year"]) == ("2025-12-01T00:00", "2025-12-31T23:59", 2025)
    assert len(buecher.list_books(USER, seeds=buecher.JUDITH_SEEDS)) == 44  # kein zweiter Import


def test_aeltere_erkennung_laeuft_neu_selbst_gewaehlt_bleibt(monkeypatch):
    buecher.add(USER, {"googleId": "a", "title": "Sapiens", "status": "lese"})
    buecher.add(USER, {"googleId": "b", "title": "Eva", "status": "lese"})
    for book_id in ("a", "b"):
        buecher.table.update_item(
            Key=buecher.key(USER, book_id), UpdateExpression="SET kind_v = :v", ExpressionAttributeValues={":v": 1}
        )
    buecher.update(USER, "b", {"sachbuch": False})
    monkeypatch.setattr(buecher, "dnb_sachbuch", lambda t, a: True)
    assert {b["id"]: b["sachbuch"] for b in buecher.list_books(USER)} == {"a": True, "b": False}


def test_ddc_wenn_keine_sachgruppe(monkeypatch):
    xml = {"v": ""}
    monkeypatch.setattr(buecher.urllib.request, "urlopen", lambda url, timeout: io.BytesIO(xml["v"].encode()))
    ddc = (
        '<record xmlns="x"><datafield tag="245"><subfield code="a">{}</subfield></datafield>'
        '<datafield tag="082"><subfield code="a">{}</subfield></datafield></record>'
    )
    xml["v"] = ddc.format("Sapiens", "306.09")
    assert DNB_SACHBUCH("Sapiens", "Harari") is True
    xml["v"] = ddc.format("Sapiens", "833.92") + marc("Sapiens", "306")
    assert DNB_SACHBUCH("Sapiens", "Harari") is True  # Sachgruppe geht vor DDC


def test_hintergrund_importiert_judith(db):
    db.put_item(Item={"PK": "USER#j", "SK": "PROFILE", "name": "Judith"})
    db.put_item(Item={"PK": f"USER#{USER}", "SK": "PROFILE", "name": "David"})
    profiles = [{"PK": "USER#j", "name": "Judith"}, {"PK": f"USER#{USER}", "name": "David"}]
    buecher.background(profiles)
    assert len(buecher.list_books("j")) == 44
    assert buecher.list_books(USER) == []


def test_feed_der_anderen(profile, db, monkeypatch):
    monkeypatch.setenv("ROLLEN", '{"rollen": {"familie": {"bereiche": ["buecher"]}}}')
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith", "rolle": "familie"})
    buecher.seed("u2", "BOOK_SEED#judith1", buecher.JUDITH_SEEDS)  # Importe ohne Bewertungszeitpunkt
    buecher.add("u2", {"googleId": "e", "title": "Eva", "status": "lese"})
    buecher.add("u2", {"googleId": "p", "title": "Pause", "status": "lese"})
    buecher.update("u2", "p", {"status": "merk"})
    buecher.add("u2", {"googleId": "m", "title": "Momo", "status": "lese"})
    buecher.update("u2", "m", {"status": "gelesen", "rating": 0})
    buecher.add(USER, {"googleId": "x", "title": "Meins", "status": "lese"})
    status, body = call("GET /user/{userId}/books/feed")
    assert status == 200
    [j] = body
    assert (j["id"], j["name"], [b["title"] for b in j["reading"]]) == ("u2", "Judith", ["Eva"])
    assert (j["last"]["title"], j["last"]["rating"]) == ("Momo", 0)
    assert j["at"] == j["last"]["at"]
    assert j["seen"] == ""
    assert call("POST /user/{userId}/books/feed", {"id": "u2", "at": j["at"]})[0] == 204
    assert call("POST /user/{userId}/books/feed", {"id": "u2"})[0] == 400
    assert buecher.feed(USER)[0]["seen"] == j["at"]
    monkeypatch.setattr(buecher, "now", lambda: "2099-01-01T00:00")
    buecher.update("u2", "m", {"rating": 2})  # Bewertung geändert: wieder neu
    assert buecher.feed(USER)[0]["at"] > j["at"]
    buecher.update("u2", "e", {"status": "merk"})  # Pausieren macht nichts neu
    assert buecher.feed(USER)[0]["reading"] == []


def test_noch_mal_lesen():
    buecher.add(USER, {"googleId": "a", "title": "Der Astronaut", "status": "lese"})
    buecher.update(USER, "a", {"status": "gelesen", "rating": 2, "finished": "2023-05-01T20:00"})
    buecher.update(USER, "a", {"crown": True})
    # Erneut über die Suche: überschreibt nichts, startet eine neue Lesung
    b = buecher.add(USER, {"googleId": "a", "title": "Der Astronaut", "status": "lese"})
    # Eine Bewertung je Buch: bleibt beim Neu-Lesen stehen, der Abschluss korrigiert sie
    assert (b["status"], b["rating"], b["year"], b["crown"]) == ("lese", 2, None, False)
    assert [(r["year"], r["crown"]) for r in b["reads"]] == [(2023, True)]
    assert buecher.add(USER, {"googleId": "a", "title": "x", "status": "merk"})["status"] == "lese"
    assert buecher.update(USER, "a", {"status": "merk"})["rating"] == 2  # Pause behält sie
    b = buecher.update(USER, "a", {"status": "gelesen", "rating": 0, "finished": "2026-12-01T20:00"})
    assert (b["rating"], b["year"], "rating" in b["reads"][0]) == (0, 2026, False)
    b = buecher.update(USER, "a", {"again": True})
    assert [r["year"] for r in b["reads"]] == [2023, 2026]
    with pytest.raises(ValueError, match="noch mal"):
        buecher.update(USER, "a", {"again": True})


def test_krone_fuer_fruehere_lesung():
    for i in ("a", "b"):
        buecher.add(USER, {"googleId": i, "title": i, "status": "lese"})
        buecher.update(USER, i, {"status": "gelesen", "rating": 3, "finished": "2025-05-01T20:00"})
    buecher.update(USER, "b", {"crown": True})
    buecher.update(USER, "a", {"again": True})
    buecher.update(USER, "a", {"status": "gelesen", "rating": 3, "finished": "2026-05-01T20:00"})
    buecher.update(USER, "a", {"crown": True, "year": 2025})
    books = {b["id"]: b for b in buecher.list_books(USER)}
    assert (books["a"]["reads"][0]["crown"], books["a"]["crown"], books["b"]["crown"]) == (True, False, False)
    with pytest.raises(ValueError, match="Krone"):
        buecher.update(USER, "a", {"crown": True, "year": 2020})


def test_feed_und_rueckblick_kennen_neu_lesen(profile, db, monkeypatch):
    monkeypatch.setenv("ROLLEN", '{"rollen": {"familie": {"bereiche": ["buecher"]}}}')
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith", "rolle": "familie"})
    buecher.add("u2", {"googleId": "e", "title": "Eva", "status": "lese"})
    buecher.update("u2", "e", {"status": "gelesen", "rating": 1, "finished": "2026-02-01T20:00"})
    buecher.update("u2", "e", {"again": True})
    assert buecher.feed(USER)[0]["reading"][0]["again"] is True
    buecher.update("u2", "e", {"status": "gelesen", "rating": 3, "finished": "2026-11-01T20:00"})
    assert buecher.feed(USER)[0]["last"]["again"] is True
    [j] = buecher.together(USER, 2026)
    assert [b["rating"] for b in j["books"]] == [3, 3]  # beide Lesungen, eine Bewertung
    assert buecher.feed(USER)[0]["rated"] == [{"id": "e", "title": "Eva", "author": "", "rating": 3, "sachbuch": False}]


def page_marc(title, umfang):
    head = f'<datafield tag="245"><subfield code="a">{title}</subfield></datafield>'
    return f'<record xmlns="x">{head}<datafield tag="300"><subfield code="a">{umfang}</subfield></datafield></record>'


def test_seitenzahl_dnb_dann_google_dann_open_library(monkeypatch):
    xml = {"v": ""}
    monkeypatch.setattr(buecher.urllib.request, "urlopen", lambda url, timeout: io.BytesIO(xml["v"].encode()))
    xml["v"] = "".join(
        page_marc(t, u)
        for t, u in (
            ("Yellowface", "382 Seiten"),
            ("Yellowface", "Online-Ressource, 383 Seiten"),
            ("Yellowface", "circa 240 Seiten"),
            ("Yellowface", "1 CD"),
            ("Yellowface", "XII, 390 S."),
            ("Yellowface", "100 Seiten"),
            ("Ganz anders", "999 Seiten"),
        )
    )
    assert PAGE_COUNT("Yellowface", "Rebecca F. Kuang") == 382  # Mitte aus 100, 382, 390
    xml["v"] = page_marc("Eltern werden", "207 S.") + page_marc("Eltern werden", "50 S.")
    assert PAGE_COUNT("Eltern werden", "") == 207  # bei zwei Ausgaben die größere
    xml["v"] = ""
    monkeypatch.setattr(
        buecher,
        "google",
        lambda **p: [
            {"id": "g", "volumeInfo": {"title": "Kuckuckskind", "authors": ["Eva Lohmann"], "pageCount": 240}}
        ],
    )
    assert PAGE_COUNT("Kuckuckskind", "Eva Lohmann") == 240
    monkeypatch.setattr(buecher, "google", lambda **p: [])
    monkeypatch.setattr(buecher, "openlibrary_docs", lambda t, a, f: [{"number_of_pages_median": 300}])
    assert PAGE_COUNT("Kuckuckskind", "Eva Lohmann") == 300
    monkeypatch.setattr(buecher, "openlibrary_docs", lambda t, a, f: [])
    assert PAGE_COUNT("Kuckuckskind", "Eva Lohmann") is None


def test_seiten_nachschlagen_und_aendern(monkeypatch):
    buecher.add(USER, {"googleId": "a", "title": "Eva", "status": "lese"})
    buecher.update(USER, "a", {"status": "gelesen", "rating": 2})
    monkeypatch.setattr(buecher, "page_count", lambda t, a: 199)
    assert buecher.list_books(USER)[0]["pages"] == 199
    monkeypatch.setattr(buecher, "page_count", lambda t, a: pytest.fail("schon nachgeschlagen"))
    assert buecher.update(USER, "a", {"pages": 221})["pages"] == 221
    assert buecher.list_books(USER)[0]["pages"] == 221
    buecher.PAGES_V += 1  # neue Suche lässt selbst eingetragene in Ruhe
    try:
        assert buecher.list_books(USER)[0]["pages"] == 221
    finally:
        buecher.PAGES_V -= 1
    for bad in (0, "12", True, 10000):
        with pytest.raises(ValueError, match="pages"):
            buecher.update(USER, "a", {"pages": bad})


def test_hoehenvergleich_einmal_je_hoehe(monkeypatch, profile):
    asked = []
    monkeypatch.setattr(buecher, "assistent", lambda p: asked.append(p) or {"vergleich": "ein Bowlingkegel"})
    assert buecher.height_comparison(26) == "ein Bowlingkegel"
    assert buecher.height_comparison(26) == "ein Bowlingkegel"
    assert asked == [{"aktion": "hoehe", "cm": 26}]

    def kaputt(p):
        raise TimeoutError

    monkeypatch.setattr(buecher, "assistent", kaputt)
    assert buecher.height_comparison(27) is None
    status, body = call("GET /books/height", query={"cm": "26"})
    assert (status, body) == (200, {"vergleich": "ein Bowlingkegel"})
    assert call("GET /books/height", query={"cm": "x"})[0] == 400
