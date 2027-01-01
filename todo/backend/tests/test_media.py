from datetime import date, timedelta

import pytest

import media
from conftest import USER, call


def iso(days=0):
    return (date.fromisoformat(media.today()) + timedelta(days=days)).isoformat()


def providers(*names):
    return {"watch/providers": {"results": {"DE": {"flatrate": [{"provider_name": n} for n in names]}}}}


def fake_tmdb(path, **params):
    if path == "/search/multi":
        return {
            "results": [
                {"id": 1, "media_type": "tv", "name": "Serie", "first_air_date": "2020-01-01"},
                {"id": 2, "media_type": "movie", "title": "Film", "release_date": "2026-12-01"},
                {"id": 3, "media_type": "person", "name": "Jemand"},
            ]
        }
    if path == "/tv/1":
        return {
            "name": "Serie",
            "status": "Returning Series",
            "genres": [{"id": 18, "name": "Drama"}],
            "seasons": [
                {"season_number": 0, "name": "Specials"},
                {"season_number": 1, "name": "Staffel 1", "air_date": "2020-01-01"},
                {"season_number": 2, "name": "Staffel 2", "air_date": iso(10)},
            ],
            "networks": [{"name": "HBO"}],
            **providers("WOW", "Max"),
        }
    if path == "/movie/2":
        return {
            "title": "Film",
            "genres": [{"id": 18, "name": "Drama"}],
            "release_dates": {
                "results": [
                    {
                        "iso_3166_1": "DE",
                        "release_dates": [
                            {"type": 2, "release_date": iso(1) + "T00:00:00Z"},
                            {"type": 3, "release_date": iso(5) + "T00:00:00Z"},
                        ],
                    }
                ]
            },
        }
    if path == "/movie/4":
        return {"title": "Ohne DE", "release_dates": {"results": []}}
    raise AssertionError(path)


@pytest.fixture(autouse=True)
def tmdb(monkeypatch):
    monkeypatch.setattr(media, "tmdb", fake_tmdb)


def test_anbieter_sortiert_und_vereinheitlicht():
    names = media.providers_de(providers("WOW", "Max", "Netflix Standard with Ads", "Foo Channel"))
    assert names == ["HBO Max", "Netflix", "WOW"]
    assert media.provider_rank("Unbekannt") == 50


def test_suche_und_staffeln():
    assert [r["type"] for r in media.search("x")] == ["tv", "movie"]
    seasons = media.tv_seasons(1)
    assert [s["season"] for s in seasons] == [1, 2, 3]
    assert seasons[-1]["announced"] is True


def test_film_kinostart_regulaer_vor_preview():
    info = media.movie_info(2)
    assert info["releaseDate"] == iso(5)
    assert info["where"] == "kino"
    assert media.movie_info(4)["releaseDate"] is None


def test_serie_naechste_staffel_und_angekuendigte():
    info = media.tv_info(1)
    assert info["season"] == 2
    assert info["providers"][0] == "HBO Max"
    assert media.tv_info(1, season=3)["releaseDate"] is None


def test_routen_anlegen_liste_geschaut_loeschen(profile):
    assert len(call("GET /media/search", query={"q": "Serie"})[1]) == 2
    assert call("GET /media/search", query={"q": "x"})[1] == []
    assert call("GET /media/tv/{tmdbId}/seasons", path={"tmdbId": "1"})[0] == 200
    assert call("POST /user/{userId}/media", {"type": "buch", "tmdbId": 1})[0] == 400
    status, item = call("POST /user/{userId}/media", {"type": "movie", "tmdbId": 2})
    assert status == 201
    assert call("GET /user/{userId}/media")[1][0]["title"] == "Film"
    status, item = call("PATCH /user/{userId}/media/{mediaId}/watched", path={"mediaId": item["id"]})
    assert item["watched"] is True
    assert call("PATCH /user/{userId}/media/{mediaId}/watched", path={"mediaId": "x"})[0] == 404
    assert call("DELETE /user/{userId}/media/{mediaId}", path={"mediaId": item["id"]})[0] == 204


def test_refresh_meldet_aenderungen(profile, db):
    media.store(USER, "tv", 1, {"title": "Serie", "season": 2, "releaseDate": iso(30), "providers": []})
    assert media.refresh_user(USER)[0]["after"] == iso(10)


def test_bewerten_jahr_und_verschieben(profile):
    status, item = call("POST /user/{userId}/media", {"type": "movie", "tmdbId": 2, "shared": True})
    assert status == 201
    assert item["shared"] is True
    assert call("POST /user/{userId}/media", {"type": "movie", "tmdbId": 2})[0] == 409
    route, path = "PUT /user/{userId}/media/{mediaId}", {"mediaId": item["id"]}
    assert call(route, {"rating": 5, "year": 2026}, path=path)[0] == 400
    assert call(route, {"rating": 2}, path=path)[0] == 400
    status, rated = call(route, {"rating": 0, "year": 2025}, path=path)
    assert (rated["watched"], rated["rating"], rated["year"]) == (True, 0, 2025)
    status, moved = call(route, {"shared": False}, path=path)
    assert moved["shared"] is False
    assert moved["rating"] == 0
    assert [i["shared"] for i in call("GET /user/{userId}/media")[1]] == [False]
    assert call(route, {"rating": 1, "year": 2026}, path={"mediaId": "x"})[0] == 404


