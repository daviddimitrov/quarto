import difflib
import hashlib
import json
import os
import re
import secrets
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from boto3.dynamodb.conditions import Attr

import aufbruch
import bauchtagebuch
import bestellungen
import dates
import fitness
import geschenke
import gluecksmomente
import kalender
import kinder
import media
import morgen
import planta
import push
import rechte
import retro
import tagebuch
import tickets
from collect_today import (
    AUSZEITEN,
    NO_VALUE,
    auszeit_beenden,
    collect_for_user,
    interval_days,
    pausiert,
    query_all,
    table,
)
from ordering import group, slot

PRIORITIES = {1: "ASAP", 2: "HIGH", 3: "MEDIUM", 4: "LOW"}
FIELDS = {
    "name": "name",
    "duration": "duration",
    "dueDate": "due_date",
    "due_date": "due_date",
    "rhythm": "rhythm",
    "today": "today",
    "priority_level_id": "priority",
    "priority": "priority",
    "ordnung": "ordnung",
    "spontan": "spontan",
    "longTerm": "long_term",
    "long_term": "long_term",
    "kontext": "kontext",
    "deadline": "deadline",
    "notiz": "notiz",
    "subtasks": "subtasks",
    "evergreen": "evergreen",
    # Einmalig: von Hand nach „Diese Woche“ gezogen
    "woche": "woche",
    # Tageszeit für die Reihenfolge und Farbe in Heute; fehlt = jederzeit
    "tageszeit": "tageszeit",
    # Heute: von Hand unter diese Aufgabe gezogen („oben“ = ganz oben), nachts gelöscht
    "nach": "nach",
    # Serie ruht: kommt nicht auf Heute, bis sie von Hand wieder eingeschaltet wird
    "inaktiv": "inaktiv",
    # Geht nur zu Hause: ruht, solange man verreist ist
    "zuhause": "zuhause",
}

# „mittags“ gibt es nicht mehr, alte Werte zählen als jederzeit
TAGESZEITEN = ("morgens", "abends")


# Wer nach Mitternacht noch abhakt, meint meist den Vortag: der Tag endet erst um 2 Uhr
DAY_START_HOUR = 2


def today():
    return (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=DAY_START_HOUR)).date()


def visible_today(t, day=None):
    """Privates immer, Arbeit nur Montag bis Freitag. Gilt für Heute, Einmalig, Siri und die Zahl am Icon."""
    if t.get("kontext", "privat") == "privat":
        return True
    return (day or today()).weekday() < 5


def to_json(o):
    if isinstance(o, Decimal):
        return int(o) if o == int(o) else float(o)
    raise TypeError(type(o))


def key(user_id, task_id):
    return {"PK": f"USER#{user_id}", "SK": f"TASK#{task_id}"}


def get_profile(user_id):
    return table.get_item(Key={"PK": f"USER#{user_id}", "SK": "PROFILE"}).get("Item")


def get_item(user_id, task_id):
    return table.get_item(Key=key(user_id, task_id)).get("Item")


NUMERIC = {"duration", "priority", "today"}
WEEKDAYS = {"mo": 0, "di": 1, "mi": 2, "do": 3, "fr": 4, "sa": 5, "so": 6}
WEEKDAY_NAMES = {v: k for k, v in WEEKDAYS.items()}
MONTH_END = {"eom", "monatsende", "ende", "letzter"}


def parse_rhythm(value):
    """'7' -> alle 7 Tage, 'do' -> jeden Donnerstag, 'eom' -> letzter Tag im Monat."""
    if value is None or value == "":
        return None, None
    s = str(value).strip().lower()
    if s.isdigit():
        return int(s), None
    m = re.fullmatch(r"(\d{1,2})\.", s)
    if m and 1 <= int(m.group(1)) <= 31:
        return None, f"monatstag:{int(m.group(1))}"
    if s[:2] in WEEKDAYS:
        return None, f"woche:{WEEKDAYS[s[:2]]}"
    if s in MONTH_END:
        return None, "monat:letzter"
    raise ValueError(f"Unbekannter Rhythmus: {value}")


def rhythm_label(t):
    regel = t.get("regel")
    if regel and regel.startswith("woche:"):
        return WEEKDAY_NAMES[int(regel.split(":")[1])]
    if regel and regel.startswith("monatstag:"):
        return regel.split(":")[1] + "."
    if regel == "monat:letzter":
        return "eom"
    return t.get("rhythm")


def last_day(year, month):
    nxt = datetime(year + (month == 12), month % 12 + 1, 1).date()
    return nxt - timedelta(days=1)


def next_due(item, today_date):
    regel = item.get("regel")
    due = item.get("due_date")
    base = max(today_date, datetime.fromisoformat(due).date()) if due else today_date
    if regel and regel.startswith("woche:"):
        weekday = int(regel.split(":")[1])
        return base + timedelta(days=(weekday - base.weekday()) % 7 or 7)
    if regel and regel.startswith("monatstag:"):
        day = int(regel.split(":")[1])

        def on_day(year, month):
            return datetime(year, month, min(day, last_day(year, month).day)).date()

        candidate = on_day(base.year, base.month)
        if candidate > base:
            return candidate
        return on_day(base.year + (base.month == 12), base.month % 12 + 1)
    if regel == "monat:letzter":
        end = last_day(base.year, base.month)
        if base < end:
            return end
        return last_day(base.year + (base.month == 12), base.month % 12 + 1)
    rhythm = int(item.get("rhythm") or 0)
    return today_date + timedelta(days=rhythm) if rhythm else None


def normalize_subtasks(value):
    """Nimmt Textzeilen oder {id, name, done} an und liefert eine saubere Liste."""
    result = []
    for raw in value or []:
        s = {"name": raw} if isinstance(raw, str) else raw
        name = str(s.get("name") or "").strip()
        if name:
            result.append({"id": s.get("id") or uuid.uuid4().hex[:8], "name": name, "done": bool(s.get("done"))})
    return result or None


def parse(body):
    body = dict(body)
    if isinstance(body.get("priorityLevel"), dict):
        body["priority"] = body["priorityLevel"].get("id")
    data = {}
    for k, raw in body.items():
        if k not in FIELDS:
            continue
        field = FIELDS[k]
        if field == "subtasks":
            data["subtasks"] = normalize_subtasks(raw)
            continue
        if field == "rhythm":
            data["rhythm"], data["regel"] = parse_rhythm(raw)
            continue
        if field == "tageszeit":
            data["tageszeit"] = raw if raw in TAGESZEITEN else None
            continue
        if raw == "":
            v = None
        elif field in NUMERIC and isinstance(raw, str):
            v = int(raw)
        elif isinstance(raw, float):
            v = Decimal(str(raw))
        else:
            v = raw
        data[field] = v
    return data


def to_dto(t, user_id, profile):
    prio = int(t["priority"]) if t.get("priority") is not None else None
    return {
        "id": t["id"],
        "userId": {"id": user_id, "name": profile["name"], "default_duration": profile.get("default_duration")},
        "priorityLevel": {"id": prio, "name": PRIORITIES.get(prio)},
        "name": t["name"],
        "duration": t.get("duration"),
        "dueDate": t.get("due_date"),
        "rhythm": rhythm_label(t),
        "today": t.get("today", 0),
        "ordnung": t.get("ordnung"),
        "spontan": t.get("spontan", False),
        "longTerm": t.get("long_term", False),
        "kontext": t.get("kontext", "privat"),
        "deadline": t.get("deadline"),
        "notiz": t.get("notiz"),
        "subtasks": t.get("subtasks") or [],
        "evergreen": bool(t.get("evergreen", False)),
        "woche": bool(t.get("woche", False)),
        "tageszeit": t.get("tageszeit") if t.get("tageszeit") in TAGESZEITEN else None,
        "nach": t.get("nach"),
        "inaktiv": bool(t.get("inaktiv", False)),
        "zuhause": bool(t.get("zuhause", False)),
        "zuletzt": t.get("zuletzt"),
        "pausiert": pausiert(t, profile, today().isoformat()),
    }


def list_users(p, body):
    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    users = [
        {"id": i["PK"].removeprefix("USER#"), "name": i["name"], "default_duration": i.get("default_duration")}
        for i in profiles
    ]
    name = p.get("user_name")
    if name is None:
        return 200, users
    match = next((u for u in users if u["name"].lower() == name.lower()), None)
    if match is None:
        return 404, {"message": "User not found"}
    return 200, match


