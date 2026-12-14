"""Bücher: Lese ich gerade, Merkliste, Gelesen mit 1 bis 3 Herzen (0 = abgebrochen), Vorschläge.

Titel, Autor, Cover und Erscheinungsdatum kommen von Google Books. Ohne API-Schlüssel lehnt Google
Anfragen aus der Cloud meist ab, deshalb setzt der Deploy GOOGLE_BOOKS_KEY aus dem gleichnamigen GitHub-Secret.
"""

import json
import os
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo

from collect_today import query_all, table

API = "https://www.googleapis.com/books/v1/volumes"
STATUS = ("merk", "lese", "gelesen")
SEED_SK = "BOOK_SEED#v1"
SUGGEST_SK = "BOOK_SUGGEST#v1"
SUGGESTIONS = 10


def today():
    return datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()


def google(**params):
    key = os.environ.get("GOOGLE_BOOKS_KEY", "").strip()
    query = urllib.parse.urlencode({"printType": "books", **params, **({"key": key} if key else {})})
    with urllib.request.urlopen(f"{API}?{query}", timeout=6) as response:  # noqa: S310 - feste https-URL
        return json.loads(response.read()).get("items") or []


def norm(title):
    """Gleiche Bücher in verschiedenen Ausgaben erkennen: nur Buchstaben und Ziffern, ohne Untertitel."""
    return re.sub(r"\W+", "", re.split(r"[:(\u2013]", title or "")[0].lower())


def volume(v):
    info = v.get("volumeInfo") or {}
    links = info.get("imageLinks") or {}
    cover = links.get("thumbnail") or links.get("smallThumbnail")
    return {
        "googleId": v.get("id"),
        "title": info.get("title") or "?",
        "author": ", ".join(info.get("authors") or []),
        "published": info.get("publishedDate"),
        "cover": cover.replace("http://", "https://").replace("&edge=curl", "") if cover else None,
    }


def search(q):
    return [volume(v) for v in google(q=q, maxResults=10)]


def lookup(title, author):
    """Bestes Google-Ergebnis zu Titel und Autor, bevorzugt mit Cover und gleichem Titel.

    Viele deutsche Ausgaben haben bei Google kein Bild, oft aber eine andere Ausgabe desselben Buchs.
    Deshalb erst genau (Titel in Anführungszeichen), dann locker suchen, je 20 Treffer.
    """
    want = norm(title)
    hits = []
    for q in (f'intitle:"{title}" inauthor:"{author}"', f"{title} {author}"):
        hits += [volume(v) for v in google(q=q, maxResults=20)]
        covered = [h for h in hits if h["cover"]]
        same = [h for h in covered if norm(h["title"]) == want]
        if same:
            return same[0]
    return next((h for h in covered if want in norm(h["title"])), hits[0] if hits else None)


# ---------- Speichern ----------


def key(user_id, book_id):
    return {"PK": f"USER#{user_id}", "SK": f"BOOK#{book_id}"}


def to_dto(item):
    return {
        "id": item["SK"].removeprefix("BOOK#"),
        "title": item["title"],
        "author": item.get("author") or "",
        "cover": item.get("cover"),
        "published": item.get("published"),
        "status": item["status"],
        "rating": int(item["rating"]) if item.get("rating") is not None else None,
        "year": int(item["year"]) if item.get("year") is not None else None,
        "started": item.get("started"),
        "added": item.get("added"),
    }


def add(user_id, body):
    book_id = str(body.get("googleId") or "")
    if not re.fullmatch(r"[\w-]{1,40}", book_id) or body.get("status") not in ("merk", "lese"):
        return None
    cover = body.get("cover")
    item = {
        **key(user_id, book_id),
        "title": str(body.get("title") or "?")[:200],
        "author": str(body.get("author") or "")[:200],
        "published": str(body.get("published") or "")[:10] or None,
        "cover": cover if isinstance(cover, str) and cover.startswith("https://") else None,
        "status": body["status"],
        "started": today() if body["status"] == "lese" else None,
        "added": today(),
    }
    table.put_item(Item={k: v for k, v in item.items() if v is not None})
    return to_dto(item)


def update(user_id, book_id, body):
    """Status wechseln (Merkliste, Lese ich gerade, Gelesen) und bewerten."""
    item = table.get_item(Key=key(user_id, book_id)).get("Item")
    if item is None:
        return None
    status = body.get("status", item["status"])
    rating = body.get("rating", item.get("rating"))
    if status not in STATUS or (status == "gelesen" and rating not in (0, 1, 2, 3)):
        raise ValueError("status merk, lese oder gelesen, gelesen braucht rating 0 bis 3")
    item["status"] = status
    if status == "gelesen":
        item["rating"] = rating
        item["year"] = item.get("year") or int(today()[:4])
    else:
        item.pop("rating", None)
        item.pop("year", None)
    if status == "lese" and not item.get("started"):
        item["started"] = today()
    table.put_item(Item=item)
    return to_dto(item)


