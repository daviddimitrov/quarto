"""Bücher: Lese ich gerade, Merkliste, Gelesen mit 1 bis 3 Herzen (0 = abgebrochen).

Titel, Autor, Cover und Erscheinungsdatum kommen von Google Books. Ohne API-Schlüssel lehnt Google
Anfragen aus der Cloud meist ab, deshalb setzt der Deploy GOOGLE_BOOKS_KEY aus dem gleichnamigen GitHub-Secret.
"""

import base64
import html
import json
import os
import re
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo

from boto3.dynamodb.conditions import Attr

import rechte
from collect_today import query_all, table

API = "https://www.googleapis.com/books/v1/volumes"
OPENLIBRARY = "https://openlibrary.org/search.json"
DNB = "https://services.dnb.de/sru/dnb"
STATUS = ("merk", "lese", "gelesen")
COVER_V = 3  # Version der Cover-Suche, ältere importierte Cover werden neu geprüft
KIND_V = 2  # Version der Roman/Sachbuch-Erkennung, ältere automatische Erkennungen laufen neu
PAGES_V = 2  # Version der Seiten-Suche, ältere automatische Seitenzahlen laufen neu
SEED_SK = "BOOK_SEED#v1"
# Marker -> (Datei, Id-Präfix); jeder Import läuft genau einmal
SEEDS = {SEED_SK: ("buecher_seed.json", "sheet"), "BOOK_SEED#v2": ("buecher_nachtrag.json", "nachtrag")}
# Judiths Listen aus Microsoft To Do (2025, 2026), Monate aus den Notizen als Start/Ende
JUDITH_SEEDS = {"BOOK_SEED#judith1": ("buecher_judith.json", "judith")}
# Google-Genres, die für ein Sachbuch sprechen, wenn die DNB das Buch nicht kennt
SACH_GENRES = {"Sachbuch", "Ratgeber", "Psychologie", "Politik", "Geschichte"}


def today():
    return datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()


def now():
    """Ortszeit minutengenau wie ein datetime-local-Feld, z. B. 2026-12-16T08:45 (für die Lesedauer)."""
    return datetime.now(ZoneInfo("Europe/Berlin")).strftime("%Y-%m-%dT%H:%M")


def moment(value):
    """Selbst eingetragener Zeitpunkt oder None, wenn er keiner ist."""
    try:
        return datetime.fromisoformat(value).strftime("%Y-%m-%dT%H:%M") if isinstance(value, str) else None
    except ValueError:
        return None


def google(**params):
    key = os.environ.get("GOOGLE_BOOKS_KEY", "").strip()
    query = urllib.parse.urlencode({"printType": "books", **params, **({"key": key} if key else {})})
    with urllib.request.urlopen(f"{API}?{query}", timeout=6) as response:  # noqa: S310 - feste https-URL
        return json.loads(response.read()).get("items") or []


def norm(title):
    """Gleiche Bücher in verschiedenen Ausgaben erkennen: nur Buchstaben und Ziffern, ohne Untertitel."""
    # DNB schreibt mal „&“, mal „und“, Umlaute teils zerlegt
    title = unicodedata.normalize("NFC", title or "").replace("&", " und ")
    return re.sub(r"\W+", "", re.split(r"[:(\u2013]", title)[0].lower())


# Googles Kategorien (meist englisch) auf deutsche Genres, alles andere bleibt wie geliefert
GENRES = {
    "fiction": "Roman",
    "literary": "Roman",
    "general": None,
    "science fiction": "Science-Fiction",
    "fantasy": "Fantasy",
    "thrillers": "Thriller",
    "suspense": "Thriller",
    "mystery & detective": "Krimi",
    "crime": "Krimi",
    "romance": "Liebesroman",
    "contemporary": "Gegenwartsroman",
    "dystopian": "Dystopie",
    "horror": "Horror",
    "humor": "Humor",
    "biography & autobiography": "Biografie",
    "juvenile fiction": "Jugendbuch",
    "young adult fiction": "Jugendbuch",
    "family life": "Familie",
    "history": "Geschichte",
    "historical": "Historischer Roman",
    "psychology": "Psychologie",
    "self-help": "Ratgeber",
    "social science": "Sachbuch",
    "political science": "Politik",
}