def list_tasks(p, body, mode="all"):
    user_id = p["userId"]
    profile = get_profile(user_id)
    if profile is None:
        return 404, {"message": "User not found"}
    tasks = [i for i in query_all(f"USER#{user_id}") if i["SK"].startswith("TASK#")]
    wanted = p.get("kontext") or "privat"
    if wanted == "alle":
        # Heute und Einmalig zeigen beides, Arbeit nur werktags, Pausiertes nicht
        day = today()
        tasks = [t for t in tasks if visible_today(t, day) and not pausiert(t, profile, day.isoformat())]
    else:
        tasks = [t for t in tasks if t.get("kontext", "privat") == wanted]
    if mode == "today":
        tasks = [t for t in tasks if t.get("today") == 1]
        tasks.sort(key=lambda t: t.get("ordnung", NO_VALUE))
    elif mode == "long":
        # Verschobene Evergreen-Kopien stehen bis zum Zieltag mit unter Einmalig
        tasks = [
            t for t in tasks if t.get("today") != 1 and (t.get("long_term") or (t.get("spontan") and t.get("due_date")))
        ]
        tasks.sort(key=lambda t: t.get("ordnung", NO_VALUE))
    else:
        tasks = [t for t in tasks if not t.get("long_term")]
        tasks.sort(
            key=lambda t: (
                t.get("due_date") or "9999-12-31",
                int(t.get("priority") or NO_VALUE),
                int(t.get("rhythm") or NO_VALUE),
            )
        )
    return 200, [to_dto(t, user_id, profile) for t in tasks]


def replacements(p, body):
    """Bis zu zehn private Aufgaben, die heute oder früher fällig sind und nicht auf heute stehen,
    als Ersatz, wenn heute etwas wegfällt. Ohne Zeitgrenze, nach Priorität, dann ältestes zuerst."""
    user_id = p["userId"]
    profile = get_profile(user_id)
    if profile is None:
        return 404, {"message": "User not found"}
    now = today().isoformat()
    tasks = [
        t
        for t in query_all(f"USER#{user_id}")
        if t["SK"].startswith("TASK#")
        and t.get("kontext", "privat") == "privat"
        and t.get("today") != 1
        and not t.get("spontan")
        and not t.get("long_term")
        and not t.get("evergreen")
        and not t.get("inaktiv")
        and not pausiert(t, profile, now)
        and t.get("due_date")
        and t["due_date"] <= now
        and str(t["id"]) != str(p.get("exclude"))
    ]
    tasks.sort(key=lambda t: (int(t.get("priority") or NO_VALUE), t["due_date"]))
    return 200, [to_dto(t, user_id, profile) for t in tasks[:10]]


def planta_connect(p, body):
    code = str(body.get("code") or "").strip()
    if not code:
        return 400, {"message": "code fehlt"}
    try:
        planta.connect(p["userId"], code)
    except planta.PlantaError as e:
        return 400, {"message": f"Planta hat den Code nicht angenommen ({e.status})."}
    return 200, planta.sync_user(p["userId"]) or {}


def planta_disconnect(p, body):
    planta.disconnect(p["userId"])
    return 200, {"message": "getrennt"}


def planta_sync(p, body):
    try:
        result = planta.sync_user(p["userId"])
    except planta.PlantaError as e:
        return 502, {"message": f"Planta antwortet nicht wie erwartet ({e.status})."}
    if result is None:
        return 404, {"message": "Planta ist nicht verbunden"}
    return 200, result


def collect(p, body):
    result = collect_for_user(p["userId"], nightly=False)
    if result is None:
        return 404, {"message": "User not found"}
    return 202, result


# ---------- Siri-Kurzbefehl ----------

MONTHS = {
    "januar": 1,
    "jänner": 1,
    "februar": 2,
    "märz": 3,
    "april": 4,
    "mai": 5,
    "juni": 6,
    "juli": 7,
    "august": 8,
    "september": 9,
    "oktober": 10,
    "november": 11,
    "dezember": 12,
}


def split_kontext(text):
    """„Arbeit …“, „Arbeit: …“ oder „a: …“ vorn macht eine Arbeitsaufgabe daraus."""
    lower = text.lower()
    if lower.startswith("a:"):
        return "arbeit", text[2:].strip()
    if lower.startswith("arbeit") and (len(text) == 6 or not text[6].isalnum()):
        return "arbeit", text[6:].lstrip(" \t:,.-").strip()
    return "privat", text


def parse_deadline(text, today_date):
    """'Steuer bis Freitag' -> ('Steuer', Datum). Wie parseDeadline im Frontend, plus Monatsnamen."""
    # Letztes " bis " trennt Name und Termin, ohne Regex mit Backtracking
    cut = text.lower().rfind(" bis ")
    if cut <= 0 or not text[:cut].strip() or not text[cut + 5 :].strip():
        return text, None
    name, when = text[:cut].strip(), text[cut + 5 :].strip().lower().rstrip(".")
    for prefix in ("zum ", "zur ", "am "):
        when = when.removeprefix(prefix).strip()
    d = None
    if when == "heute":
        d = today_date
    elif when == "morgen":
        d = today_date + timedelta(days=1)
    elif when == "übermorgen":
        d = today_date + timedelta(days=2)
    elif re.fullmatch(r"[a-zäöü]+", when) and when[:2] in WEEKDAYS:
        d = today_date + timedelta(days=(WEEKDAYS[when[:2]] - today_date.weekday()) % 7)
    else:
        dm = re.fullmatch(r"(\d{1,2})\.\s*(\d{1,2}|[a-zäöü]+)\.?\s*(\d{2}|\d{4})?", when)
        if dm:
            month = int(dm.group(2)) if dm.group(2).isdigit() else MONTHS.get(dm.group(2))
            year = dm.group(3)
            try:
                if month:
                    y = int(year if not year or len(year) == 4 else "20" + year) if year else today_date.year
                    d = date(y, month, int(dm.group(1)))
                    if not year and d < today_date:
                        d = date(y + 1, month, int(dm.group(1)))
            except ValueError:
                d = None
    if d is None:
        return text, None
    return name, d


def hash_key(key):
    return hashlib.sha256(key.encode()).hexdigest()


def create_quick_key(p, body):
    """Erzeugt einen neuen Schlüssel für den Kurzbefehl, der alte wird ungültig. Nur der Hash wird gespeichert."""
    key = secrets.token_urlsafe(24)
    table.update_item(
        Key={"PK": f"USER#{p['userId']}", "SK": "PROFILE"},
        UpdateExpression="SET quick_key_hash = :h",
        ExpressionAttributeValues={":h": hash_key(key)},
        ConditionExpression="attribute_exists(PK)",
    )
    _KEY_CACHE.clear()
    return 201, {"key": key}


_KEY_CACHE = {}


def user_from_quick_key(key):
    if not key:
        return None
    h = hash_key(key)
    if h not in _KEY_CACHE:
        profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
        match = next((i for i in profiles if secrets.compare_digest(i.get("quick_key_hash", ""), h)), None)
        _KEY_CACHE[h] = match["PK"].removeprefix("USER#") if match else None
    return _KEY_CACHE[h]


def normalize(text):
    text = text.lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        text = text.replace(a, b)
    return " ".join(re.findall(r"[a-z0-9]+", text))


def best_match(query, candidates):
    """Sucht den Namen, der am besten zum Gesprochenen passt. Gibt (Treffer, Zweitbester) zurück."""
    q = normalize(query)
    if not q:
        return None, None
    scored = []
    for c in candidates:
        n = normalize(c["name"])
        score = difflib.SequenceMatcher(None, q, n).ratio()
        if q == n:
            score = 2
        elif q in n or n in q:
            score = max(score, 0.85)
        elif set(q.split()) <= set(n.split()):
            score = max(score, 0.8)
        scored.append((score, c))
    scored.sort(key=lambda x: -x[0])
    good = [c for score, c in scored if score >= 0.6]
    if not good:
        return None, None
    top = scored[0]
    runner = scored[1] if len(scored) > 1 and scored[1][0] >= 0.6 and top[0] - scored[1][0] < 0.05 else None
    return top[1], (runner[1] if runner else None)


def join_names(names):
    names = list(names)
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " und " + names[-1]


def open_today(tasks):
    return sorted(
        [t for t in tasks if t.get("today") == 1 and visible_today(t)],
        key=lambda t: (int(t.get("priority") or NO_VALUE), t.get("ordnung", NO_VALUE)),
    )