def fill_covers(user_id, items):
    """Fehlende Cover (etwa nach dem Import) bei Google nachschlagen, je Buch höchstens einmal am Tag."""
    now = today()
    todo = [i for i in items if not i.get("cover") and i.get("cover_lookup") != now][:12]

    def one(i):
        try:
            hit = lookup(i["title"], i.get("author") or "")
        except Exception as e:
            # Bei Fehlern (etwa fehlender Schlüssel) beim nächsten Aufruf erneut versuchen
            print(f"Google Books {i['SK']}: {e}")
            return
        i["cover_lookup"] = now
        if hit:
            i["cover"] = hit["cover"]
            i["published"] = i.get("published") or hit["published"]
        table.put_item(Item={k: v for k, v in i.items() if v is not None})

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(one, todo))


def seed(user_id):
    """Einmaliger Import der Bücher aus Davids Google Sheet (buecher_seed.json)."""
    with open(os.path.join(os.path.dirname(__file__), "buecher_seed.json"), encoding="utf-8") as f:
        rows = json.load(f)
    for n, (title, author, year, rating, *started) in enumerate(rows):
        item = {
            **key(user_id, f"sheet-{n}"),
            "title": title,
            "author": author,
            "status": "gelesen" if rating is not None else "lese",
            "rating": rating,
            "year": year,
            "started": started[0] if started else None,
            "added": today(),
        }
        table.put_item(Item={k: v for k, v in item.items() if v is not None})
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": SEED_SK, "done": today()})


def list_books(user_id, seed_owner=False):
    items = query_all(f"USER#{user_id}")
    if seed_owner and not any(i["SK"] == SEED_SK for i in items):
        seed(user_id)
        items = query_all(f"USER#{user_id}")
    books = [i for i in items if i["SK"].startswith("BOOK#")]
    fill_covers(user_id, books)
    return [to_dto(i) for i in books]


# ---------- Vorschläge ----------


def compute_suggestions(user_id):
    """Neuere deutsche Bücher von Autorinnen und Autoren, die dir gefallen haben.

    Gewicht je Autor: 3 Herzen 3, 2 Herzen 2, gerade gelesen oder gemerkt 1. Bücher mit 1 Herz oder
    abgebrochen zählen nicht. Geprüft werden die sechs stärksten Autoren.
    """
    items = query_all(f"USER#{user_id}")
    books = [i for i in items if i["SK"].startswith("BOOK#")]
    have = {norm(i["title"]) for i in books} | {i["SK"].removeprefix("BOOK#") for i in books}
    no = {i["SK"].removeprefix("BOOK_NO#") for i in items if i["SK"].startswith("BOOK_NO#")}
    weight, source = {}, {}
    for b in books:
        w = {3: 3, 2: 2}.get(int(b["rating"]), 0) if b.get("status") == "gelesen" else 1
        for a in (b.get("author") or "").split(", "):
            if a and w:
                weight[a] = weight.get(a, 0) + w
                if b.get("rating") is not None and int(b["rating"]) >= 2:
                    source.setdefault(a, b["title"])
    authors = sorted(weight, key=lambda a: -weight[a])[:6]

    def by(author):
        try:
            return author, google(q=f'inauthor:"{author}"', langRestrict="de", orderBy="newest", maxResults=20)
        except Exception as e:
            print(f"Google Books {author}: {e}")
            return author, []

    result, seen = [], set()
    with ThreadPoolExecutor(max_workers=6) as pool:
        for author, hits in pool.map(by, authors):
            for v in map(volume, hits):
                n = norm(v["title"])
                if not v["cover"] or n in have or n in seen or v["googleId"] in have or v["googleId"] in no:
                    continue
                seen.add(n)
                reason = f"Weil dir {source[author]} gefallen hat" if author in source else f"Mehr von {author}"
                year = (v["published"] or "")[:4]
                # Bei gleichem Gewicht das neuere Buch zuerst
                result.append(
                    {**v, "reason": reason, "score": weight[author] + (int(year) / 10000 if year.isdigit() else 0)}
                )
    result.sort(key=lambda s: -s.pop("score"))
    result = result[:SUGGESTIONS]
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": SUGGEST_SK, "computed": today(), "items": json.dumps(result)})
    return result


def suggestions(user_id, force=False):
    """Vorschläge aus dem Speicher, höchstens eine Woche alt, sonst neu berechnet."""
    cached = table.get_item(Key={"PK": f"USER#{user_id}", "SK": SUGGEST_SK}).get("Item")
    if cached and not force and (datetime.fromisoformat(today()) - datetime.fromisoformat(cached["computed"])).days < 7:
        items = query_all(f"USER#{user_id}")
        gone = {i["SK"].split("#", 1)[1] for i in items if i["SK"].startswith(("BOOK#", "BOOK_NO#"))}
        return [s for s in json.loads(cached["items"]) if s["googleId"] not in gone]
    return compute_suggestions(user_id)


def dismiss(user_id, google_id):
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": f"BOOK_NO#{google_id}", "added": today()})