def genre_of(categories):
    """Genaueste Stufe der ersten Kategorie, z. B. „Fiction / Science Fiction / General“ → Science-Fiction."""
    for c in categories or []:
        parts = [x.strip() for x in str(c).split("/") if x.strip()]
        for part in reversed(parts):
            name = GENRES.get(part.lower(), part)
            if name:
                return name[:40]
    return None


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
        "genre": genre_of(info.get("categories")),
        "pages": info.get("pageCount") or None,
    }


def search(q):
    return [volume(v) for v in google(q=q, maxResults=10)]


def matches(hit, title, author):
    """Gleiches Buch: Googles Titel beginnt mit unserem (Untertitel egal), Nachname des Autors kommt vor."""
    want, got = norm(title), norm(hit["title"])
    surname = norm((author or "").split(",")[0].split()[-1] if author else "")
    same_title = bool(want) and got.startswith(want)
    return same_title and surname in norm(hit["author"])


def lookup(title, author):
    """Cover einer passenden Ausgabe, sonst None (dann lieber Platzhalter als ein falsches Bild).

    Viele deutsche Ausgaben haben bei Google kein Bild, oft aber eine andere Ausgabe desselben Buchs.
    Deshalb erst genau (Titel in Anführungszeichen), dann locker suchen, je 20 Treffer.
    """
    for q in (f'intitle:"{title}" inauthor:"{author}"', f"{title} {author}"):
        hits = [volume(v) for v in google(q=q, maxResults=20)]
        match = next((h for h in hits if h["cover"] and matches(h, title, author)), None)
        if match:
            return match
    cover = openlibrary(title, author)
    return {"cover": cover, "published": None} if cover else None


def openlibrary_docs(title, author, field):
    """Passende Open-Library-Treffer (ohne Schlüssel), die das Feld haben."""
    main = re.split(r"[:(\u2013]", title)[0].strip()
    query = urllib.parse.urlencode(
        {"title": main, "author": author, "limit": 10, "fields": f"title,author_name,{field}"}
    )
    request = urllib.request.Request(f"{OPENLIBRARY}?{query}", headers={"User-Agent": "Quarto (privat)"})  # noqa: S310
    with urllib.request.urlopen(request, timeout=6) as response:  # noqa: S310 - feste https-URL
        docs = json.loads(response.read()).get("docs") or []
    hit = lambda d: {"title": d.get("title") or "", "author": ", ".join(d.get("author_name") or [])}  # noqa: E731
    return [d for d in docs if d.get(field) and matches(hit(d), title, author)]


def openlibrary(title, author):
    """Ersatzquelle, wenn Google kein passendes Bild hat. Cover über covers.openlibrary.org."""
    docs = openlibrary_docs(title, author, "cover_i")
    return f"https://covers.openlibrary.org/b/id/{int(docs[0]['cover_i'])}-M.jpg" if docs else None


def dnb_records(title, author):
    """MARC-Datensätze der DNB zum Buch (alle Ausgaben), nur mit passendem Titel.

    Artikel stehen dort zwischen &#152; und &#156; (nicht sortieren), die fallen vor dem Vergleich weg.
    """
    words = re.findall(r"\w+", re.split(r"[:(\u2013]", title)[0])[:4]
    surname = (author or "").split(",")[0].split()[-1:] if author else []
    query = " and ".join([f"tit={w}" for w in words] + [f"per={n}" for n in surname])
    params = urllib.parse.urlencode(
        {
            "version": "1.1",
            "operation": "searchRetrieve",
            "recordSchema": "MARC21-xml",
            "maximumRecords": 20,
            "query": query,
        }
    )
    with urllib.request.urlopen(f"{DNB}?{params}", timeout=6) as response:  # noqa: S310 - feste https-URL
        xml = response.read().decode()
    out = []
    for record in re.findall(r"<record xmlns.*?</record>", xml, re.S):
        got = re.search(r'tag="245".*?code="a">([^<]*)', record, re.S)
        if got and norm(html.unescape(re.sub(r"&#15[26];", "", got.group(1)))).startswith(norm(title)):
            out.append(record)  # die Suche liefert auch fremde Titel
    return out


