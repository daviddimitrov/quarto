"""Kino & TV: Filme und Serienstaffeln mit Release-Datum und Streamingdienst in Deutschland.

Die Daten kommen von TMDB (themoviedb.org), die Streaming-Infos dort stammen von JustWatch.
Den API-Lesezugriffs-Token setzt der Deploy-Workflow aus dem GitHub-Secret TMDB_TOKEN als
Umgebungsvariable. Fehlt sie, wird der SecureString /quarto/tmdb aus SSM gelesen.
"""

import functools
import itertools
import json
import os
import urllib.parse
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

import boto3
from boto3.dynamodb.conditions import Attr

import buecher
import push
import rechte
from collect_today import AWS_CONFIG, query_all, table

TMDB_PARAM = os.environ.get("TMDB_PARAM", "/quarto/tmdb")
API = "https://api.themoviedb.org/3"
IMAGES = "https://image.tmdb.org/t/p/w185"


@functools.cache
def token():
    """TMDB-Token aus der Umgebung, sonst aus SSM. Pro Lambda-Instanz gecacht."""
    if os.environ.get("TMDB_TOKEN"):
        return os.environ["TMDB_TOKEN"].strip()
    ssm = boto3.client("ssm", config=AWS_CONFIG)
    return ssm.get_parameter(Name=TMDB_PARAM, WithDecryption=True)["Parameter"]["Value"].strip()


