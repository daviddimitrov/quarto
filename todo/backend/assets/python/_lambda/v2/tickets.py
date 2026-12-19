"""Tickets: schlanke Projekt-Tickets, offen oder geschlossen. Geschlossene bilden den Changelog.

Ein Ticket pro Eintrag (TICKET#id) unter dem Nutzer. Backlog archiviert nur,
endgültig löschen geht im Changelog und im Archiv.
"""

import uuid
from datetime import UTC, datetime

from boto3.dynamodb.conditions import Key

from collect_today import table

PREFIX = "TICKET#"
PRIOS = ("Niedrig", "Mittel", "Hoch", "Kritisch")
FIELDS = ("id", "projekt", "titel", "beschreibung", "prio", "labels", "offen", "erledigt", "archiviert", "erstellt")


def pk(user_id):
    return f"USER#{user_id}"


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def to_dto(item):
    return {k: item.get(k) for k in FIELDS}


def load(user_id):
    kwargs = {"KeyConditionExpression": Key("PK").eq(pk(user_id)) & Key("SK").begins_with(PREFIX)}
    items = []
    while True:
        resp = table.query(**kwargs)
        items += resp["Items"]
        if "LastEvaluatedKey" not in resp:
            return [to_dto(i) for i in items]
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


def find(user_id, ticket_id):
    return table.get_item(Key={"PK": pk(user_id), "SK": PREFIX + ticket_id}).get("Item")


def clean(body, old=None):
    """Prüft die Felder aus dem Frontend und setzt `erledigt` beim Schließen. Fehler als ValueError."""
    old = old or {}
    titel = str(body.get("titel", old.get("titel", ""))).strip()
    projekt = str(body.get("projekt", old.get("projekt", ""))).strip()
    if not titel or len(titel) > 200:
        raise ValueError("Titel fehlt oder ist zu lang")
    if not projekt or len(projekt) > 60:
        raise ValueError("Projekt fehlt oder ist zu lang")
    prio = body.get("prio", old.get("prio", "Mittel"))
    if prio not in PRIOS:
        raise ValueError("Unbekannte Priorität")
    labels = body.get("labels", old.get("labels", []))
    if (
        not isinstance(labels, list)
        or len(labels) > 10
        or any(not isinstance(x, str) or not x.strip() or len(x) > 30 for x in labels)
    ):
        raise ValueError("Ungültige Labels")
    offen = bool(body.get("offen", old.get("offen", True)))
    was_open = old.get("offen", True)
    return {
        "titel": titel,
        "projekt": projekt,
        "beschreibung": str(body.get("beschreibung", old.get("beschreibung", "")))[:10000],
        "prio": prio,
        "labels": list(dict.fromkeys(x.strip() for x in labels)),
        "offen": offen,
        # Schließen setzt das Datum neu, Wiederöffnen löscht es
        "erledigt": None if offen else (now() if was_open else old.get("erledigt")),
        "archiviert": bool(body.get("archiviert", old.get("archiviert", False))),
    }


def create(user_id, body):
    ticket_id = uuid.uuid4().hex[:12]
    item = {"PK": pk(user_id), "SK": PREFIX + ticket_id, "id": ticket_id, "erstellt": now(), **clean(body)}
    table.put_item(Item=item)
    return to_dto(item)


def update(user_id, old, body):
    item = {**old, **clean(body, old)}
    table.put_item(Item=item)
    return to_dto(item)


def delete(user_id, ticket_id):
    table.delete_item(Key={"PK": pk(user_id), "SK": PREFIX + ticket_id})
