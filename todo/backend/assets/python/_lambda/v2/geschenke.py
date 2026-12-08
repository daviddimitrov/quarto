"""Geschenke: Ideen pro Person, für den ganzen Haushalt.

Alles liegt unter einem gemeinsamen Schlüssel (GESCHENKE), damit alle Nutzer dieselbe Liste sehen:
- PERSON#<id>: name, hidden_from (Nutzer-IDs, die die Person nicht sehen, etwa für Geschenke an die Partnerin)
- IDEE#<personId>#<id>: name, link, notiz, verschenkt (Anlass und Jahr) oder nichts
"""

import re
import uuid
from datetime import UTC, datetime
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
    return user_id not in (person.get("hidden_from") or [])


def idea_dto(item):
    return {
        "id": item["id"],
        "name": item["name"],
        "link": item.get("link", ""),
        "notiz": item.get("notiz", ""),
        "created": item.get("created", ""),
        "verschenkt": item.get("verschenkt") or None,
    }


def load(user_id):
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
    result = []
    for p in sorted(people.values(), key=lambda p: p["name"].lower()):
        if not visible(p, user_id):
            continue
        own = sorted(ideas.get(p["id"], []), key=lambda i: i["created"])
        result.append({"id": p["id"], "name": p["name"], "hiddenFrom": list(p.get("hidden_from") or []), "ideen": own})
    return {"personen": result, "anlaesse": anlaesse, "mitglieder": members()}


def get_person(user_id, person_id):
    item = table.get_item(Key={"PK": PK, "SK": f"PERSON#{person_id}"}).get("Item")
    return item if item and visible(item, user_id) else None


def clean_hidden(value, user_id):
    # Vor sich selbst verbergen hieße, die Person nie wieder zu sehen
    return sorted({text(v, 64) for v in (value or []) if text(v, 64) and text(v, 64) != user_id})


def save_person(user_id, body, person_id=None):
    """Neu oder ändern. Rückgabe: (Person, Fehlermeldung)."""
    name = text(body.get("name"), 60)
    if not name:
        return None, "Name fehlt"
    existing = None
    if person_id:
        existing = get_person(user_id, person_id)
        if not existing:
            return None, None
    item = existing or {"PK": PK, "SK": "", "id": uuid.uuid4().hex[:12], "created": now()}
    item["SK"] = f"PERSON#{item['id']}"
    item["name"] = name
    if "hiddenFrom" in body or not existing:
        item["hidden_from"] = clean_hidden(body.get("hiddenFrom"), user_id)
    table.put_item(Item=item)
    return {"id": item["id"], "name": name, "hiddenFrom": item.get("hidden_from", []), "ideen": []}, None


def delete_person(user_id, person_id):
    if not get_person(user_id, person_id):
        return False
    with table.batch_writer() as batch:
        for i in query_all(PK):
            if i["SK"] == f"PERSON#{person_id}" or i["SK"].startswith(f"IDEE#{person_id}#"):
                batch.delete_item(Key={"PK": PK, "SK": i["SK"]})
    return True


def clean_verschenkt(value):
    if not value:
        return None, None
    anlass = text(value.get("anlass"), 40)
    datum = str(value.get("datum") or "")
    if not anlass or not DATE.match(datum):
        return None, "Anlass und Jahr sind nötig"
    return {"anlass": anlass, "datum": datum}, None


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