def tmdb(path, **params):
    query = urllib.parse.urlencode({"language": "de-DE", **params})
    request = urllib.request.Request(  # noqa: S310 - feste https-URL
        f"{API}{path}?{query}",
        headers={
            "Authorization": f"Bearer {token()}",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(request, timeout=8) as response:  # noqa: S310 - feste https-URL
        return json.loads(response.read())


def today():
    return datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()


def poster(path):
    return f"{IMAGES}{path}" if path else None


def providers_de(data):
    """Streamingdienste in Deutschland: Abo, kostenlos (Mediatheken) und mit Werbung, ohne Kauf und Leihe."""
    de = (data.get("watch/providers") or {}).get("results", {}).get("DE") or {}
    names = []
    for kind in ("flatrate", "free", "ads"):
        for p in de.get(kind) or []:
            # "Apple TV Amazon Channel" und Co. sind derselbe Dienst über Amazon, nur Rauschen
            name = (p.get("provider_name") or "").removesuffix(" with Ads").strip()
            name = PROVIDER_ALIASES.get(name, name)
            if name and "Channel" not in name and name not in names:
                names.append(name)
    # Eigene Abos zuerst, WOW/Sky zuletzt: laufende HBO-Serien gibt es seit Januar 2026 oft bei beiden
    return sorted(names, key=provider_rank)


PROVIDER_ALIASES = {
    "Max": "HBO Max",
    "Netflix Standard": "Netflix",
    "Amazon Prime Video": "Prime Video",
    "Disney Plus": "Disney+",
    "Paramount Plus": "Paramount+",
}
PREFERRED = [
    "HBO Max",
    "Netflix",
    "Prime Video",
    "Disney+",
    "Apple TV+",
    "Apple TV",
    "Paramount+",
    "ZDF",
    "ARD Mediathek",
    "Arte",
]


def provider_rank(name):
    if name in PREFERRED:
        return PREFERRED.index(name)
    if name in ("WOW", "Sky Go", "Sky"):
        return 100
    return 50


# ---------- Suche ----------


def search(query):
    data = tmdb("/search/multi", query=query, include_adult="false", region="DE")
    results = []
    for r in data.get("results", []):
        if r.get("media_type") not in ("movie", "tv"):
            continue
        date = r.get("release_date") if r["media_type"] == "movie" else r.get("first_air_date")
        results.append(
            {
                "tmdbId": r["id"],
                "type": r["media_type"],
                "title": r.get("title") or r.get("name"),
                "year": (date or "")[:4] or None,
                "poster": poster(r.get("poster_path")),
            }
        )
    return results[:10]


def tv_seasons(tmdb_id):
    """Staffeln mit Startdatum. Läuft die Serie noch, kommt die nächste Staffel dazu, auch wenn TMDB
    sie noch nicht kennt. So lassen sich angekündigte Staffeln vormerken, die wöchentliche Prüfung
    trägt das Datum nach, sobald es bekannt ist."""
    data = tmdb(f"/tv/{tmdb_id}")
    seasons = [
        {
            "season": s["season_number"],
            "name": s.get("name"),
            "airDate": s.get("air_date"),
            "episodes": s.get("episode_count"),
        }
        for s in data.get("seasons", [])
        if s.get("season_number", 0) > 0
    ]
    if data.get("status") not in ("Ended", "Canceled"):
        nxt = (seasons[-1]["season"] if seasons else 0) + 1
        seasons.append({"season": nxt, "name": f"Staffel {nxt}", "airDate": None, "episodes": None, "announced": True})
    return seasons


# ---------- Release-Infos ----------


def movie_info(tmdb_id):
    """Kinostart und Streamingstart in Deutschland, dazu wo der Film gerade läuft."""
    data = tmdb(f"/movie/{tmdb_id}", append_to_response="release_dates,watch/providers")
    de = next((c for c in (data.get("release_dates") or {}).get("results", []) if c.get("iso_3166_1") == "DE"), None)
    dates = (de or {}).get("release_dates") or []
    # TMDB-Typen: 2 begrenzt im Kino, 3 Kino, 4 digital, 5 DVD/Blu-ray, 6 TV
    # Regulärer Kinostart zählt, begrenzte Starts (Previews, Festivals) nur, wenn es keinen regulären gibt
    cinema = min((d["release_date"][:10] for d in dates if d.get("type") == 3), default=None) or min(
        (d["release_date"][:10] for d in dates if d.get("type") == 2), default=None
    )
    digital = min((d["release_date"][:10] for d in dates if d.get("type") == 4), default=None)
    providers = providers_de(data)
    info = {
        "title": data.get("title"),
        "poster": poster(data.get("poster_path")),
        "genres": [g["name"] for g in data.get("genres", [])],
        "providers": providers,
        "cinemaDate": cinema,
        "streamDate": digital,
    }
    now = today()
    if providers:
        info.update(releaseDate=digital or cinema or data.get("release_date"), where="stream", estimated=False)
    elif cinema and (not digital or digital > now):
        # Im Kino oder bald im Kino
        info.update(releaseDate=cinema, where="kino", estimated=False)
    elif digital:
        info.update(releaseDate=digital, where="stream", estimated=False)
    else:
        # Kein deutsches Datum: Termin offen. Das weltweite Datum wäre irreführend, der Film läuft hier ja noch nicht
        info.update(releaseDate=None, where="kino", estimated=True)
    return info


def tv_info(tmdb_id, season=None):
    """Erscheinungsdatum einer Staffel und wo die Serie in Deutschland läuft.
    Ohne Staffelangabe die nächste kommende, sonst die neueste."""
    data = tmdb(f"/tv/{tmdb_id}", append_to_response="watch/providers")
    seasons = [s for s in data.get("seasons", []) if s.get("season_number", 0) > 0]
    now = today()
    chosen = None
    if season is not None:
        # Angekündigte Staffel, die TMDB noch nicht kennt: vormerken ohne Datum
        chosen = next((s for s in seasons if s["season_number"] == int(season)), None) or {
            "season_number": int(season),
            "name": f"Staffel {int(season)}",
        }
    if chosen is None:
        upcoming = [s for s in seasons if not s.get("air_date") or s["air_date"] > now]
        chosen = upcoming[0] if upcoming else (seasons[-1] if seasons else None)
    air = (chosen or {}).get("air_date")
    nxt = data.get("next_episode_to_air") or {}
    if chosen and not air and nxt.get("season_number") == chosen["season_number"]:
        air = nxt.get("air_date")
    providers = providers_de(data)
    network = [n["name"] for n in data.get("networks", [])]
    return {
        "title": data.get("name"),
        "poster": poster((chosen or {}).get("poster_path") or data.get("poster_path")),
        "genres": [g["name"] for g in data.get("genres", [])],
        "season": (chosen or {}).get("season_number"),
        "seasonName": (chosen or {}).get("name"),
        "providers": providers or network,
        "deProviders": bool(providers),
        "releaseDate": air,
        "where": "stream",
        # Das Datum ist meist der weltweite Start, ob Deutschland am selben Tag dran ist, steht erst fest, wenn es läuft
        "estimated": bool(air and air > now) or not providers,
    }


def fetch_info(kind, tmdb_id, season=None):
    return movie_info(tmdb_id) if kind == "movie" else tv_info(tmdb_id, season)


# ---------- Speichern ----------

# Drei Listen: jede Person hat ihre eigene (USER#id), dazu die gemeinsame (PK KINO) für alle mit Kino-Recht.
# Bewertungen stehen je Person am Eintrag: ratings = {userId: {"rating": 0..3, "year": 2026}}, 0 = abgebrochen.
SHARED = "gemeinsam"


def pk(owner):
    return "KINO" if owner == SHARED else f"USER#{owner}"


def media_key(owner, kind, tmdb_id, season=None):
    suffix = f"-s{season}" if kind == "tv" and season is not None else ""
    return {"PK": pk(owner), "SK": f"MEDIA#{kind}-{tmdb_id}{suffix}"}


def store(owner, kind, tmdb_id, info, watched=False, added=None, ratings=None):
    item = {
        **media_key(owner, kind, tmdb_id, info.get("season")),
        "tmdb_id": int(tmdb_id),
        "kind": kind,
        "title": info.get("title") or "?",
        "poster": info.get("poster"),
        "genres": info.get("genres") or [],
        "season": info.get("season"),
        "season_name": info.get("seasonName"),
        "providers": info.get("providers") or [],
        "release_date": info.get("releaseDate"),
        "where": info.get("where"),
        "estimated": bool(info.get("estimated")),
        "watched": watched,
        "ratings": ratings or {},
        "added": added or today(),
        "checked": datetime.now(ZoneInfo("Europe/Berlin")).isoformat(timespec="minutes"),
    }
    table.put_item(Item={k: v for k, v in item.items() if v is not None})
    return item


def _int(v):
    return int(v) if v is not None else None


def to_dto(item, user_id=None, names=None):
    now = today()
    release = item.get("release_date")
    ratings = item.get("ratings") or {}
    mine = ratings.get(user_id) or {}
    return {
        "id": item["SK"].removeprefix("MEDIA#"),
        "tmdbId": int(item["tmdb_id"]),
        "type": item["kind"],
        "title": item["title"],
        "poster": item.get("poster"),
        "season": int(item["season"]) if item.get("season") is not None else None,
        "seasonName": item.get("season_name"),
        "providers": item.get("providers") or [],
        "releaseDate": release,
        "where": item.get("where"),
        "estimated": bool(item.get("estimated")),
        "watched": bool(item.get("watched")),
        "available": bool(release and release <= now) and not item.get("watched"),
        "added": item.get("added"),
        "shared": item["PK"] == "KINO",
        "rating": _int(mine.get("rating")),
        "year": _int(mine.get("year")),
        # Herzen der anderen bei gemeinsam Geschautem
        "others": [
            {"name": (names or {}).get(uid, "?"), "rating": int(r["rating"])}
            for uid, r in ratings.items()
            if uid != user_id and r.get("rating") is not None
        ],
    }


def profile_names():
    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    return {p["PK"].removeprefix("USER#"): p.get("name", "?") for p in profiles}


def media_items(owner):
    return [i for i in query_all(pk(owner)) if i["SK"].startswith("MEDIA#")]


def list_media(user_id):
    items = media_items(user_id) + media_items(SHARED)
    names = profile_names() if any(set(i.get("ratings") or {}) - {user_id} for i in items) else {}
    return [to_dto(i, user_id, names) for i in items]


def find(user_id, media_id):
    """Eintrag aus der eigenen oder der gemeinsamen Liste."""
    for owner in (user_id, SHARED):
        item = table.get_item(Key={"PK": pk(owner), "SK": f"MEDIA#{media_id}"}).get("Item")
        if item:
            return item
    return None


def year_now():
    return datetime.now(ZoneInfo("Europe/Berlin")).year


def toggle_watched(user_id, item):
    """Geschaut: das Schaujahr ist dieses Jahr, Herzen kommen beim Bewerten. Zurück auf die Liste: Bewertungen weg."""
    watched = not item.get("watched")
    ratings = {user_id: {"year": year_now()}} if watched else {}
    table.update_item(
        Key={"PK": item["PK"], "SK": item["SK"]},
        UpdateExpression="SET watched = :w, ratings = :r",
        ExpressionAttributeValues={":w": watched, ":r": ratings},
    )
    return {**item, "watched": watched, "ratings": ratings}


def update(user_id, item, body):
    """Herzen und Schaujahr der eigenen Bewertung setzen oder den Eintrag in die andere Liste verschieben."""
    item = dict(item)
    if "rating" in body or "year" in body:
        rating, year = body.get("rating"), body.get("year")
        if rating not in (None, 0, 1, 2, 3) or not isinstance(year, int) or not 1900 <= year <= 2100:
            raise ValueError("rating 0 bis 3 und year nötig")
        mine = {"year": year, **({"rating": rating} if rating is not None else {})}
        item["ratings"] = {**(item.get("ratings") or {}), user_id: mine}
        item["watched"] = True
    if "shared" in body:
        target = pk(SHARED if body["shared"] else user_id)
        if target != item["PK"]:
            if table.get_item(Key={"PK": target, "SK": item["SK"]}).get("Item"):
                raise ValueError("Steht dort schon")
            table.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})
            item["PK"] = target
    table.put_item(Item=item)
    return item


