"""Geschenke: Ideen pro Person, für den ganzen Haushalt.

Alles liegt unter einem gemeinsamen Schlüssel (GESCHENKE), damit alle Nutzer dieselbe Liste sehen:
- PERSON#<id>: name, hidden_from (Nutzer-IDs, die die Person nicht sehen, etwa für Geschenke an die Partnerin),
  post (wohnt weiter weg, Geschenk muss verschickt werden), owner (wer sie angelegt hat), privat (nur owner sieht sie)
- IDEE#<personId>#<id>: name, link, notiz, besorgt, verschenkt (Anlass, Jahr, gut = kam gut an) oder nichts
- TERMIN#<id>: wiederkehrender Anlass (name, regel "MM-TT", "ostern" oder "muttertag", personen, owner,
  erstellt, post_erstellt = {personId: Datum} für die Versand-To-dos). Der Geburtstag einer Person ist auch
  ein TERMIN, mit geburtstag = personId
"""

import re
import uuid
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlparse

from boto3.dynamodb.conditions import Attr

from collect_today import query_all, table

PK = "GESCHENKE"
DATE = re.compile(r"^\d{4}(-\d{2}-\d{2})?$")  # Jahr, alte Einträge mit Datum
BAD_LINK = "Der Link sieht nicht wie eine Webadresse aus"
LINK = re.compile(r"^https?://\S+$", re.IGNORECASE)
DEFAULT_ANLAESSE = ["Geburtstag", "Weihnachten", "Jahrestag", "Hochzeit", "Mitbringsel"]


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def text(value, limit):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def members():
    """Alle Nutzer mit Profil, für „Verbergen vor …“."""
    items = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    people = [{"id": i["PK"].removeprefix("USER#"), "name": i["name"]} for i in items]
    return sorted(people, key=lambda m: m["name"].lower())


def visible(person, user_id):
    if person.get("privat") and person.get("owner") != user_id:
        return False
    return user_id not in (person.get("hidden_from") or [])


def eigen(person, user_id, claim):
    """Darf „Privat“ schalten: wer die Person angelegt hat. Alte Personen ohne owner nur das Hauptkonto (claim)."""
    return person.get("owner") == user_id or (not person.get("owner") and claim)


def idea_dto(item):
    return {
        "id": item["id"],
        "name": item["name"],
        "link": item.get("link", ""),
        "notiz": item.get("notiz", ""),
        "created": item.get("created", ""),
        "besorgt": bool(item.get("besorgt")),
        "verschenkt": item.get("verschenkt") or None,
    }


def load(user_id, claim=True):
    """Personen mit ihren Ideen (ohne die, die vor diesem Nutzer verborgen sind) und die bisherigen Anlässe."""
    items = query_all(PK)
    people = {i["id"]: i for i in items if i["SK"].startswith("PERSON#")}
    ideas = {}
    anlaesse = list(DEFAULT_ANLAESSE)
    for i in items:
        if not i["SK"].startswith("IDEE#"):
            continue
        ideas.setdefault(i["person"], []).append(idea_dto(i))
        anlass = (i.get("verschenkt") or {}).get("anlass")
        if anlass and anlass.lower() not in {a.lower() for a in anlaesse}:
            anlaesse.append(anlass)
    geburtstage = {}
    termine = []
    for t in (i for i in items if i["SK"].startswith("TERMIN#")):
        person = geburtstag_von(t, people)
        if person:
            geburtstage[person["id"]] = t["regel"]
            if not visible(person, user_id):
                continue
        elif t["name"].lower() not in {a.lower() for a in anlaesse}:
            anlaesse.append(t["name"])
        termine.append(termin_dto(t, people))
    result = []
    for p in sorted(people.values(), key=lambda p: p["name"].lower()):
        if not visible(p, user_id):
            continue
        own = sorted(ideas.get(p["id"], []), key=lambda i: i["created"])
        result.append(
            {
                "id": p["id"],
                "name": p["name"],
                "hiddenFrom": list(p.get("hidden_from") or []),
                "post": bool(p.get("post")),
                "privat": bool(p.get("privat")),
                "eigen": eigen(p, user_id, claim),
                "geburtstag": geburtstage.get(p["id"]),
                "ideen": own,
            }
        )
    termine.sort(key=lambda t: t["naechster"])
    return {"personen": result, "anlaesse": anlaesse, "mitglieder": members(), "termine": termine}