def dnb_sachbuch(title, author):
    """Sachbuch laut Deutscher Nationalbibliothek: True, False oder None (unbekannt).

    MARC 082: Sachgruppe (Quelle sdnb, B = Belletristik), sonst bei älteren Titeln die DDC-Nummer (8.. = Literatur).
    Hat auch nur eine passende Ausgabe B oder 8.., ist es ein Roman (Memoiren stehen mal hier, mal dort).
    Comics (741.5) und Kinderbücher (K) bleiben unbekannt, jede andere Nummer heißt Sachbuch.
    """
    sdnb, ddc = set(), set()
    for record in dnb_records(title, author):
        for field in re.findall(r'<datafield tag="082"[^>]*>(.*?)</datafield>', record, re.S):
            (sdnb if "sdnb" in field else ddc).update(re.findall(r'code="a">([^<]*)', field))
    groups = sdnb or ddc  # DDC-Nummer nur, wenn keine Ausgabe eine Sachgruppe hat
    if any(g == "B" or g.startswith("8") for g in groups):
        return False
    return any(g != "K" and not g.startswith("741.5") for g in groups) or None


def dnb_pages(title, author):
    """Seitenzahl laut DNB (MARC 300, „382 Seiten“): mittlere der gedruckten Ausgaben, sonst None.
    E-Books, Hörbücher und „circa“-Angaben zählen nicht; der Median übergeht Ausreißer wie Lektürehilfen.
    Bei gerader Anzahl die größere Mitte: zwei Ausgaben mit 50 und 207 Seiten sind meist Heft und Buch."""
    pages = []
    for record in dnb_records(title, author):
        field = re.search(r'<datafield tag="300"[^>]*>.*?code="a">([^<]*)', record, re.S)
        found = field and re.fullmatch(r"(?:[IVXLC]+, )?(\d+) (?:Seiten|S\.)", html.unescape(field.group(1)).strip())
        if found:
            pages.append(int(found.group(1)))
    return sorted(pages)[len(pages) // 2] if pages else None


def page_count(title, author):
    """Seitenzahl: DNB (deutsche Ausgaben, am verlässlichsten), sonst Google, sonst Open Library (oft englisch)."""
    pages = dnb_pages(title, author)
    if pages:
        return pages
    hit = next(
        (
            h
            for h in map(volume, google(q=f'intitle:"{title}" inauthor:"{author}"', maxResults=10))
            if h["pages"] and matches(h, title, author)
        ),
        None,
    )
    if hit:
        return hit["pages"]
    docs = openlibrary_docs(title, author, "number_of_pages_median")
    return int(docs[0]["number_of_pages_median"]) if docs else None


def first_year(title, author):
    """Jahr der Erstausgabe. Google kennt nur die Ausgabe (1984 als Neuauflage von 2021), Open Library das Werk."""
    years = [int(d["first_publish_year"]) for d in openlibrary_docs(title, author, "first_publish_year")]
    return min(years) if years else None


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
        "finished": item.get("finished"),
        "days": int(item["days"]) if item.get("days") else None,
        "added": item.get("added"),
        "genre": item.get("genre"),
        "firstYear": int(item["first_year"]) if item.get("first_year") else None,
        "crown": bool(item.get("crown")),
        "sachbuch": bool(item.get("sachbuch")),
        "pages": int(item["pages"]) if item.get("pages") else None,
        # Frühere Lesungen, älteste zuerst, ohne eigene Bewertung (eine je Buch); die aktuelle steht oben
        "reads": [
            {
                "year": int(r["year"]) if r.get("year") is not None else None,
                "started": r.get("started"),
                "finished": r.get("finished"),
                "days": int(r["days"]) if r.get("days") else None,
                "crown": bool(r.get("crown")),
            }
            for r in item.get("reads", [])
        ],
    }


READ_FIELDS = ("year", "started", "finished", "days", "crown")


def again(item):
    """Noch mal lesen: die aktuelle Lesung wandert zu den früheren, eine neue beginnt jetzt.

    Die Bewertung bleibt am Buch (eine je Buch) und wird beim Abschluss korrigiert.
    """
    if item["status"] != "gelesen":
        raise ValueError("Nur gelesene Bücher kann man noch mal lesen")
    item.setdefault("reads", []).append({k: item[k] for k in READ_FIELDS if item.get(k) is not None})
    for k in (*READ_FIELDS, "rated_at"):
        item.pop(k, None)
    item["status"] = "lese"
    item["started"] = now()