def exists(user_id, kind, tmdb_id, season=None):
    """Steht der Titel schon auf der eigenen oder der gemeinsamen Liste?"""
    sk = media_key(user_id, kind, tmdb_id, season)["SK"]
    return any(table.get_item(Key={"PK": pk(o), "SK": sk}).get("Item") for o in (user_id, SHARED))


MIGRATION_SK = "KINO_MIG#v1"


def migrate(owner, partner):
    """Einmalig beim Umbau (Dezember 2026): Geschautes vorher hatte kein Jahr. Laut David alles 2026,
    die Odyssee habt ihr zusammen geschaut, sie wandert in die gemeinsame Liste. „You Can See Everything“ hat
    Judith 2026 gesehen: Kopie als geschaut in ihre Liste, bei David bleibt der Film offen."""
    if table.get_item(Key={"PK": pk(owner), "SK": MIGRATION_SK}).get("Item"):
        return
    for item in media_items(owner):
        if partner and "you can see everything" in item["title"].lower():
            table.put_item(Item={**item, "PK": pk(partner), "watched": True, "ratings": {partner: {"year": 2026}}})
        if not item.get("watched") or "ratings" in item:
            continue
        if "odyssee" in item["title"].lower():
            ratings = {u: {"year": 2026} for u in (owner, partner) if u}
            update(owner, {**item, "ratings": ratings}, {"shared": True})
        else:
            table.put_item(Item={**item, "ratings": {owner: {"year": 2026}}})
    table.put_item(Item={"PK": pk(owner), "SK": MIGRATION_SK, "done": today()})


