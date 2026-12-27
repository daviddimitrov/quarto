"""Date Nights: fünf Dates im Monat planen, dazu Events und Gutscheine, für den ganzen Haushalt (früher Telegram-Bot).

Alles liegt unter einem gemeinsamen Schlüssel (DATES):
- MONAT#YYYY-MM: je Punkt true/false. „Erledigt“ heißt geplant. Ohne Eintrag ist der Monat offen
- EVENT#<id>: art (event = Tickets für einen Tag, gutschein = gültig bis), name, datum (YYYY-MM-DD, bei Gutscheinen
  auch leer), notiz, eingeloest (nur Gutscheine)
"""

import calendar
import re
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

from collect_today import query_all, table

PK = "DATES"
PUNKTE = {
    "paar": "Paar-Date",
    "david_1": "David Solo 1",
    "david_2": "David Solo 2",
    "judith_1": "Judith Solo 1",
    "judith_2": "Judith Solo 2",
}
MONATE = [
    *("Januar", "Februar", "März", "April", "Mai", "Juni"),
    *("Juli", "August", "September", "Oktober", "November", "Dezember"),
]
ERINNERN_UM = "18:00"
FESTE_TAGE = {1, 7, 14, 17, 20}
TAGE_VORHER = {"gutschein": {30, 7, 1}, "event": {7, 1}}
# Beim Umstieg vom Telegram-Bot war der Dezember 2026 schon geplant
SCHON_GEPLANT = "2026-12"


def heute():
    return datetime.now(ZoneInfo("Europe/Berlin")).date()


def dran(tag):
    """Wer sich das Paar-Date ausdenkt: jeden Monat im Wechsel, Dezember 2026 war Judith."""
    return "Judith" if tag.month % 2 == 0 else "David"


def event_dto(i):
    return {
        "id": i["SK"].removeprefix("EVENT#"),
        "art": i["art"],
        "name": i["name"],
        "datum": i.get("datum", ""),
        "notiz": i.get("notiz", ""),
        "eingeloest": bool(i.get("eingeloest")),
    }


def load(tag=None):
    tag = tag or heute()
    items = query_all(PK)
    monat = tag.isoformat()[:7]
    stand = next((i for i in items if i["SK"] == f"MONAT#{monat}"), {})
    events = [event_dto(i) for i in items if i["SK"].startswith("EVENT#")]
    return {
        "heute": tag.isoformat(),
        "dran": dran(tag),
        "punkte": {k: bool(stand.get(k, monat == SCHON_GEPLANT)) for k in PUNKTE},
        "events": sorted(events, key=lambda e: (e["datum"] or "9999", e["name"].lower())),
    }


def set_punkt(punkt, monat, erledigt):
    """Hakt einen Punkt des laufenden Monats ab oder nimmt ihn zurück. Fehler als ValueError."""
    if punkt not in PUNKTE or not isinstance(erledigt, bool):
        raise ValueError("Unbekannter Punkt")
    # Eine seit gestern offene Seite darf nicht im neuen Monat abhaken
    if monat != heute().isoformat()[:7]:
        raise ValueError("Der Monat ist vorbei")
    table.update_item(
        Key={"PK": PK, "SK": f"MONAT#{monat}"},
        UpdateExpression="SET #p = :e",
        ExpressionAttributeNames={"#p": punkt},
        ExpressionAttributeValues={":e": erledigt},
    )


def save_event(body, event_id=None):
    """Neu oder ändern, immer mit allen Feldern. None, wenn es ihn nicht (mehr) gibt. Fehler als ValueError."""
    name = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:120]
    if not name:
        raise ValueError("Name fehlt")
    art = body.get("art")
    if art not in TAGE_VORHER:
        raise ValueError("Event oder Gutschein?")
    datum = str(body.get("datum") or "")
    if art == "event" and not datum:
        raise ValueError("Ein Event braucht ein Datum")
    try:
        datum = datum and date.fromisoformat(datum).isoformat()
    except ValueError:
        raise ValueError("Das Datum ist ungültig") from None
    item = {
        "PK": PK,
        "SK": f"EVENT#{event_id or uuid.uuid4().hex[:12]}",
        "art": art,
        "name": name,
        "datum": datum,
        "notiz": str(body.get("notiz") or "").strip()[:1000],
        "eingeloest": art == "gutschein" and bool(body.get("eingeloest")),
    }
    try:
        # Hat ihn der andere inzwischen gelöscht, soll er nicht wieder auftauchen
        table.put_item(Item=item, **({"ConditionExpression": Attr("PK").exists()} if event_id else {}))
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
    return event_dto(item)


def delete_event(event_id):
    table.delete_item(Key={"PK": PK, "SK": f"EVENT#{event_id}"})


def tage_text(n):
    return "1 Tag" if n == 1 else f"{n} Tage"


def nachrichten(url, tag=None):
    """Mitteilungen für heute um 18 Uhr: offene Dates an den Erinnerungstagen, nahe Events und bald
    ablaufende Gutscheine."""
    tag = tag or heute()
    s = load(tag)
    result = []
    offen = [name for k, name in PUNKTE.items() if not s["punkte"][k]]
    if (tag.day in FESTE_TAGE or tag.day >= 23) and offen:
        rest = calendar.monthrange(tag.year, tag.month)[1] - tag.day
        anzahl = "1 Date" if len(offen) == 1 else f"{len(offen)} Dates"
        if tag.day < 23:
            title = f"Noch {anzahl} · {tage_text(rest)}"
        else:
            title = f"Nur noch {tage_text(rest) if rest else 'heute'} · {anzahl}"
        # iOS zeigt nur etwa zwei Zeilen Text
        nichts = len(offen) == len(PUNKTE)
        lines = [f"Im {MONATE[tag.month - 1]} ist noch nichts geplant" if nichts else ", ".join(offen)]
        if not s["punkte"]["paar"]:
            lines.append(f"{s['dran']} ist mit der Idee dran")
        result.append({"title": title, "body": "\n".join(lines), "url": url, "tag": "quarto-dates"})
    for e in s["events"]:
        if not e["datum"] or e["eingeloest"]:
            continue
        datum = date.fromisoformat(e["datum"])
        n = (datum - tag).days
        if n not in TAGE_VORHER[e["art"]]:
            continue
        am = f"{datum.day}. {MONATE[datum.month - 1]}"
        if e["art"] == "event":
            title = f"{'Morgen' if n == 1 else f'In {n} Tagen'}: {e['name']}"
            body = " · ".join(filter(None, [am, e["notiz"]]))
        else:
            title, body = f"Gutschein: noch {tage_text(n)}", f"{e['name']}, bis {am}"
        # Eigener tag je Eintrag, sonst ersetzt eine Mitteilung die andere
        result.append({"title": title, "body": body, "url": url, "tag": f"quarto-event-{e['id']}"})
    return result
