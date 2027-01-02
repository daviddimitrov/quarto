"""Fitness: Trainingsplan, Trainings Satz für Satz und das nächste Gewicht, für jedes Konto getrennt.

Alles liegt unter FITNESS#<Nutzer-ID>:
- PLAN: uebungen (id, name, einstellung am Gerät, saetze, wdh, kg fürs nächste Training), todo (Wochen-To-do ist
  angelegt)
- TRAINING#YYYY-MM-DDTHHMM (Beginn): uebungen mit id, name und saetze (kg, wdh)
"""

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from collect_today import query_all, table

TODO_ID = "fitness"
SCHRITT = Decimal("2.5")
MAX_UEBUNGEN = 40
MAX_SAETZE = 10


def pk(user_id):
    return f"FITNESS#{user_id}"


def zahl(wert, hoechstens, fehler, mindestens=0):
    try:
        z = Decimal(str(wert))
    except InvalidOperation:
        raise ValueError(fehler) from None
    if not z.is_finite() or not mindestens <= z <= hoechstens:
        raise ValueError(fehler)
    return z


def ganz(wert, hoechstens, fehler):
    return int(zahl(wert, hoechstens, fehler, 1))


def gewicht(wert):
    return zahl(wert, 999, "Das Gewicht ist ungültig").quantize(Decimal("0.01"))


def text(wert, laenge):
    return re.sub(r"\s+", " ", str(wert or "")).strip()[:laenge]


def kopf(u):
    """Kennung und Name, gleich für Plan und Training."""
    name = text(u.get("name"), 60)
    if not name:
        raise ValueError("Name fehlt")
    if not re.fullmatch(r"[\w-]{1,40}", str(u.get("id") or "")):
        raise ValueError("Übung ungültig")
    return {"id": u["id"], "name": name}


def liste(body):
    uebungen = body.get("uebungen")
    if not isinstance(uebungen, list) or len(uebungen) > MAX_UEBUNGEN:
        raise ValueError("Übungen ungültig")
    return uebungen


def load(user_id):
    items = query_all(pk(user_id))
    plan = next((i for i in items if i["SK"] == "PLAN"), {})
    return {
        "uebungen": plan.get("uebungen", []),
        "trainings": [
            {"start": i["SK"].removeprefix("TRAINING#"), "uebungen": i["uebungen"]}
            for i in items
            if i["SK"].startswith("TRAINING#")
        ],
    }


def save_plan(user_id, body):
    """Ersetzt den ganzen Plan. Fehler als ValueError."""
    uebungen = [
        {
            **kopf(u),
            "einstellung": text(u.get("einstellung"), 60),
            "saetze": ganz(u.get("saetze"), MAX_SAETZE, "Die Sätze sind ungültig"),
            "wdh": ganz(u.get("wdh"), 999, "Die Wiederholungen sind ungültig"),
            "kg": gewicht(u.get("kg")),
        }
        for u in liste(body)
    ]
    table.update_item(
        Key={"PK": pk(user_id), "SK": "PLAN"},
        UpdateExpression="SET uebungen = :u",
        ExpressionAttributeValues={":u": uebungen},
    )


def todo_anlegen(user_id, tag):
    """Beim ersten Plan kommt einmal das To-do „Training“, alle 7 Tage. Danach gehört es dem Nutzer: Rhythmus ändern
    oder löschen geht in Alle wie bei jeder Serie."""
    plan = table.get_item(Key={"PK": pk(user_id), "SK": "PLAN"}).get("Item", {})
    if plan.get("todo") or not plan.get("uebungen"):
        return
    user = f"USER#{user_id}"
    ordnung = max((i.get("ordnung", 0) for i in query_all(user) if i["SK"].startswith("TASK#")), default=0) + 1000
    table.put_item(
        Item={
            "PK": user,
            "SK": f"TASK#{TODO_ID}",
            "id": TODO_ID,
            "name": "Training",
            "kontext": "privat",
            "rhythm": "7",
            "duration": 0,
            "priority": 3,
            "due_date": tag.isoformat(),
            "today": 1,
            "ordnung": ordnung,
        }
    )
    table.update_item(
        Key={"PK": pk(user_id), "SK": "PLAN"},
        UpdateExpression="SET todo = :t",
        ExpressionAttributeValues={":t": True},
    )


def naechstes_kg(saetze, uebung):
    """Alle geplanten Sätze mit allen Wiederholungen geschafft: nächstes Mal mehr, sonst bleibt das letzte Gewicht."""
    kg = saetze[-1]["kg"]
    geschafft = len(saetze) >= uebung["saetze"] and all(s["wdh"] >= uebung["wdh"] for s in saetze)
    # Ohne Gewicht (Planke, Crunch) bleibt es dabei
    return kg + SCHRITT if geschafft and kg else kg


def save_training(user_id, start, body):
    """Speichert ein Training unter seinem Beginn, derselbe Aufruf noch einmal ändert nichts mehr.
    True, wenn es neu ist. Fehler als ValueError."""
    try:
        datetime.strptime(start, "%Y-%m-%dT%H%M")
    except ValueError:
        raise ValueError("Der Beginn ist ungültig") from None
    uebungen = []
    for u in liste(body):
        saetze = u.get("saetze")
        if not isinstance(saetze, list) or not 1 <= len(saetze) <= MAX_SAETZE:
            raise ValueError("Die Sätze sind ungültig")
        uebungen.append(
            {
                **kopf(u),
                "saetze": [
                    {"kg": gewicht(s.get("kg")), "wdh": ganz(s.get("wdh"), 999, "Die Wiederholungen sind ungültig")}
                    for s in saetze
                ],
            }
        )
    if not uebungen:
        raise ValueError("Noch kein Satz fertig")
    key = {"PK": pk(user_id), "SK": f"TRAINING#{start}"}
    if "Item" in table.get_item(Key=key, ConsistentRead=True):
        return False
    table.put_item(Item={**key, "uebungen": uebungen})
    gemacht = {u["id"]: u["saetze"] for u in uebungen}
    plan = load(user_id)["uebungen"]
    save_plan(
        user_id,
        {"uebungen": [{**p, "kg": naechstes_kg(gemacht[p["id"]], p)} if p["id"] in gemacht else p for p in plan]},
    )
    return True


def todo_offen(user_id, tag: date):
    """Das Wochen-To-do, wenn es noch da ist und heute nicht schon von Hand abgehakt wurde."""
    item = table.get_item(Key={"PK": f"USER#{user_id}", "SK": f"TASK#{TODO_ID}"}).get("Item")
    return bool(item) and item.get("zuletzt") != tag.isoformat()


def delete_training(user_id, start):
    table.delete_item(Key={"PK": pk(user_id), "SK": f"TRAINING#{start}"})