def get_person(user_id, person_id):
    item = table.get_item(Key={"PK": PK, "SK": f"PERSON#{person_id}"}).get("Item")
    return item if item and visible(item, user_id) else None


def clean_hidden(value, user_id):
    # Vor sich selbst verbergen hieße, die Person nie wieder zu sehen
    return sorted({text(v, 64) for v in (value or []) if text(v, 64) and text(v, 64) != user_id})


def save_person(user_id, body, person_id=None, claim=True):
    """Neu oder ändern. Rückgabe: (Person, Fehlermeldung)."""
    name = text(body.get("name"), 60)
    if not name:
        return None, "Name fehlt"
    if body.get("geburtstag") and not _valid_day(body["geburtstag"]):
        return None, "Datum fehlt"
    existing = None
    if person_id:
        existing = get_person(user_id, person_id)
        if not existing:
            return None, None
    item = existing or {"PK": PK, "SK": "", "id": uuid.uuid4().hex[:12], "created": now(), "owner": user_id}
    item["SK"] = f"PERSON#{item['id']}"
    geburtstag = save_geburtstag(user_id, item, name, body)  # vor dem Umbenennen: alte Anlässe erkennt man am Namen
    item["name"] = name
    if "hiddenFrom" in body or not existing:
        item["hidden_from"] = clean_hidden(body.get("hiddenFrom"), user_id)
    if "post" in body or not existing:
        item["post"] = bool(body.get("post"))
    if "privat" in body and eigen(item, user_id, claim):
        item["owner"] = user_id
        item["privat"] = bool(body.get("privat"))
    table.put_item(Item=item)
    dto = {
        "id": item["id"],
        "name": name,
        "hiddenFrom": item.get("hidden_from", []),
        "post": bool(item.get("post")),
        "privat": bool(item.get("privat")),
        "eigen": eigen(item, user_id, claim),
        "geburtstag": geburtstag,
        "ideen": [],
    }
    return dto, None


def geburtstag_von(t, people):
    """Die Person, deren Geburtstag dieser TERMIN ist, sonst None.
    Früher legte man Geburtstage von Hand an: „Otto“ oder „Geburtstag Otto“, nur mit dieser Person."""
    if t.get("geburtstag"):
        return people.get(t["geburtstag"])
    personen = [people[pid] for pid in t.get("personen") or [] if pid in people]
    if len(personen) != 1 or t["regel"] in BEWEGLICH:
        return None
    rest = re.sub(r"\bgeburtstag\b|\bvon\b|[^\w\s]", " ", t["name"].lower()).split()
    name = personen[0]["name"].lower()
    return personen[0] if " ".join(rest) in ("", name, f"{name}s") else None


def geburtstage_von(person, items):
    people = {i["id"]: i for i in items if i["SK"].startswith("PERSON#")} | {person["id"]: person}
    termine = [i for i in items if i["SK"].startswith("TERMIN#")]
    return [t for t in termine if (geburtstag_von(t, people) or {}).get("id") == person["id"]]


def termin_name(t, people):
    person = geburtstag_von(t, people)
    return f"Geburtstag {person['name']}" if person else t["name"]


def save_geburtstag(user_id, person, name, body):
    """Legt den Geburtstagsanlass an, ändert oder löscht ihn (unbekannt = None). Rückgabe: "MM-TT" oder None."""
    termine = geburtstage_von(person, query_all(PK))
    bisher = termine[0]["regel"] if termine else None
    regel = body.get("geburtstag", bisher) or None
    for t in termine if regel is None else termine[1:]:
        table.delete_item(Key={"PK": PK, "SK": t["SK"]})
    if regel is None:
        return None
    new_id = uuid.uuid4().hex[:12]
    item = (
        termine[0]
        if termine
        else {"PK": PK, "SK": f"TERMIN#{new_id}", "id": new_id, "created": now(), "owner": user_id}
    )
    item.update(name=f"Geburtstag {name}"[:80], regel=regel, personen=[person["id"]], geburtstag=person["id"])
    table.put_item(Item=item)
    return regel


def delete_person(user_id, person_id):
    person = get_person(user_id, person_id)
    if not person:
        return False
    with table.batch_writer() as batch:
        items = query_all(PK)
        geburtstage = geburtstage_von(person, items)
        for i in items:
            if i in geburtstage or i["SK"] == f"PERSON#{person_id}" or i["SK"].startswith(f"IDEE#{person_id}#"):
                batch.delete_item(Key={"PK": PK, "SK": i["SK"]})
    return True