def add(user_id, body):
    book_id = str(body.get("googleId") or "")
    if not re.fullmatch(r"[\w-]{1,40}", book_id) or body.get("status") not in ("merk", "lese"):
        return None
    old = table.get_item(Key=key(user_id, book_id)).get("Item")
    if old and (old["status"] == "gelesen" or old.get("reads")):
        # Schon gelesen: nie überschreiben, sonst wären Herzen und Lesejahr weg
        if body["status"] == "lese":
            return update(user_id, book_id, {"again": True} if old["status"] == "gelesen" else {"status": "lese"})
        return to_dto(old)
    cover = body.get("cover")
    item = {
        **key(user_id, book_id),
        "title": str(body.get("title") or "?")[:200],
        "author": str(body.get("author") or "")[:200],
        "published": str(body.get("published") or "")[:10] or None,
        "cover": cover if isinstance(cover, str) and cover.startswith("https://") else None,
        "genre": str(body["genre"])[:40] if body.get("genre") else None,
        "genre_v": 1,
        "status": body["status"],
        "started": now() if body["status"] == "lese" else None,
        "added": today(),
    }
    table.put_item(Item={k: v for k, v in item.items() if v is not None})
    return to_dto(item)


def update(user_id, book_id, body):
    """Status wechseln (Merkliste, Lese ich gerade, Gelesen), bewerten, Cover oder Seitenzahl ändern."""
    item = table.get_item(Key=key(user_id, book_id)).get("Item")
    if item is None:
        return None
    if body.get("again"):
        again(item)
        table.put_item(Item=item)
        return to_dto(item)
    status = body.get("status", item["status"])
    rating = body.get("rating", item.get("rating"))
    was = (item["status"], item.get("rating"))
    if status not in STATUS or (status == "gelesen" and rating not in (0, 1, 2, 3)):
        raise ValueError("status merk, lese oder gelesen, gelesen braucht rating 0 bis 3")
    item["status"] = status
    if isinstance(body.get("cover"), str) and body["cover"].startswith("https://"):
        item["cover"] = body["cover"]
        item["cover_manual"] = True  # selbst gewählt, nie automatisch ersetzen
    for field in ("started", "finished"):
        if moment(body.get(field)):
            item[field] = moment(body[field])
    if "pages" in body:
        pages = body["pages"]
        if not (isinstance(pages, int) and not isinstance(pages, bool) and 0 < pages < 10000):
            raise ValueError("pages: ganze Zahl von 1 bis 9999")
        item["pages"] = pages
        item["pages_manual"] = True  # selbst eingetragen, nie automatisch ersetzen
    if isinstance(body.get("sachbuch"), bool):
        item["sachbuch"] = body["sachbuch"]
        item["kind_manual"] = True  # selbst gewählt, nie automatisch ändern
    if "days" in body:
        # Nachtrag ohne Start/Ende: Lesedauer in ganzen Tagen, None löscht sie
        days = body["days"]
        if days is not None and not (isinstance(days, int) and not isinstance(days, bool) and 0 < days < 3650):
            raise ValueError("days: ganze Zahl von 1 bis 3649")
        if days is None:
            item.pop("days", None)
        else:
            item["days"] = days
    if "crown" in body:
        crown(user_id, item, bool(body["crown"]), body.get("year"))
    if status == "gelesen":
        item["rating"] = rating
        # Neu bewertet (auch Abbruch oder geändert): die anderen sehen es am Chip
        if was != ("gelesen", rating):
            item["rated_at"] = now()
        if not item.get("finished") and item.get("started"):
            item["finished"] = now()
        # Lesejahr folgt dem Ende; ohne Ende (Nachtrag) bleibt es wie bisher
        late = body.get("year") if "crown" not in body else None  # Nachtrag: Lesejahr selbst gewählt
        if not (isinstance(late, int) and 1900 < late <= int(today()[:4])):
            late = None
        fallback = late or item.get("year") or int(today()[:4])
        item["year"] = int(item["finished"][:4]) if item.get("finished") else fallback
    else:
        if not item.get("reads"):  # noch mal lesen: die eine Bewertung bleibt bis zum Korrigieren
            item.pop("rating", None)
        item.pop("year", None)
        item.pop("finished", None)
        item.pop("days", None)
        item.pop("crown", None)
        item.pop("rated_at", None)
    if status == "lese" and not item.get("started"):
        item["started"] = now()
    table.put_item(Item=item)
    return to_dto(item)


def lesungen(item):
    """Alle Lesungen eines Buchs: frühere, dann die aktuelle, falls gelesen."""
    return [*item.get("reads", []), *([item] if item.get("status") == "gelesen" else [])]