def refresh_user(owner):
    """Holt für alle ungeschauten Einträge die aktuellen Daten. Gibt zurück, was sich geändert hat."""
    changes = []
    for item in [i for i in media_items(owner) if not i.get("watched")]:
        try:
            info = fetch_info(item["kind"], item["tmdb_id"], item.get("season"))
        except Exception as e:
            print(f"TMDB {item['SK']}: {e}")
            continue
        before = (item.get("release_date"), tuple(item.get("providers") or []))
        stored = store(
            owner, item["kind"], item["tmdb_id"], {**info, "season": item.get("season")}, added=item.get("added")
        )
        after = (stored.get("release_date"), tuple(stored.get("providers") or []))
        if before != after:
            changes.append(
                {
                    "title": stored["title"],
                    "season": stored.get("season"),
                    "before": before[0],
                    "after": after[0],
                    "providers": list(after[1]),
                }
            )
    return changes


# ---------- Tägliche und wöchentliche Prüfung ----------


def label(item):
    season = item.get("season")
    return item["title"] + (f" Staffel {int(season)}" if item.get("kind") == "tv" and season is not None else "")


def where_short(item):
    providers = list(itertools.islice(item.get("providers") or [], 2))
    if providers:
        return " bei " + ", ".join(providers)
    return " im Kino" if item.get("where") == "kino" else ""