def clean_verschenkt(value):
    if not value:
        return None, None
    anlass = text(value.get("anlass"), 40)
    datum = str(value.get("datum") or "")
    if not anlass or not DATE.match(datum):
        return None, "Anlass und Jahr sind nötig"
    gut = value.get("gut")
    return {"anlass": anlass, "datum": datum, **({"gut": gut} if isinstance(gut, bool) else {})}, None


def clean_link(value):
    """Nur Webadressen, ohne Schema wird https:// davorgesetzt. Rückgabe: (Link, Fehlermeldung)."""
    link = str(value or "").strip()[:500]
    if not link:
        return "", None
    if "://" not in link:
        link = "https://" + link
    try:
        parsed = urlparse(link)
        parsed.port  # noqa: B018 (wirft bei kaputtem Host wie „javascript:alert(1)“)
    except ValueError:
        return None, BAD_LINK
    if parsed.scheme.lower() not in ("http", "https") or "." not in parsed.hostname or not LINK.match(link):
        return None, BAD_LINK
    return link, None


def save_idea(user_id, person_id, body, idea_id=None):
    """Neu oder ändern. Rückgabe: (Idee, Fehlermeldung); (None, None) heißt nicht gefunden."""
    if not get_person(user_id, person_id):
        return None, None
    key = {"PK": PK, "SK": f"IDEE#{person_id}#{idea_id}"}
    existing = table.get_item(Key=key).get("Item") if idea_id else None
    if idea_id and not existing:
        return None, None
    item = existing or {"PK": PK, "id": uuid.uuid4().hex[:12], "person": person_id, "created": now(), "by": user_id}
    item["SK"] = f"IDEE#{person_id}#{item['id']}"
    if "name" in body or not existing:
        item["name"] = text(body.get("name"), 120)
    if "notiz" in body or not existing:
        item["notiz"] = str(body.get("notiz") or "").strip()[:1000]
    if "link" in body or not existing:
        link, error = clean_link(body.get("link"))
        if error:
            return None, error
        item["link"] = link
    if not item.get("name"):
        return None, "Name fehlt"
    if "besorgt" in body:
        item["besorgt"] = bool(body["besorgt"])
    if "verschenkt" in body:
        verschenkt, error = clean_verschenkt(body.get("verschenkt"))
        if error:
            return None, error
        if verschenkt:
            item["verschenkt"] = verschenkt
        else:
            item.pop("verschenkt", None)
    table.put_item(Item=item)
    return idea_dto(item), None


def delete_idea(user_id, person_id, idea_id):
    if not get_person(user_id, person_id):
        return False
    table.delete_item(Key={"PK": PK, "SK": f"IDEE#{person_id}#{idea_id}"})
    return True


# ---------- Wiederkehrende Anlässe ----------

BEWEGLICH = {"ostern", "muttertag"}
REGEL = re.compile(r"^(ostern|muttertag|(\d{2})-(\d{2}))$")