def say_open(tasks, prefix=""):
    rest = open_today(tasks)
    if not rest:
        return prefix + "Heute ist alles erledigt."
    names = [t["name"] for t in rest]
    if len(names) == 1:
        return prefix + f"Noch eine Aufgabe: {names[0]}."
    return prefix + f"Noch {len(names)}: {join_names(names)}."


DONE_WORDS = r"\b(erledigt|fertig|gemacht|abhaken|abgehakt|hake|ab|ist|sind|habe|hab|ich|die|der|das|den)\b"
LIST_PATTERN = (
    r"(?:^(?:was|welche|wie ?viel|liste|zeig|sag)\b)|(?:\bsteht\b.*\ban\b)|(?:noch offen)|(?:noch zu tun)|(?:ansteht)"
)
DONE_PATTERN = r"(?:\b(?:erledigt|fertig|gemacht|abhaken|abgehakt)\b)|(?:^hake\b)"
TODAY_PATTERN = r"\b(auf heute|heute|hinzufuegen|hinzu|dazu)\b"


def quick_add(event):
    """POST /quick vom Kurzbefehl. Versteht vier Arten von Sätzen und antwortet mit Text für Siri:

    - "Was steht heute an?"        -> offene private Aufgaben von heute
    - "Küche saugen erledigt"      -> hakt die passende Aufgabe ab
    - "Einkaufen" / "Einkaufen heute" -> passender Evergreen kommt auf heute
    - alles andere                 -> einmalige Aufgabe, optional mit "bis ..."
    """
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    user_id = user_from_quick_key(headers.get("x-quarto-key"))
    if user_id is None:
        return 403, "Schlüssel ungültig. Erzeuge in Quarto unter Konto einen neuen."
    try:
        body = json.loads(event.get("body") or "{}")
    except ValueError:
        body = {"text": event.get("body") or ""}
    text = str(body.get("text") or "").strip().rstrip(".!? ")
    if not text:
        return 400, "Ich habe nichts verstanden."
    plain = normalize(text)
    tasks = push.ohne_auszeit(query_all(f"USER#{user_id}"))

    # Was steht an?
    if re.search(LIST_PATTERN, plain):
        return 200, say_open(tasks)

    # Abhaken
    if re.search(DONE_PATTERN, plain):
        query = re.sub(r"\s+", " ", re.sub(DONE_WORDS, " ", plain)).strip()
        candidates = open_today(tasks) + [
            t for t in tasks if t.get("long_term") and t.get("today") != 1 and visible_today(t)
        ]
        match, other = best_match(query, candidates)
        if match is None:
            return 200, "Dazu finde ich nichts. " + say_open(tasks)
        if other is not None:
            return 200, f"Meinst du {match['name']} oder {other['name']}? Sag es bitte genauer."
        set_done({"userId": user_id, "taskId": match["id"]}, {})
        remaining = [t for t in tasks if t["id"] != match["id"]]
        return 200, say_open(remaining, prefix=f"{match['name']} ist erledigt. ")

    # Evergreen auf heute
    evergreens = [t for t in tasks if t.get("evergreen")]
    query = re.sub(r"\s+", " ", re.sub(TODAY_PATTERN, " ", plain)).strip()
    match, _ = best_match(query, evergreens) if evergreens else (None, None)
    wants_today = bool(re.search(TODAY_PATTERN, plain))
    if match is not None and (wants_today or normalize(match["name"]) == query):
        if any(t.get("today") == 1 and normalize(t["name"]) == normalize(match["name"]) for t in tasks):
            return 200, f"{match['name']} steht schon auf heute."
        create_task({}, evergreen_copy(user_id, match))
        return 201, f"{match['name']} steht jetzt auf heute."

    # Sonst: einmalige Aufgabe
    kontext = "privat"
    kontext, text = split_kontext(text)
    if not text:
        return 400, "Ich habe nichts verstanden."
    name, deadline = parse_deadline(text, today())
    name = name[:1].upper() + name[1:]
    task_id = uuid.uuid4().hex
    item = {
        **key(user_id, task_id),
        "id": task_id,
        "name": name,
        "kontext": kontext,
        "long_term": True,
        "spontan": False,
        "today": 0,
        "ordnung": max((i.get("ordnung", 0) for i in tasks), default=0) + 1000,
    }
    if deadline:
        item["deadline"] = deadline.isoformat()
        # Fälliges sofort auf Heute, wie in der App und im Nachtlauf
        if deadline <= today() and visible_today(item):
            item["today"] = 1
    table.put_item(Item=item)
    if item["today"]:
        return 201, f"{name} steht auf heute."
    where = "Arbeit" if kontext == "arbeit" else "Einmalig"
    when = f", bis {deadline.day}.{deadline.month}." if deadline else "."
    return 201, f"{name} steht unter {where}{when}"


def evergreen_copy(user_id, ev):
    """Spontane Kopie eines Evergreens für heute, mit Kontext und offenen Unteraufgaben."""
    return {
        "user_id": user_id,
        "name": ev["name"],
        "spontan": True,
        "kontext": ev.get("kontext", "privat"),
        "subtasks": [{**s, "done": False} for s in ev.get("subtasks") or []],
        **({"tageszeit": ev["tageszeit"]} if ev.get("tageszeit") in TAGESZEITEN else {}),
    }


def op_id(body):
    """Kennung einer Änderung aus der Offline-Warteschlange der App. Kommt sie doppelt, passiert nichts doppelt."""
    op = body.get("op") if isinstance(body, dict) else None
    return op if isinstance(op, str) and re.fullmatch(r"[a-f0-9]{32}", op) else None


def create_task(p, body):
    user_id = str(body.get("user_id") or body.get("userId") or "")
    profile = get_profile(user_id)
    if profile is None:
        return 404, {"message": "User not found"}
    data = parse(body)
    if not data.get("name"):
        return 400, {"message": "name is required"}
    existing = [i for i in query_all(f"USER#{user_id}") if i["SK"].startswith("TASK#")]
    op = op_id(body)
    again = next((i for i in existing if op and i.get("op") == op), None)
    if again is not None:
        return 201, {"message": "Task created successfully", "task": to_dto(again, user_id, profile)}
    max_order = max((i.get("ordnung", 0) for i in existing), default=0)
    task_id = uuid.uuid4().hex
    item = {"today": 0, "spontan": False, "long_term": False, **data, **key(user_id, task_id), "id": task_id, "op": op}
    if item["spontan"]:
        item["today"] = 1
    if item.get("ordnung") is None:
        on_today = [i for i in existing if i.get("today") == 1 and not i.get("evergreen")]
        item["ordnung"] = Decimal(str(slot(on_today, group(item)) if item["today"] == 1 else max_order + 1000))
    item = {k: v for k, v in item.items() if v is not None}
    table.put_item(Item=item)
    return 201, {"message": "Task created successfully", "task": to_dto(item, user_id, profile)}


def get_task(p, body):
    item = get_item(p["userId"], p["taskId"])
    if item is None:
        return 404, {"message": "Task not found"}
    return 200, to_dto(item, p["userId"], get_profile(p["userId"]))


def update_task(p, body):
    item = get_item(p["userId"], p["taskId"])
    if item is None:
        return 404, {"message": "Task not found"}
    sub = body.get("subtaskDone")
    if isinstance(sub, dict):
        # Nur diesen einen Haken setzen: ein veralteter Stand am Gerät würde sonst die ganze Liste überschreiben
        item["subtasks"] = [
            {**s, "done": bool(sub.get("done"))} if s.get("id") == str(sub.get("id")) else s
            for s in item.get("subtasks") or []
        ]
    item.update(parse(body))
    if body.get("inaktiv") is True:
        item["today"] = 0
    elif body.get("inaktiv") is False:
        # Wieder eingeschaltet: ein abgelaufener Termin zählt ab heute, sonst wäre sie sofort lange überfällig
        item["due_date"] = max(item.get("due_date") or "", today().isoformat())
    item = {k: v for k, v in item.items() if v is not None}
    table.put_item(Item=item)
    return 200, to_dto(item, p["userId"], get_profile(p["userId"]))


def delete_task(p, body):
    table.delete_item(Key=key(p["userId"], p["taskId"]))
    return 200, {"message": "Task deleted successfully"}