def test_geschaut_setzt_jahr_und_zurueck_loescht_bewertung(profile):
    media.store(USER, "movie", 2, {"title": "Film"})
    path = {"mediaId": "movie-2"}
    _, item = call("PATCH /user/{userId}/media/{mediaId}/watched", path=path)
    assert item["year"] == media.year_now()
    assert item["rating"] is None
    _, item = call("PATCH /user/{userId}/media/{mediaId}/watched", path=path)
    assert (item["watched"], item["year"]) == (False, None)


def test_verschieben_auf_belegten_platz(profile):
    media.store(USER, "movie", 2, {"title": "Film"})
    media.store(media.SHARED, "movie", 2, {"title": "Film"})
    status, _ = call("PUT /user/{userId}/media/{mediaId}", {"shared": True}, path={"mediaId": "movie-2"})
    assert status == 400


def test_herzen_der_anderen(profile, db):
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith"})
    media.store(media.SHARED, "movie", 2, {"title": "Film"}, watched=True, ratings={"u2": {"rating": 3, "year": 2026}})
    item = call("GET /user/{userId}/media")[1][0]
    assert item["others"] == [{"name": "Judith", "rating": 3}]
    assert item["rating"] is None


def test_uebernahme_einmalig(profile, db, monkeypatch):
    monkeypatch.setenv("HAUSHALT_USER", "david")
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith"})
    for tid, title, watched in [(1, "Die Odyssee", True), (2, "Primetime", True), (3, "You Can See Everything", False)]:
        db.put_item(
            Item={
                "PK": f"USER#{USER}",
                "SK": f"MEDIA#movie-{tid}",
                "tmdb_id": tid,
                "kind": "movie",
                "title": title,
                "watched": watched,
            }
        )
    items = {i["title"]: i for i in call("GET /user/{userId}/media")[1]}
    assert items["Die Odyssee"]["shared"] is True
    assert items["Die Odyssee"]["year"] == 2026
    assert (items["Primetime"]["shared"], items["Primetime"]["year"]) == (False, 2026)
    assert items["You Can See Everything"]["watched"] is False
    judith = [i for i in media.list_media("u2") if not i["shared"]]
    assert [(i["title"], i["watched"], i["year"]) for i in judith] == [("You Can See Everything", True, 2026)]
    # Zweiter Aufruf ändert nichts mehr
    call("PUT /user/{userId}/media/{mediaId}", {"rating": 3, "year": 2025}, path={"mediaId": "movie-2"})
    assert {i["title"]: i["year"] for i in call("GET /user/{userId}/media")[1]}["Primetime"] == 2025


def test_texte():
    item = {"title": "Serie", "kind": "tv", "season": 2, "providers": ["HBO Max"]}
    assert media.label(item) == "Serie Staffel 2"


def test_taeglicher_lauf_meldet_heutige_starts(profile, db, no_network):
    media.store(USER, "movie", 9, {"title": "Heute", "releaseDate": media.today(), "where": "kino"})
    media.store(USER, "tv", 1, {"title": "Serie", "season": 2, "releaseDate": iso(30)})
    import push

    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    media.scheduled_handler({"weekly": True}, None)
    titles = [m["title"] for m in no_network]
    assert titles == ["2 Neuigkeiten in Kino & TV"]
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "PROFILE"},
        UpdateExpression="SET push_freizeit = :f",
        ExpressionAttributeValues={":f": False},
    )
    media.scheduled_handler({}, None)
    assert len(no_network) == 1


def test_gemeinsame_liste_meldet_sich_bei_allen_mit_kino(profile, db, no_network, monkeypatch):
    monkeypatch.setenv("ROLLEN", '{"rollen": {"familie": {"bereiche": ["kino"]}, "gast": {"bereiche": []}}}')
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith", "rolle": "familie"})
    db.put_item(Item={"PK": "USER#u3", "SK": "PROFILE", "name": "Gast", "rolle": "gast"})
    media.store(media.SHARED, "movie", 9, {"title": "Zusammen", "releaseDate": media.today(), "where": "kino"})
    import push

    for uid in (USER, "u2", "u3"):
        push.save_subscription(uid, {"endpoint": f"https://{uid}", "keys": {"p256dh": "k", "auth": "a"}})
    result = media.scheduled_handler({}, None)
    assert [m["title"] for m in no_network] == ["Heute neu: Zusammen"] * 2
    assert "u3" not in result


def test_offene_filme_fuer_date_nights(profile):
    def film(owner, nr, title, tag="2026-01-01", kind="movie", watched=False, where="kino"):
        media.store(
            owner,
            kind,
            nr,
            {"title": title, "releaseDate": tag, "where": where, "season": 1 if kind == "tv" else None},
            watched,
        )

    media.table.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "judith"})
    film(media.SHARED, 1, "Zusammen")
    film(USER, 1, "Zusammen")
    film(USER, 2, "Beide", "2099-01-01")
    film("u2", 2, "Beide", "2099-01-01")
    film(USER, 3, "Schon gesehen", watched=True)
    film("u2", 3, "Schon gesehen")
    film("u2", 4, "Serie", kind="tv")
    film("u2", 5, "Ohne Termin", None)
    film(media.SHARED, 6, "Geschaut", watched=True)
    film("u2", 7, "Nur Judith", "2026-05-01")
    film(media.SHARED, 8, "Auf Netflix", where="stream")
    name = media.profile_names()[USER].capitalize()
    assert [(f["title"], f["wer"]) for f in media.offene_filme()] == [
        ("Schon gesehen", ["Judith"]),
        ("Zusammen", []),
        ("Nur Judith", ["Judith"]),
        ("Beide", sorted([name, "Judith"])),
    ]