def crown(user_id, item, on, year=None):
    """Buch des Jahres: höchstens eins je Lesejahr, die Krone wandert vom alten zum neuen.

    year: Lesejahr, falls eine frühere Lesung die Krone bekommt (Rückblick eines alten Jahrs).
    """
    if not on:
        item.pop("crown", None)
        return
    year = int(year) if isinstance(year, int) else item.get("year")
    target = next((r for r in reversed(lesungen(item)) if r.get("year") == year), None)
    if year is None or target is None:
        raise ValueError("Nur gelesene Bücher bekommen die Krone")
    for other in query_all(f"USER#{user_id}"):
        if not other["SK"].startswith("BOOK#"):
            continue
        mine = other["SK"] == item["SK"]
        crowned = [r for r in lesungen(item if mine else other) if r.get("crown") and r.get("year") == year]
        for r in crowned:
            r.pop("crown")
        if crowned and not mine:
            table.put_item(Item=other)
    target["crown"] = True


def lookup_genre(title, author):
    for hit in [volume(v) for v in google(q=f'intitle:"{title}" inauthor:"{author}"', maxResults=10)]:
        if hit["genre"] and matches(hit, title, author):
            return hit["genre"]
    return None


def look(items, find, label):
    """Für alle Bücher gleichzeitig nachschlagen (Titel, Autor). Fehler (etwa Google-Limit) fallen weg,
    die Bücher kommen beim nächsten Aufruf wieder dran. Geschrieben wird danach nacheinander,
    die DynamoDB-Resource ist nicht threadsicher."""

    def one(i):
        try:
            return i, find(i["title"], i.get("author") or "")
        except Exception as e:
            print(f"{label} {i['SK']}: {e}")
            return i, ERROR

    with ThreadPoolExecutor(max_workers=8) as pool:
        return [(i, hit) for i, hit in pool.map(one, items) if hit is not ERROR]


ERROR = object()


def save(item):
    table.put_item(Item={k: v for k, v in item.items() if v is not None})


def fill_genres(items):
    """Genre für den Rückblick einmal je gelesenem Buch bei Google nachschlagen."""
    for i, genre in look(
        [i for i in items if i.get("status") == "gelesen" and not i.get("genre_v")], lookup_genre, "Genre"
    ):
        i["genre_v"] = 1
        if genre:
            i["genre"] = genre
        save(i)


def fill_kinds(items):
    """Roman oder Sachbuch einmal je Buch erkennen: DNB, sonst Googles Genre. Selbst gewählt und Judiths Import
    (von David bestätigt) bleiben, ältere Erkennungen laufen mit KIND_V neu."""
    todo = [
        i
        for i in items
        if i.get("kind_v") != KIND_V and not i.get("kind_manual") and not i["SK"].startswith("BOOK#judith-")
    ]
    for i, sach in look(todo, dnb_sachbuch, "DNB"):
        if sach is None and not i.get("genre_v"):
            continue  # Google-Genre fehlt noch, später entscheiden
        i["kind_v"] = KIND_V
        i["sachbuch"] = sach if sach is not None else i.get("genre") in SACH_GENRES
        save(i)


def fill_first_years(items):
    """Erstausgabe-Jahr für die Zeitreise einmal je gelesenem Buch bei Open Library nachschlagen."""
    for i, year in look(
        [i for i in items if i.get("status") == "gelesen" and not i.get("first_v")], first_year, "Erstausgabe"
    ):
        i["first_v"] = 1
        if year:
            i["first_year"] = year
        save(i)


def fill_pages(items):
    """Seitenzahl für den Rückblick je gelesenem Buch nachschlagen (neu mit PAGES_V); selbst eingetragene bleiben."""
    for i, pages in look(
        [
            i
            for i in items
            if i.get("status") == "gelesen" and i.get("pages_v") != PAGES_V and not i.get("pages_manual")
        ],
        page_count,
        "Seiten",
    ):
        i["pages_v"] = PAGES_V
        if pages:
            i["pages"] = pages
        save(i)


def fill_covers(user_id, items):
    """Fehlende Cover (etwa nach dem Import) bei Google oder Open Library nachschlagen, je Buch einmal am Tag."""
    now = today()
    for i in items:
        # Importierte Cover aus älteren Suchen einmal neu prüfen, selbst gewählte bleiben
        if i["SK"].startswith("BOOK#sheet-") and i.get("cover_v") != COVER_V and not i.get("cover_manual"):
            i.pop("cover", None)
            i.pop("cover_lookup", None)
    for i, hit in look([i for i in items if not i.get("cover") and i.get("cover_lookup") != now], lookup, "Cover"):
        i["cover_lookup"] = now
        i["cover_v"] = COVER_V
        if hit:
            i["cover"] = hit["cover"]
            i["published"] = i.get("published") or hit["published"]
        save(i)