def count_done(user_id, item, vorzeichen=1):
    """Zählt erledigte private Minuten für den Fortschrittsbalken, pro Tag neu. Mit -1 wieder abgezogen."""
    minutes = int(item.get("duration") or 0)
    if minutes <= 0 or item.get("kontext", "privat") != "privat" or item.get("long_term"):
        return
    prof = get_profile(user_id) or {}
    day = today().isoformat()
    done = int(prof.get("done_minutes", 0)) if prof.get("done_date") == day else 0
    table.update_item(
        Key={"PK": f"USER#{user_id}", "SK": "PROFILE"},
        UpdateExpression="SET done_minutes = :m, done_date = :d",
        ExpressionAttributeValues={":m": max(0, done + vorzeichen * minutes), ":d": day},
    )


def record_done(user_id, item):
    """Merkt sich, was heute erledigt wurde, für die durchgestrichenen Zeilen und den Balken in Heute.
    Der Collector räumt ältere Einträge nachts weg."""
    day = today().isoformat()
    table.put_item(
        Item={
            "PK": f"USER#{user_id}",
            "SK": f"DONE#{day}#{item['id']}",
            "task_id": str(item["id"]),
            "name": item.get("name", ""),
            "kontext": item.get("kontext", "privat"),
            "done_at": datetime.now(ZoneInfo("Europe/Berlin")).isoformat(),
            # Stand vor dem Abhaken, damit man es den ganzen Tag zurücknehmen kann
            "task": item,
        }
    )


def wieder_offen(user_id, eintrag):
    """Aufgabe, wie sie vor dem Abhaken war, wieder auf Heute. None bei Planta: Dort ist das Gießen schon gemeldet."""
    jetzt = get_item(user_id, eintrag["task_id"])
    # Einträge aus der Zeit vor diesem Feld (nur am 01.01.2027) kennen Name und Kontext, mehr nicht
    vorher = eintrag.get("task") or {
        **(jetzt or {**key(user_id, eintrag["task_id"]), "id": eintrag["task_id"], "long_term": True}),
        "name": eintrag["name"],
        "kontext": eintrag["kontext"],
        "due_date": today().isoformat() if jetzt else None,
    }
    if vorher.get("planta_key"):
        return None
    # Bei Serien nur zurückdrehen, was das Abhaken geändert hat, sonst gingen spätere Änderungen verloren
    felder = {k: vorher.get(k) for k in ("due_date", "zuletzt", "subtasks")}
    return {k: v for k, v in {**(jetzt or vorher), **felder, "today": 1}.items() if v is not None}


def done_today(p, body):
    """Heute Erledigtes in der Reihenfolge des Abhakens, Arbeit nur werktags wie in Heute."""
    user_id = p["userId"]
    prefix = f"DONE#{today().isoformat()}#"
    items = [i for i in query_all(f"USER#{user_id}") if i["SK"].startswith(prefix) and visible_today(i)]
    items.sort(key=lambda i: i.get("done_at", ""))
    profile = get_profile(user_id)
    result = []
    for i in items:
        offen = wieder_offen(user_id, i)
        result.append(
            {
                "id": i["task_id"],
                "name": i["name"],
                "kontext": i.get("kontext", "privat"),
                "task": to_dto(offen, user_id, profile) if offen else None,
            }
        )
    return 200, result


def undo_done(user_id, task_id):
    """Nimmt ein Abhaken von heute zurück. Ein zweiter Versuch findet den Eintrag nicht mehr und ändert nichts."""
    done_key = {"PK": f"USER#{user_id}", "SK": f"DONE#{today().isoformat()}#{task_id}"}
    eintrag = table.get_item(Key=done_key).get("Item")
    offen = eintrag and wieder_offen(user_id, eintrag)
    if not offen:
        return 404, {"message": "Nothing to undo"}
    table.put_item(Item=offen)
    count_done(user_id, offen, -1)
    table.delete_item(Key=done_key)
    return 202, {"message": "Task reopened successfully"}


def set_done(p, body):
    if isinstance(body, dict) and body.get("undone") is True:
        return undo_done(p["userId"], p["taskId"])
    item = get_item(p["userId"], p["taskId"])
    if item is None:
        return 404, {"message": "Task not found"}
    op = op_id(body)
    if op and item.get("last_op") == op:
        return 202, {"message": "Task set to done successfully"}
    # „Am Vortag erledigt“: Serie rechnet ab gestern, Balken und Erledigt-Liste von heute bleiben unberührt
    yesterday = isinstance(body, dict) and body.get("yesterday") is True
    day = today() - timedelta(days=1) if yesterday else today()
    if not yesterday:
        count_done(p["userId"], item)
        record_done(p["userId"], item)
    if item.get("planta_key"):
        try:
            planta.complete(p["userId"], item)
        except Exception as e:
            # Die Aufgabe kommt beim nächsten Abgleich wieder, wenn Planta sie noch für fällig hält
            print(f"Planta abhaken fehlgeschlagen: {e}")
        table.delete_item(Key=key(p["userId"], p["taskId"]))
        return 202, {"message": "Task set to done successfully"}
    nxt = None if item.get("spontan") else next_due(item, day)
    if nxt is None:
        table.delete_item(Key=key(p["userId"], p["taskId"]))
    else:
        # Wiederkehrend: nächste Fälligkeit setzen und alle Unteraufgaben zurücksetzen
        expr = "SET due_date = :d, today = :z, zuletzt = :e"
        values = {":d": nxt.isoformat(), ":z": 0, ":e": day.isoformat()}
        if op:
            expr += ", last_op = :op"
            values[":op"] = op
        if item.get("subtasks"):
            expr += ", subtasks = :s"
            values[":s"] = [{**s, "done": False} for s in item["subtasks"]]
        table.update_item(
            Key=key(p["userId"], p["taskId"]),
            UpdateExpression=expr,
            ExpressionAttributeValues=values,
        )
    return 202, {"message": "Task set to done successfully"}


def toggle_today(p, body):
    item = get_item(p["userId"], p["taskId"])
    if item is None:
        return 404, {"message": "Task not found"}
    # Mit {"today": 0/1} gibt die App das Ziel vor, dann ändert ein wiederholter Versuch nichts mehr
    target = body.get("today") if isinstance(body, dict) else None
    new = int(target) if target in (0, 1) else (0 if item.get("today") == 1 else 1)
    if target in (0, 1) and item.get("today", 0) == new:
        return 202, {"message": f"Task today set to {new} successfully"}
    expr, values = "SET today = :v", {":v": new}
    if new == 1:
        # Auf heute geholt: ans Ende der eigenen Gruppe, Einmaliges also ganz unten
        tasks = [i for i in query_all(f"USER#{p['userId']}") if i["SK"].startswith("TASK#")]
        on_today = [t for t in tasks if t.get("today") == 1 and not t.get("evergreen")]
        expr, values[":o"] = expr + ", ordnung = :o", Decimal(str(slot(on_today, group(item))))
    table.update_item(Key=key(p["userId"], p["taskId"]), UpdateExpression=expr, ExpressionAttributeValues=values)
    return 202, {"message": f"Task today set to {new} successfully"}


def shift(days):
    def handler(p, body):
        if get_item(p["userId"], p["taskId"]) is None:
            return 404, {"message": "Task not found"}
        table.update_item(
            Key=key(p["userId"], p["taskId"]),
            UpdateExpression="SET due_date = :d, today = :z",
            ExpressionAttributeValues={":d": (today() + timedelta(days=days)).isoformat(), ":z": 0},
        )
        return 202, {"message": f"Task moved by {days} days"}

    return handler


def get_profile_route(p, body):
    prof = get_profile(p["userId"])
    if prof is None:
        return 404, {"message": "User not found"}
    base = int(prof.get("default_duration", 15))
    maximum = int(prof.get("max_duration", 30))
    return 200, {
        "name": prof["name"],
        "dailyLimit": base,
        "maxLimit": maximum,
        "budgetToday": min(maximum, max(base, int(prof.get("budget", base)))),
        "doneToday": int(prof.get("done_minutes", 0)) if prof.get("done_date") == today().isoformat() else 0,
        "vacationFrom": prof.get("vacation_from"),
        "vacationTo": prof.get("vacation_to"),
        "travelFrom": prof.get("travel_from"),
        "travelTo": prof.get("travel_to"),
        "abendAb": prof.get("abend_ab") or push.ABEND_AB,
        "ort": prof.get("ort"),
        "plantaConnected": planta.is_connected(p["userId"]),
    }