def ostern(year):
    """Ostersonntag (gregorianisch, Gauß/Anonymous-Algorithmus)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7  # noqa: E741
    m = (a + 11 * h + 19 * l) // 433
    month = (h + l - 7 * m + 90) // 25
    return date(year, month, (h + l - 7 * m + 33 * month + 19) % 32)


def on(regel, year):
    if regel == "ostern":
        return ostern(year)
    if regel == "muttertag":  # 2. Sonntag im Mai
        first = date(year, 5, 1)
        return date(year, 5, 8 + (6 - first.weekday()) % 7)
    month, day = int(regel[:2]), int(regel[3:])
    try:
        return date(year, month, day)
    except ValueError:  # 29.02. außerhalb von Schaltjahren
        return date(year, month, day - 1)


def next_date(regel, today_date):
    this = on(regel, today_date.year)
    return this if this >= today_date else on(regel, today_date.year + 1)


def months_before(d, n):
    month = d.month - n
    year = d.year + (month - 1) // 12
    month = (month - 1) % 12 + 1
    while True:
        try:
            return date(year, month, d.day)
        except ValueError:
            d = d.replace(day=d.day - 1)


def termin_dto(t, people):
    today_date = datetime.now(UTC).date()
    return {
        "id": t["id"],
        "name": termin_name(t, people),
        "geburtstag": (geburtstag_von(t, people) or {}).get("id"),
        "regel": t["regel"],
        "personen": [pid for pid in t.get("personen") or [] if pid in people],
        "naechster": next_date(t["regel"], today_date).isoformat(),
    }


def save_termin(user_id, body, termin_id=None):
    """Neu oder ändern. Rückgabe: (Termin, Fehlermeldung); (None, None) heißt nicht gefunden."""
    key = {"PK": PK, "SK": f"TERMIN#{termin_id}"}
    existing = table.get_item(Key=key).get("Item") if termin_id else None
    if termin_id and not existing:
        return None, None
    name = text(body.get("name"), 40)
    regel = str(body.get("regel") or "").strip().lower()
    if not name:
        return None, "Name fehlt"
    if not REGEL.match(regel) or (regel not in BEWEGLICH and not _valid_day(regel)):
        return None, "Datum fehlt"
    item = existing or {"PK": PK, "id": uuid.uuid4().hex[:12], "created": now(), "owner": user_id}
    item["SK"] = f"TERMIN#{item['id']}"
    item.update(name=name, regel=regel, personen=[text(x, 20) for x in body.get("personen") or []][:50])
    table.put_item(Item=item)
    people = {i["id"]: i for i in query_all(PK) if i["SK"].startswith("PERSON#")}
    return termin_dto(item, people), None


def _valid_day(regel):
    if not re.match(r"^\d{2}-\d{2}$", str(regel)):
        return False
    try:
        date(2024, int(regel[:2]), int(regel[3:]))
        return True
    except ValueError:
        return False


def delete_termin(termin_id):
    table.delete_item(Key={"PK": PK, "SK": f"TERMIN#{termin_id}"})


def create_todos(today_date):
    """Nachts: 2 Monate vor einem Anlass ein Einmalig-To-do, fällig 1 Monat vorher, je Person eine Unteraufgabe.
    Dazu je Person mit „per Post“ ein To-do „Geschenk an XY verschicken“, fällig 1 Woche vorher."""
    items = query_all(PK)
    people = {i["id"]: i for i in items if i["SK"].startswith("PERSON#")}
    created = []
    for t in (i for i in items if i["SK"].startswith("TERMIN#")):
        when = next_date(t["regel"], today_date)
        if today_date < months_before(when, 2):
            continue
        pk = f"USER#{t['owner']}"
        ordnung = max((i.get("ordnung", 0) for i in query_all(pk) if i["SK"].startswith("TASK#")), default=0)
        personen = [people[pid] for pid in t.get("personen") or [] if pid in people]
        name = termin_name(t, people)
        notiz = f"{name} am {when.day}.{when.month}.{when.year}"
        if t.get("erstellt") != when.isoformat():
            ordnung += 1000
            subtasks = [{"id": uuid.uuid4().hex[:8], "name": p["name"], "done": False} for p in personen]
            created.append(_add_task(pk, f"Geschenke {name}", months_before(when, 1), notiz, ordnung, subtasks))
            _mark(t, "SET erstellt = :e", {":e": when.isoformat()})
        post_due = when - timedelta(days=7)
        done = t.get("post_erstellt") or {}
        for p in personen:
            if not p.get("post") or done.get(p["id"]) == when.isoformat() or today_date > post_due:
                continue
            ordnung += 1000
            created.append(_add_task(pk, f"Geschenk an {p['name']} verschicken", post_due, notiz, ordnung))
            done[p["id"]] = when.isoformat()
            _mark(t, "SET post_erstellt = :p", {":p": done})
    return created


def _add_task(pk, name, deadline, notiz, ordnung, subtasks=None):
    task_id = uuid.uuid4().hex
    item = {
        "PK": pk,
        "SK": f"TASK#{task_id}",
        "id": task_id,
        "name": name,
        "kontext": "privat",
        "long_term": True,
        "spontan": False,
        "today": 0,
        "deadline": deadline.isoformat(),
        "notiz": notiz,
        "ordnung": ordnung,
    }
    if subtasks:
        item["subtasks"] = subtasks
    table.put_item(Item=item)
    return name


def _mark(t, expression, values):
    table.update_item(Key={"PK": PK, "SK": t["SK"]}, UpdateExpression=expression, ExpressionAttributeValues=values)