def seed(user_id, marker=SEED_SK, seeds=SEEDS):
    """Einmaliger Import: Google Sheet (v1), später nachgetragene Bücher (v2), Judiths Listen.

    Zeile: Titel, Autor, Lesejahr, Herzen, optional Start, Ende, Sachbuch (dann schon entschieden).
    """
    file, prefix = seeds[marker]
    with open(os.path.join(os.path.dirname(__file__), file), encoding="utf-8") as f:
        rows = json.load(f)
    for n, (title, author, year, rating, *rest) in enumerate(rows):
        started, finished, sachbuch = [*rest, None, None, None][:3]
        item = {
            **key(user_id, f"{prefix}-{n}"),
            "title": title,
            "author": author,
            "status": "gelesen" if rating is not None else "lese",
            "rating": rating,
            "year": year,
            "started": started,
            "finished": finished,
            "sachbuch": sachbuch,
            "kind_manual": True if sachbuch is not None else None,
            "added": today(),
        }
        table.put_item(Item={k: v for k, v in item.items() if v is not None})
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": marker, "done": today()})


def list_books(user_id, seeds=None):
    """seeds: Importe dieses Kontos (Marker -> Datei), jeder läuft genau einmal."""
    items = query_all(f"USER#{user_id}")
    missing = [m for m in seeds or {} if not any(i["SK"] == m for i in items)]
    for marker in missing:
        seed(user_id, marker, seeds)
    if missing:
        items = query_all(f"USER#{user_id}")
    books = [i for i in items if i["SK"].startswith("BOOK#")]
    fill_covers(user_id, books)
    fill_genres(books)
    fill_kinds(books)
    fill_first_years(books)
    fill_pages(books)
    return [to_dto(i) for i in books]


def background(profiles):
    """Alle 15 Minuten aus push.py: Judiths Import und alles Nachschlagen (Cover, Genre, Sachbuch, Erstausgabe, Seiten),
    damit beim Öffnen schon alles da ist. Bereits erledigte Bücher kosten nur die Abfrage."""
    for p in profiles:
        seeds = JUDITH_SEEDS if str(p.get("name", "")).lower() == "judith" else None
        list_books(p["PK"].removeprefix("USER#"), seeds)


# ---------- Jahresrückblick und Erscheinungstag ----------

COVER_HOSTS = ("https://books.google.com/", "https://covers.openlibrary.org/")


def cover_data(url):
    """Cover als data-URL fürs Teilen-Bild. Google schickt keine CORS-Header, ohne Umweg bleibt das Bild leer."""
    if not isinstance(url, str) or not url.startswith(COVER_HOSTS):
        return None
    with urllib.request.urlopen(url, timeout=6) as response:  # noqa: S310 - nur die beiden Cover-Hosts
        kind = response.headers.get_content_type()
        data = response.read(2_000_000)
    if not kind.startswith("image/"):
        return None
    return f"data:{kind};base64,{base64.b64encode(data).decode()}"


def assistent(payload):
    """Direkter Aufruf des KI-Assistenten (Lambda quarto-assistent, Claude Haiku mit Monatsdeckel)."""
    import boto3  # noqa: PLC0415 - nur laden, wenn wirklich gefragt wird
    from botocore.config import Config  # noqa: PLC0415

    client = boto3.client("lambda", config=Config(connect_timeout=2, read_timeout=15, retries={"max_attempts": 1}))
    res = client.invoke(
        FunctionName=os.environ.get("ASSISTENT_FUNCTION", "quarto-assistent"), Payload=json.dumps(payload).encode()
    )
    return {} if res.get("FunctionError") else json.loads(res["Payload"].read() or b"{}")


def height_comparison(cm):
    """„eine Giraffe“ o. Ä. für einen Bücherstapel von cm Zentimetern, je Höhe nur einmal gefragt (gilt für alle).
    None, wenn der Assistent nicht antwortet; dann zeigt der Rückblick nur die Höhe."""
    cache = {"PK": "BOOK_HEIGHT", "SK": str(cm)}
    item = table.get_item(Key=cache).get("Item")
    if item:
        return item["text"]
    try:
        text = assistent({"aktion": "hoehe", "cm": cm}).get("vergleich")
    except Exception as e:  # Höhe ohne Vergleich ist auch gut
        print(f"Höhenvergleich: {type(e).__name__}: {e}")
        return None
    if text:
        table.put_item(Item={**cache, "text": text})
    return text or None