def ort_item(ort):
    """Zwei Nachkommastellen (rund 1 km) reichen fürs Wetter und verraten keine Adresse."""
    if ort is None:
        return None
    name, lat, lon = ort["name"], float(ort["lat"]), float(ort["lon"])
    if not (isinstance(name, str) and 0 < len(name) <= 200 and abs(lat) <= 90 and abs(lon) <= 180):
        raise ValueError("Ort ungültig")
    return {"name": name, "lat": Decimal(f"{lat:.2f}"), "lon": Decimal(f"{lon:.2f}")}


def put_profile_route(p, body):
    try:
        daily = int(body.get("dailyLimit"))
        maximum = int(body.get("maxLimit"))
    except (TypeError, ValueError):
        return 400, {"message": "Zeitlimits müssen Zahlen sein"}
    if not (1 <= daily <= 240 and daily <= maximum <= 240):
        return 400, {"message": "Limits zwischen 1 und 240, Maximum mindestens so groß wie das tägliche Limit"}

    expr = "SET default_duration = :d, max_duration = :m"
    values = {":d": daily, ":m": maximum}
    # Abend-Uhrzeit: volle Viertelstunde, weil die Mitteilungen im 15-Minuten-Takt laufen
    abend = body.get("abendAb")
    if abend is not None:
        if not (isinstance(abend, str) and re.fullmatch(r"(0[2-9]|1\d|2[0-3]):(00|15|30|45)", abend)):
            return 400, {"message": "Abend-Uhrzeit als volle Viertelstunde zwischen 02:00 und 23:45"}
        expr = expr.replace("SET ", "SET abend_ab = :ab, ", 1)
        values[":ab"] = abend
    # Ort für das Wetter in „Morgen planen“, null löscht ihn. Alte App-Stände schicken ihn nicht mit.
    if "ort" in body:
        try:
            values[":ort"] = ort_item(body["ort"])
        except (TypeError, KeyError, ValueError):
            return 400, {"message": "Ort ungültig"}
        expr = expr.replace("SET ", "SET ort = :ort, ", 1)
    table.update_item(
        Key={"PK": f"USER#{p['userId']}", "SK": "PROFILE"},
        UpdateExpression=expr,
        ExpressionAttributeValues=values,
        ConditionExpression="attribute_exists(PK)",
    )
    return get_profile_route(p, body)


def auszeit_put(p, body):
    """Urlaub („vacation“) und Verreist („travel“): {"von", "bis"} setzt, null beendet, was fehlt, bleibt.
    `zuhause` setzt je Aufgabe, ob sie nur zu Hause geht."""
    user_id = p["userId"]
    pk = f"USER#{user_id}"
    items = query_all(pk)
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None:
        return 404, {"message": "User not found"}
    zeiten = {art: body[art] for art in AUSZEITEN if art in body}
    for zeit in zeiten.values():
        if zeit is None:
            continue
        try:
            if date.fromisoformat(zeit["von"]) > date.fromisoformat(zeit["bis"]):
                return 400, {"message": "Das Ende liegt vor dem Start"}
            if len(zeit["von"]) != 10 or len(zeit["bis"]) != 10:
                raise ValueError
        except (KeyError, TypeError, ValueError):
            return 400, {"message": "Start und Ende als Datum JJJJ-MM-TT"}
    zuhause = body.get("zuhause") or {}
    if not isinstance(zuhause, dict):
        return 400, {"message": "zuhause muss ein Objekt sein"}

    tasks = [i for i in items if i["SK"].startswith("TASK#")]
    for t in tasks:
        if t["id"] in zuhause:
            t["zuhause"] = bool(zuhause[t["id"]])
            table.update_item(
                Key=key(user_id, t["id"]),
                UpdateExpression="SET zuhause = :z",
                ExpressionAttributeValues={":z": t["zuhause"]},
            )
    gestern = (today() - timedelta(days=1)).isoformat()
    for art, zeit in zeiten.items():
        von = profile.get(f"{art}_from")
        if zeit:
            table.update_item(
                Key={"PK": pk, "SK": "PROFILE"},
                UpdateExpression=f"SET {art}_from = :v, {art}_to = :b",
                ExpressionAttributeValues={":v": zeit["von"], ":b": zeit["bis"]},
            )
        elif von and von <= gestern:
            # Früher zurück: um die wirklich freien Tage verschieben
            auszeit_beenden(pk, tasks, art, von, min(profile[f"{art}_to"], gestern))
        else:
            table.update_item(Key={"PK": pk, "SK": "PROFILE"}, UpdateExpression=f"REMOVE {art}_from, {art}_to")
    return get_profile_route(p, body)


_LOGIN_CACHE = {}