def short_date(iso):
    parts = str(iso or "").split("-")
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        return str(iso or "")
    return f"{int(parts[2])}.{int(parts[1])}."


def change_lines(changes, now):
    lines = []
    for c in changes:
        name = c["title"] + (f" Staffel {int(c['season'])}" if c.get("season") is not None else "")
        if c["after"] and c["after"] != c["before"] and c["after"] > now:
            lines.append(f"Neuer Termin: {name} ab {short_date(c['after'])}")
        elif c["providers"] and (not c["after"] or c["after"] <= now):
            lines.append(f"Jetzt verfügbar: {name} bei {', '.join(c['providers'][:2])}")
    return lines


def scheduled_handler(event, context):
    """Täglich 9 Uhr deutscher Zeit (EventBridge Scheduler).

    Jeden Tag: Mitteilung für alles Ungeschaute, das heute erscheint.
    Außerdem: Mitteilung für gemerkte Bücher, die heute erscheinen.
    Freitags zusätzlich: alle ungeschauten Einträge neu bei TMDB abfragen und über geänderte Termine
    oder neue Dienste informieren. Die gemeinsame Liste meldet sich bei allen mit Kino-Recht,
    die eigene nur bei ihrer Person.
    """
    weekly = bool((event or {}).get("weekly")) or datetime.now(ZoneInfo("Europe/Berlin")).weekday() == 4
    now = today()
    shared_lines = change_lines(refresh_user(SHARED), now) if weekly else []
    shared_items = media_items(SHARED)
    results = {}
    for profile in table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]:
        user_id = profile["PK"].removeprefix("USER#")
        erlaubt = rechte.bereiche({"cognito:groups": profile.get("rolle")})
        items = query_all(f"USER#{user_id}")
        books = buecher.release_today(items, now) if rechte.darf(erlaubt, "buecher") else []
        if books:
            message = {
                "title": f"Heute erscheint „{books[0]}“",
                "body": "Steht auf deiner Merkliste." if len(books) == 1 else "Außerdem: " + ", ".join(books[1:]),
                "url": push.APP_URL + "#/freizeit/buecher",
                "tag": "quarto-buecher",
            }
            results[f"{user_id}-buecher"] = push.send_to_user(user_id, message, items)
        if not rechte.darf(erlaubt, "kino"):
            continue
        lines = (change_lines(refresh_user(user_id), now) if weekly else []) + shared_lines
        for item in items + shared_items:
            if item["SK"].startswith("MEDIA#") and not item.get("watched") and item.get("release_date") == now:
                line = f"Heute neu: {label(item)}{where_short(item)}"
                if line not in lines:
                    lines.insert(0, line)
        if lines:
            message = {
                "title": lines[0],
                "body": "\n".join(lines[1:]),
                "url": push.APP_URL + "#/freizeit/kino",
                "tag": "quarto-kino",
            }
            results[user_id] = push.send_to_user(user_id, message, items)
        else:
            results[user_id] = "nichts"
    print(json.dumps({"weekly": weekly, **results}))
    return results