def partners(user_id):
    """Die anderen Konten mit Bücher-Recht und Büchern: (Profil, Bücher)."""
    for p in table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]:
        uid = p["PK"].removeprefix("USER#")
        if uid == user_id or not rechte.darf(rechte.bereiche({"cognito:groups": p.get("rolle")}), "buecher"):
            continue
        items = [i for i in query_all(p["PK"]) if i["SK"].startswith("BOOK#")]
        if items:
            yield p, items


SEEN_SK = "BOOK_FEED_SEEN"
FIELDS = ("id", "title", "author", "cover", "published", "genre", "sachbuch")


def feed(user_id):
    """Je andere Person: was sie gerade liest, ihr zuletzt beendetes Buch und ob seit dem letzten Öffnen etwas neu ist.

    at = jüngstes Ereignis (angefangen oder bewertet). Pausieren macht nichts neu.
    """
    seen = (table.get_item(Key={"PK": f"USER#{user_id}", "SK": SEEN_SK}).get("Item") or {}).get("at", {})
    out = []
    for p, items in partners(user_id):
        uid = p["PK"].removeprefix("USER#")
        reading = [
            {**{k: to_dto(i)[k] for k in FIELDS}, "at": i.get("started"), "again": bool(i.get("reads"))}
            for i in items
            if i["status"] == "lese"
        ]
        done = [i for i in items if i["status"] == "gelesen"]
        # Bewertungen mit Zeitpunkt zählen vor alten Importen (deren Ende kann ein Monatsende in der Zukunft sein)
        last = max(
            done, key=lambda i: (bool(i.get("rated_at")), i.get("rated_at") or i.get("finished") or ""), default=None
        )
        last = last and {
            **{k: to_dto(last)[k] for k in FIELDS},
            "rating": int(last["rating"]),
            "at": last.get("rated_at"),
            "again": bool(last.get("reads")),
        }
        at = max([b["at"] or "" for b in reading] + [(last or {}).get("at") or ""])
        out.append(
            {
                "id": uid,
                "name": p.get("name", "?"),
                "reading": reading,
                "last": last,
                # Bewertung je gelesenem Titel, fürs Buch-Menü und die Suche
                "rated": [
                    {
                        "id": i["SK"].removeprefix("BOOK#"),
                        "title": i["title"],
                        "author": i.get("author") or "",
                        "rating": int(i["rating"]),
                        "sachbuch": bool(i.get("sachbuch")),
                    }
                    for i in items
                    if i.get("rating") is not None
                ],
                "at": at,
                "seen": seen.get(uid, ""),
            }
        )
    return out


def feed_seen(user_id, uid, at):
    """Chip geöffnet: alles bis at gilt als gesehen."""
    k = {"PK": f"USER#{user_id}", "SK": SEEN_SK}
    item = table.get_item(Key=k).get("Item") or k
    item["at"] = {**item.get("at", {}), str(uid)[:60]: str(at)[:40]}
    table.put_item(Item=item)


def together(user_id, year):
    """Gelesenes der anderen Konten mit Bücher-Recht in einem Lesejahr, für die Seite „Ihr zwei“ im Rückblick.

    Nur Konten, die überhaupt Bücher haben. Gezeigt werden Titel, Cover, Herzen und Seiten (Stapel), sonst nichts.
    """
    out = []
    for p, items in partners(user_id):
        # Jede Lesung im Jahr zählt, auch ein noch mal gelesenes Buch
        books = [
            {
                **{k: to_dto(i)[k] for k in ("id", "title", "author", "cover", "sachbuch", "pages")},
                "rating": int(i["rating"]),
            }
            for i in items
            for r in lesungen(i)
            if r.get("year") == year and i.get("rating") is not None
        ]
        out.append({"name": p.get("name", "?"), "books": books})
    return out


def release_today(items, day):
    """Gemerkte Bücher, die heute erscheinen (nur mit genauem Datum)."""
    return [
        i["title"]
        for i in items
        if i["SK"].startswith("BOOK#") and i.get("status") == "merk" and i.get("published") == day
    ]