def claims_of(event):
    return ((((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt") or {}).get("claims")) or {}


def user_id_for(login):
    """Profil zum Login-Namen, Groß- und Kleinschreibung egal. Pro Lambda-Instanz gecacht."""
    login = (login or "").lower()
    if not login:
        return None
    if _LOGIN_CACHE.get(login) is None:
        profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
        match = next((i for i in profiles if i["name"].lower() == login), None)
        _LOGIN_CACHE[login] = match["PK"].removeprefix("USER#") if match else None
    return _LOGIN_CACHE[login]


def create_profile(login, gruppen):
    """Eigenes Profil für ein Konto mit Rolle, beim ersten Aufruf. Braucht es etwa für die Geschenk-Sichtbarkeit."""
    uid = uuid.uuid4().hex
    table.put_item(
        Item={"PK": f"USER#{uid}", "SK": "PROFILE", "name": login.capitalize(), "rolle": " ".join(gruppen)},
        ConditionExpression="attribute_not_exists(PK)",
    )
    _LOGIN_CACHE[login] = uid
    return uid


def user_from_token(event):
    claims = claims_of(event)
    login = (claims.get("cognito:username") or "").lower()
    if not login:
        return None, None
    uid = user_id_for(login)
    gruppen = rechte.gruppen(claims)
    if uid is None and gruppen:
        uid = create_profile(login, gruppen)
    return login, uid


# Bereich je Route (rollen.json). Was hier fehlt, zählt als To-Do: Neue Routen sind für Rollen erst einmal gesperrt.
# None heißt: jedes angemeldete Konto.
ROUTE_AREAS = {
    "GET /user": None,
    # Mitteilungen auf dem eigenen Gerät braucht jedes Konto
    "GET /push/key": None,
    "POST /user/{userId}/push": None,
    "DELETE /user/{userId}/push": None,
    "POST /user/{userId}/push/test": None,
    "GET /user/{userId}/push/settings": None,
    "PUT /user/{userId}/push/settings": None,
}


def route_area(route_key):
    if route_key in ROUTE_AREAS:
        return ROUTE_AREAS[route_key]
    path = route_key.split(" ", 1)[-1]
    if path.startswith("/media") or "/media" in path:
        return "kino"
    if "/aufbruch" in path:
        return "aufbruch"
    # Anlässe legen To-dos an, deshalb nur mit To-Do-Recht
    if "/geschenke/termine" in path:
        return "todo"
    if "/geschenke" in path:
        return "geschenke"
    if "/dates" in path:
        return "dates"
    if "/kinder" in path:
        return "kinder"
    if "/retro" in path:
        return "retro"
    if "/fitness" in path:
        return "fitness"
    return "todo"


# ---------- Push ----------


def push_key(p, body):
    return 200, {"publicKey": push.vapid_keys()["publicKey"]}


def push_subscribe(p, body):
    sub = body.get("subscription") or {}
    keys = sub.get("keys") or {}
    if not sub.get("endpoint", "").startswith("https://") or not keys.get("p256dh") or not keys.get("auth"):
        return 400, {"message": "Ungültiges Abo"}
    push.save_subscription(p["userId"], sub)
    return 201, {"ok": True}


def push_unsubscribe(p, body):
    if body.get("endpoint"):
        push.delete_subscription(p["userId"], body["endpoint"])
    return 200, {"ok": True}


def redistribute(p, body):
    """Verteilt überfällige private Aufgaben auf die kommenden Tage.

    Pro Tag kommt höchstens so viel dazu, wie das Tageslimit über dem Bedarf frei lässt
    (mindestens 5 Minuten). Die relativ am längsten überfälligen kommen zuerst dran.
    Aufgaben, die heute schon auf der Liste stehen, bleiben, wie sie sind.
    """
    user_id = p["userId"]
    profile = get_profile(user_id)
    if profile is None:
        return 404, {"message": "User not found"}
    now = today()
    tasks = [
        i
        for i in query_all(f"USER#{user_id}")
        if i["SK"].startswith("TASK#") and i.get("kontext", "privat") == "privat" and not i.get("inaktiv")
    ]
    recurring = [t for t in tasks if not t.get("long_term") and not t.get("spontan") and not t.get("evergreen")]
    demand = sum(int(t.get("duration") or 0) / interval_days(t) for t in recurring if interval_days(t))
    spare = max(5, int(profile.get("default_duration", 15)) - demand)

    overdue = [t for t in recurring if t.get("due_date") and t["due_date"] < now.isoformat() and t.get("today") != 1]
    overdue.sort(key=lambda t: -(now - date.fromisoformat(t["due_date"])).days / (interval_days(t) or 7))

    load = {}
    last = now
    for t in overdue:
        minutes = int(t.get("duration") or 0)
        day = 1
        # Erster Tag, an dem die Aufgabe noch in den freien Platz passt; zu große bekommen einen Tag für sich
        while not (load.get(day, 0) + minutes <= spare or load.get(day, 0) == 0):
            day += 1
        load[day] = load.get(day, 0) + minutes
        due = now + timedelta(days=day)
        last = max(last, due)
        table.update_item(
            Key=key(user_id, t["id"]),
            UpdateExpression="SET due_date = :d",
            ExpressionAttributeValues={":d": due.isoformat()},
        )
    return 200, {"moved": len(overdue), "until": last.isoformat() if overdue else None}


# partner_push heißt noch so, weil der Schalter früher alle Aktionen des anderen umfasste
PUSH_SCHALTER = {"todo": "push_todo", "einkauf": "partner_push", "freizeit": "push_freizeit"}


def push_settings_get(p, body):
    """Schalter je Bereich, Uhrzeit am Morgen und der Name des anderen für die Beschriftung."""
    prof = get_profile(p["userId"]) or {}
    others = [n for uid, n in media.profile_names().items() if uid != p["userId"]]
    return 200, {
        **{k: bool(prof.get(feld, True)) for k, feld in PUSH_SCHALTER.items()},
        "morgens": push.morgens_um(prof),
        "name": " und ".join(n[:1].upper() + n[1:] for n in others),
    }


def push_settings_put(p, body):
    """Ändert nur, was mitkommt."""
    werte = {feld: body[k] for k, feld in PUSH_SCHALTER.items() if k in body}
    if not all(isinstance(w, bool) for w in werte.values()):
        return 400, {"message": "Schalter müssen true oder false sein"}
    if "morgens" in body:
        # Volle Viertelstunde, weil die Mitteilungen im 15-Minuten-Takt laufen
        if not re.fullmatch(r"([01]\d|2[0-3]):(00|15|30|45)", str(body["morgens"])):
            return 400, {"message": "Uhrzeit als volle Viertelstunde"}
        werte["morgens_um"] = body["morgens"]
    if not werte:
        return 400, {"message": "Nichts zu ändern"}
    table.update_item(
        Key={"PK": f"USER#{p['userId']}", "SK": "PROFILE"},
        UpdateExpression="SET " + ", ".join(f"{feld} = :{feld}" for feld in werte),
        ExpressionAttributeValues={f":{feld}": w for feld, w in werte.items()},
        ConditionExpression="attribute_exists(PK)",
    )
    return push_settings_get(p, body)


def push_test(p, body):
    message = {"title": "Test: Mitteilungen klappen", "body": "", "url": push.APP_URL}
    return 200, {"sent": push.send_to_user(p["userId"], message)}


# ---------- Kino & TV ----------


def media_search(p, body):
    q = (p.get("q") or "").strip()
    return 200, media.search(q) if len(q) >= 2 else []


def media_seasons(p, body):
    return 200, media.tv_seasons(int(p["tmdbId"]))


def media_list(p, body):
    if p["userId"] == user_id_for(os.environ.get("HAUSHALT_USER", "")):
        media.migrate(p["userId"], user_id_for("judith"))
    return 200, media.list_media(p["userId"])


def media_add(p, body):
    kind = body.get("type")
    if kind not in ("movie", "tv") or not body.get("tmdbId"):
        return 400, {"message": "type movie oder tv und tmdbId nötig"}
    info = media.fetch_info(kind, int(body["tmdbId"]), body.get("season"))
    if kind == "tv" and info.get("season") is None:
        return 400, {"message": "Die Serie hat noch keine Staffel"}
    if media.exists(p["userId"], kind, int(body["tmdbId"]), info.get("season")):
        return 409, {"message": "Steht schon auf einer Liste"}
    owner = media.SHARED if body.get("shared") else p["userId"]
    item = media.store(owner, kind, int(body["tmdbId"]), info)
    if owner == media.SHARED:
        news_media(p, item)
    return 201, media.to_dto(item, p["userId"])


def media_watched(p, body):
    item = media.find(p["userId"], p["mediaId"])
    if item is None:
        return 404, {"message": "Nicht gefunden"}
    return 200, media.to_dto(media.toggle_watched(p["userId"], item), p["userId"])


def media_update(p, body):
    item = media.find(p["userId"], p["mediaId"])
    if item is None:
        return 404, {"message": "Nicht gefunden"}
    before = item["PK"]
    try:
        item = media.update(p["userId"], item, body)
    except ValueError as e:
        return 400, {"message": str(e)}
    if item["PK"] != before:
        if item["PK"] == media.pk(media.SHARED):
            news_media(p, item)
        else:
            push.remove_news("media", item["SK"].removeprefix("MEDIA#"))
    return 200, media.to_dto(item, p["userId"], media.profile_names())


def media_delete(p, body):
    item = media.find(p["userId"], p["mediaId"])
    if item:
        table.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})
        push.remove_news("media", item["SK"].removeprefix("MEDIA#"))
    return 204, {}


def news_media(p, item):
    name = media.label(item)
    push.add_news(p["user_name"], "media", item["SK"].removeprefix("MEDIA#"), name)


def aufbruch_get(p, body):
    vorlage = aufbruch.suggestions(aufbruch.get_vorlage(p["userId"]))
    return 200, {"plan": aufbruch.get_plan(p["userId"], today().isoformat()), **vorlage}


def aufbruch_put(p, body):
    plan, error = aufbruch.clean_plan(body)
    if error:
        return 400, {"message": error}
    aufbruch.save_plan(p["userId"], plan)
    return 200, {"plan": plan}


def aufbruch_delete(p, body):
    aufbruch.delete_plan(p["userId"])
    return 200, {"ok": True}


def aufbruch_steps(p, body):
    return 200, {"steps": aufbruch.save_steps(p["userId"], body.get("steps"))}


def tickets_get(p, body):
    return 200, {"tickets": tickets.load(p["userId"])}


def tickets_add(p, body):
    try:
        return 201, tickets.create(p["userId"], body)
    except ValueError as e:
        return 400, {"message": str(e)}


def tickets_put(p, body):
    old = tickets.find(p["userId"], p["ticketId"])
    if old is None:
        return 404, {"message": "Nicht gefunden"}
    try:
        return 200, tickets.update(p["userId"], old, body)
    except ValueError as e:
        return 400, {"message": str(e)}


def tickets_delete(p, body):
    tickets.delete(p["userId"], p["ticketId"])
    return 200, {"message": "Gelöscht"}


def gluecksmomente_get(p, body):
    return 200, gluecksmomente.load(p["userId"])


def gluecksmomente_put(p, body):
    try:
        return 200, gluecksmomente.save(p["userId"], p["datum"], body)
    except ValueError as e:
        return 400, {"message": str(e)}


def tagebuch_get(p, body):
    return 200, tagebuch.load(p["userId"])


def tagebuch_put(p, body):
    try:
        return 200, tagebuch.save(p["userId"], p["datum"], body)
    except ValueError as e:
        return 400, {"message": str(e)}


def tagebuch_schalten(p, body):
    return 200, tagebuch.schalten(p["userId"], bool(body.get("aus")))


def bauchtagebuch_get(p, body):
    return 200, bauchtagebuch.load(p["userId"])


def bauchtagebuch_put(p, body):
    try:
        return 200, bauchtagebuch.save(p["userId"], p["datum"], body)
    except ValueError as e:
        return 400, {"message": str(e)}


def bauchtagebuch_aendern(p, body):
    """Plan speichern (`plan`), Wechsel abhaken (`wechsel`) oder tägliches To-do schalten (`aus`)."""
    try:
        if "plan" in body:
            return 200, bauchtagebuch.plan_speichern(p["userId"], body["plan"])
        if "wechsel" in body:
            return 200, bauchtagebuch.wechsel_erledigt(p["userId"], body["wechsel"])
        return 200, bauchtagebuch.schalten(p["userId"], bool(body.get("aus")))
    except ValueError as e:
        return 400, {"message": str(e)}


def morgen_dto(user_id, s):
    profile = get_profile(user_id)
    return {**s, **{k: [to_dto(t, user_id, profile) for t in s[k]] for k in ("aufgaben", "evergreens")}}


def morgen_get(p, body):
    return 200, morgen_dto(p["userId"], morgen.load(p["userId"]))


def morgen_put(p, body):
    try:
        return 200, morgen_dto(p["userId"], morgen.save(p["userId"], body))
    except ValueError as e:
        return 400, {"message": str(e)}


def termine_get(p, body):
    """Google-Termine von morgen oder heute. Die Kalender gehören dem Hauptkonto, andere bekommen nichts."""
    if p["userId"] != user_id_for(os.environ.get("HAUSHALT_USER", "")):
        return 200, {"termine": [], "fehler": False}
    return 200, kalender.termine(today() if p.get("tag") == "heute" else morgen.morgen())


def dates_stand():
    return {**dates.load(), "filme": media.offene_filme()}


def dates_get(p, body):
    return 200, dates_stand()


def dates_put(p, body):
    punkt, monat = p["punkt"], body.get("monat")
    try:
        dates.set_punkt(punkt, monat, body.get("erledigt"))
    except ValueError as e:
        return 400, {"message": str(e)}
    if body["erledigt"]:
        push.add_news(p["user_name"], "date", f"{monat}-{punkt}", dates.PUNKTE[punkt])
    else:
        push.remove_news("date", f"{monat}-{punkt}")
    return 200, dates_stand()


def event_save(p, body):
    try:
        eintrag = dates.save_event(body, p.get("eventId"))
    except ValueError as e:
        return 400, {"message": str(e)}
    return (200, eintrag) if eintrag else (404, {"message": "Eintrag nicht gefunden"})


def event_delete(p, body):
    dates.delete_event(p["eventId"])
    return 200, {"message": "Gelöscht"}


def fitness_get(p, body):
    return 200, fitness.load(p["userId"])


def fitness_plan(p, body):
    try:
        fitness.save_plan(p["userId"], body)
    except ValueError as e:
        return 400, {"message": str(e)}
    # Ohne To-Do-Recht gibt es keine Liste, auf der es stehen könnte
    if not p["eingeschraenkt"]:
        fitness.todo_anlegen(p["userId"], today())
    return fitness_get(p, None)


def fitness_training(p, body):
    try:
        neu = fitness.save_training(p["userId"], p["start"], body)
    except ValueError as e:
        return 400, {"message": str(e)}
    if neu and fitness.todo_offen(p["userId"], today()):
        set_done({**p, "taskId": fitness.TODO_ID}, {})
    return fitness_get(p, None)


def fitness_delete(p, body):
    fitness.delete_training(p["userId"], p["start"])
    return fitness_get(p, None)


def retro_get(p, body):
    return 200, retro.load(p["userId"])


def retro_saved(p, save, *args):
    """Speichert und antwortet mit dem neuen Stand."""
    try:
        meldung = save(*args)
    except ValueError as e:
        return 400, {"message": str(e)}
    if meldung:
        push.send_retro_fertig(*meldung)
    return retro_get(p, None)


def retro_antworten(p, body):
    antwort = retro_saved(p, retro.save_antworten, p["userId"], body)
    if antwort[0] == 200 and body.get("fertig") is True:
        set_done({**p, "taskId": retro.todo_id("ausfuellen", body["nr"])}, {})
    return antwort


def retro_gespraech(p, body):
    antwort = retro_saved(p, retro.save_gespraech, body)
    if antwort[0] == 200 and body.get("fertig") is True:
        # Bei allen, egal an wessen Handy. Schon von Hand abgehakt: set_done findet nichts, das ist in Ordnung
        for uid, _ in retro.teilnehmer(bereich="todo"):
            set_done({"userId": uid, "taskId": retro.todo_id("machen", body["nr"])}, {})
    return antwort


def retro_wochen(p, body):
    return retro_saved(p, retro.save_wochen, body.get("wochen"))


def kinder_get(p, body):
    return 200, kinder.load()


def kinder_saved(save, *args):
    try:
        item = save(*args)
    except ValueError as e:
        return 400, {"message": str(e)}
    return (200, item) if item else (404, {"message": "Eintrag nicht gefunden"})


def kind_add(p, body):
    return kinder_saved(kinder.add_kind, body)


def kind_put(p, body):
    return kinder_saved(kinder.update_kind, p["kindId"], body)


def kind_delete(p, body):
    kinder.delete(f"KIND#{p['kindId']}")
    return 200, {"message": "Gelöscht"}


def kontakt_save(p, body):
    return kinder_saved(kinder.save_kontakt, body, p.get("kontaktId"))


def kontakt_delete(p, body):
    kinder.delete(f"KONTAKT#{p['kontaktId']}")
    return 200, {"message": "Gelöscht"}


def geschenke_get(p, body):
    result = geschenke.load(p["userId"], claim=not p.get("eingeschraenkt"))
    if p.get("eingeschraenkt"):
        # Wer vor wem verborgen ist, geht Konten mit Rolle nichts an
        # Anlässe mit Erinnerungs-To-dos sind Sache des Hauptkontos
        result = {
            **result,
            "mitglieder": [],
            "termine": [],
            "personen": [{**x, "hiddenFrom": []} for x in result["personen"]],
        }
    return 200, result


def person_body(p, body):
    """Konten mit Rolle dürfen die Sichtbarkeit nicht ändern, sonst könnten sie verborgene Listen freilegen.
    Geburtstage auch nicht: Anlässe mit Erinnerungs-To-dos sind Sache des Hauptkontos."""
    if p.get("eingeschraenkt"):
        body = {k: v for k, v in body.items() if k not in ("hiddenFrom", "geburtstag")}
    return body


def geschenke_saved(result, status=200):
    item, error = result
    if error:
        return 400, {"message": error}
    if item is None:
        return 404, {"message": "Nicht gefunden"}
    return status, item


def person_add(p, body):
    return geschenke_saved(
        geschenke.save_person(p["userId"], person_body(p, body), claim=not p.get("eingeschraenkt")), 201
    )


def person_put(p, body):
    status, item = geschenke_saved(
        geschenke.save_person(p["userId"], person_body(p, body), p["personId"], claim=not p.get("eingeschraenkt"))
    )
    if status == 200 and item.get("post"):
        geschenke.create_todos(today())  # Versand-To-do sofort, nicht erst nachts
    return status, item


def person_delete(p, body):
    if not geschenke.delete_person(p["userId"], p["personId"]):
        return 404, {"message": "Nicht gefunden"}
    return 200, {"message": "Gelöscht"}


def idee_add(p, body):
    return geschenke_saved(geschenke.save_idea(p["userId"], p["personId"], body), 201)


def idee_put(p, body):
    return geschenke_saved(geschenke.save_idea(p["userId"], p["personId"], body, p["ideaId"]))


def idee_delete(p, body):
    if not geschenke.delete_idea(p["userId"], p["personId"], p["ideaId"]):
        return 404, {"message": "Nicht gefunden"}
    return 200, {"message": "Gelöscht"}


def termin_add(p, body):
    return geschenke_saved(geschenke.save_termin(p["userId"], body), 201)


def termin_put(p, body):
    return geschenke_saved(geschenke.save_termin(p["userId"], body, p["terminId"]))


def termin_delete(p, body):
    geschenke.delete_termin(p["terminId"])
    return 200, {"message": "Gelöscht"}


def bestellungen_get(p, body):
    return 200, bestellungen.load(p["userId"])


def bestellungen_put(p, body):
    try:
        offen = bestellungen.antworten(p["userId"], p["bestellId"], body.get("antwort"))
    except ValueError as e:
        return 400, {"message": str(e)}
    return (200, offen) if offen is not None else (404, {"message": "Bestellung nicht gefunden"})


def bestellmail(event):
    """POST /bestellmail vom Apps Script, ohne Cognito, mit eigenem Schlüssel. Gehört zum Hauptkonto.
    503: später nochmal, 502: liegt vielleicht an dieser Mail."""
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    richtig = bestellungen.schluessel()
    user_id = user_id_for(os.environ.get("HAUSHALT_USER", ""))
    if (
        not richtig
        or not user_id
        or not secrets.compare_digest(headers.get("x-quarto-key", "").encode(), richtig.encode())
    ):
        return 403, {"message": "Forbidden"}
    try:
        return 200, {"bestellung": bestellungen.eingang(user_id, json.loads(event.get("body") or "{}"))}
    except ValueError:
        return 400, {"message": "Mail unvollständig"}
    except bestellungen.NichtGelesenError as e:
        return (503 if e.spaeter else 502), {"message": "Mail nicht gelesen"}


ROUTES = {
    "GET /user/{userId}/bestellungen": bestellungen_get,
    "PUT /user/{userId}/bestellungen/{bestellId}": bestellungen_put,
    "GET /user/{userId}/aufbruch": aufbruch_get,
    "PUT /user/{userId}/aufbruch": aufbruch_put,
    "DELETE /user/{userId}/aufbruch": aufbruch_delete,
    "PUT /user/{userId}/aufbruch/steps": aufbruch_steps,
    "GET /user/{userId}/tickets": tickets_get,
    "POST /user/{userId}/tickets": tickets_add,
    "PUT /user/{userId}/tickets/{ticketId}": tickets_put,
    "DELETE /user/{userId}/tickets/{ticketId}": tickets_delete,
    "GET /user/{userId}/gluecksmomente": gluecksmomente_get,
    "PUT /user/{userId}/gluecksmomente/{datum}": gluecksmomente_put,
    "GET /user/{userId}/tagebuch": tagebuch_get,
    "PUT /user/{userId}/tagebuch": tagebuch_schalten,
    "PUT /user/{userId}/tagebuch/{datum}": tagebuch_put,
    "GET /user/{userId}/bauchtagebuch": bauchtagebuch_get,
    "PUT /user/{userId}/bauchtagebuch": bauchtagebuch_aendern,
    "PUT /user/{userId}/auszeit": auszeit_put,
    "PUT /user/{userId}/bauchtagebuch/{datum}": bauchtagebuch_put,
    "GET /user/{userId}/morgen": morgen_get,
    "PUT /user/{userId}/morgen": morgen_put,
    "GET /user/{userId}/morgen/termine": termine_get,
    "GET /user/{userId}/dates": dates_get,
    "PUT /user/{userId}/dates/punkte/{punkt}": dates_put,
    "POST /user/{userId}/dates/events": event_save,
    "PUT /user/{userId}/dates/events/{eventId}": event_save,
    "DELETE /user/{userId}/dates/events/{eventId}": event_delete,
    "GET /user/{userId}/fitness": fitness_get,
    "PUT /user/{userId}/fitness/plan": fitness_plan,
    "PUT /user/{userId}/fitness/trainings/{start}": fitness_training,
    "DELETE /user/{userId}/fitness/trainings/{start}": fitness_delete,
    "GET /user/{userId}/retro": retro_get,
    "PUT /user/{userId}/retro": retro_wochen,
    "PUT /user/{userId}/retro/antworten": retro_antworten,
    "PUT /user/{userId}/retro/gespraech": retro_gespraech,
    "GET /user/{userId}/kinder": kinder_get,
    "POST /user/{userId}/kinder": kind_add,
    "PUT /user/{userId}/kinder/{kindId}": kind_put,
    "DELETE /user/{userId}/kinder/{kindId}": kind_delete,
    "POST /user/{userId}/kinder/kontakte": kontakt_save,
    "PUT /user/{userId}/kinder/kontakte/{kontaktId}": kontakt_save,
    "DELETE /user/{userId}/kinder/kontakte/{kontaktId}": kontakt_delete,
    "GET /user/{userId}/geschenke": geschenke_get,
    "POST /user/{userId}/geschenke/personen": person_add,
    "PUT /user/{userId}/geschenke/personen/{personId}": person_put,
    "DELETE /user/{userId}/geschenke/personen/{personId}": person_delete,
    "POST /user/{userId}/geschenke/personen/{personId}/ideen": idee_add,
    "PUT /user/{userId}/geschenke/personen/{personId}/ideen/{ideaId}": idee_put,
    "DELETE /user/{userId}/geschenke/personen/{personId}/ideen/{ideaId}": idee_delete,
    "POST /user/{userId}/geschenke/termine": termin_add,
    "PUT /user/{userId}/geschenke/termine/{terminId}": termin_put,
    "DELETE /user/{userId}/geschenke/termine/{terminId}": termin_delete,
    "GET /user": list_users,
    "GET /user/{userId}/profile": get_profile_route,
    "PUT /user/{userId}/profile": put_profile_route,
    "POST /user/{userId}/quick-key": create_quick_key,
    "GET /push/key": push_key,
    "POST /user/{userId}/push": push_subscribe,
    "DELETE /user/{userId}/push": push_unsubscribe,
    "POST /user/{userId}/push/test": push_test,
    "GET /user/{userId}/push/settings": push_settings_get,
    "PUT /user/{userId}/push/settings": push_settings_put,
    "POST /user/{userId}/redistribute": redistribute,
    "GET /media/search": media_search,
    "GET /media/tv/{tmdbId}/seasons": media_seasons,
    "GET /user/{userId}/media": media_list,
    "POST /user/{userId}/media": media_add,
    "PATCH /user/{userId}/media/{mediaId}/watched": media_watched,
    "PUT /user/{userId}/media/{mediaId}": media_update,
    "DELETE /user/{userId}/media/{mediaId}": media_delete,
    "GET /user/{userId}/tasks": list_tasks,
    "GET /user/{userId}/tasks/today": lambda p, b: list_tasks(p, b, mode="today"),
    "GET /user/{userId}/tasks/long": lambda p, b: list_tasks(p, b, mode="long"),
    "PATCH /user/{userId}/tasks/today": collect,
    "POST /user/{userId}/planta": planta_connect,
    "DELETE /user/{userId}/planta": planta_disconnect,
    "POST /user/{userId}/planta/sync": planta_sync,
    "GET /user/{userId}/tasks/replacements": replacements,
    "GET /user/{userId}/tasks/done": done_today,
    "POST /task": create_task,
    "GET /user/{userId}/task/{taskId}": get_task,
    "PUT /user/{userId}/task/{taskId}": update_task,
    "DELETE /user/{userId}/task/{taskId}": delete_task,
    "PATCH /user/{userId}/task/{taskId}/done": set_done,
    "PATCH /user/{userId}/task/{taskId}/today": toggle_today,
    "PATCH /user/{userId}/task/{taskId}/tomorrow": shift(1),
    "PATCH /user/{userId}/task/{taskId}/next-week": shift(7),
}


def lambda_handler(event, context):
    if event.get("routeKey") == "POST /quick":
        try:
            status, text = quick_add(event)
        except Exception as e:
            print(f"Error: {e}")
            status, text = 500, "Das hat nicht geklappt."
        return {"statusCode": status, "headers": {"Content-Type": "text/plain; charset=utf-8"}, "body": text}
    handler = ROUTES.get(event.get("routeKey", ""))
    if event.get("routeKey") == "POST /bestellmail":
        try:
            status, payload = bestellmail(event)
        except Exception as e:
            print(f"Error: {type(e).__name__}")
            status, payload = 500, {"message": "An error occurred"}
    elif handler is None:
        status, payload = 404, {"message": "Route not found"}
    else:
        try:
            body = json.loads(event.get("body") or "{}")
            params = {**(event.get("queryStringParameters") or {}), **(event.get("pathParameters") or {})}
            erlaubt = rechte.bereiche(claims_of(event))
            area = route_area(event["routeKey"])
            login, uid = user_from_token(event)
            if uid is None or params.get("userId", uid) != uid or (area and not rechte.darf(erlaubt, area)):
                status, payload = 403, {"message": "Forbidden"}
            else:
                params["userId"] = uid
                params["eingeschraenkt"] = erlaubt != rechte.ALLE
                params["user_name"] = login
                if isinstance(body, dict):
                    body["user_id"] = uid
                status, payload = handler(params, body)
        except Exception as e:
            print(f"Error: {e}")
            status, payload = 500, {"message": "An error occurred", "error": str(e)}
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload, default=to_json),
    }
