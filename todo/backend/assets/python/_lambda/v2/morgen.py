"""Morgen planen: jeden Abend den nächsten Tag zusammenstellen.

Ein Plan je Zieltag (PLAN#YYYY-MM-DD): `drin` sind die gewählten Aufgaben, `stand` die Kennung aller angebotenen.
Der Nachtlauf hält sich daran (collect_today.auswahl). Gewählte Evergreens liegen sofort als Kopie mit Fälligkeit
am Zieltag bereit, wie bei „Morgen“ verschobene Kopien holt sie der Nachtlauf auf heute.
"""

from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import rechte
from collect_today import (
    AUSZEITEN,
    PLAN,
    auswahl,
    kennung,
    kontext,
    pausiert,
    query_all,
    table,
    tomorrow_budget,
    verschoben,
)


def morgen():
    """Der Tag endet wie überall erst um 2 Uhr."""
    return (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)).date() + timedelta(days=1)


def copy_id(evergreen_id, tag):
    """Feste ID der Kopie, damit doppeltes Speichern nichts doppelt anlegt."""
    return f"ev-{evergreen_id}-{tag}"


def stand(items, tag=None):
    """Vorschlag oder gespeicherter Plan für morgen. `aufgaben` sind rohe Aufgaben, api.py formt sie um."""
    tag = tag or morgen()
    iso = tag.isoformat()
    profile = next(i for i in items if i["SK"] == "PROFILE")
    plan = next((i for i in items if i["SK"] == PLAN + iso), None)
    # Endet eine Auszeit heute, rückt der Nachtlauf das Pausierte. Der Plan rechnet schon mit den neuen Terminen
    for art in AUSZEITEN:
        von, bis = profile.get(f"{art}_from"), profile.get(f"{art}_to")
        if von and bis and iso > bis:
            for t, due in verschoben([i for i in items if i["SK"].startswith("TASK#")], art, von, bis):
                t["due_date"] = due
    # Pflanzen aus Planta stehen immer auf Heute, die plant niemand
    tasks = [
        i
        for i in items
        if i["SK"].startswith("TASK#")
        and not i.get("planta_key")
        and not i.get("inaktiv")
        and not pausiert(i, profile, iso)
        and (kontext(i) == "privat" or tag.weekday() < 5)
    ]
    evergreens = [t for t in tasks if t.get("evergreen")]
    kopien = {copy_id(e["id"], iso): e["id"] for e in evergreens}
    # Kopien von Evergreens nur, wenn sie morgen von selbst kämen, sonst stünden sie doppelt zum Evergreen da
    aufgaben = [
        t
        for t in tasks
        if not t.get("evergreen")
        and t["id"] not in kopien
        and (t.get("today") == 1 or t.get("long_term") or (t.get("due_date") and t["due_date"] <= iso))
    ]
    budget = tomorrow_budget(profile, tasks)
    chosen = auswahl(plan, tasks, tag, budget)[0]
    return {
        "datum": iso,
        "geplant": plan is not None,
        "budget": budget,
        "drin": [t["id"] for t in aufgaben if t["SK"] in chosen]
        + [kopien[t["id"]] for t in tasks if t["id"] in kopien],
        "aufgaben": aufgaben,
        "evergreens": evergreens,
    }


def todos(items):
    """Das Abend-To-do für die Zahl am Icon und die Mitteilungen, nur für Konten mit To-Do."""
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None or not rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "todo"):
        return []
    tag = morgen()
    if any(i["SK"] == PLAN + tag.isoformat() for i in items):
        return []
    return [{"SK": PLAN, "name": "Morgen planen", "today": 1, "tageszeit": "abends"}]


def load(user_id):
    return stand(query_all(f"USER#{user_id}"))


def save(user_id, body):
    """Speichert `drin` (Aufgaben- und Evergreen-IDs) als Plan für `datum`. Fehler als ValueError."""
    pk = f"USER#{user_id}"
    items = query_all(pk)
    s = stand(items)
    drin = body.get("drin")
    if body.get("datum") != s["datum"]:
        raise ValueError("Dieser Tag lässt sich nicht mehr planen")
    if not isinstance(drin, list):
        raise ValueError("Der Plan fehlt")
    da = {i["SK"] for i in items}
    top = max((i.get("ordnung", 0) for i in items if i["SK"].startswith("TASK#")), default=0)
    for ev in s["evergreens"]:
        key = {"PK": pk, "SK": f"TASK#{copy_id(ev['id'], s['datum'])}"}
        if ev["id"] in drin and key["SK"] not in da:
            top += 1000
            item = {
                **key,
                "id": copy_id(ev["id"], s["datum"]),
                "name": ev["name"],
                "kontext": kontext(ev),
                "subtasks": [{**x, "done": False} for x in ev.get("subtasks") or []],
                "spontan": True,
                "long_term": False,
                "today": 0,
                "due_date": s["datum"],
                "ordnung": Decimal(str(top)),
            }
            table.put_item(Item={**item, **({"tageszeit": ev["tageszeit"]} if ev.get("tageszeit") else {})})
        elif ev["id"] not in drin and key["SK"] in da:
            table.delete_item(Key=key)
    table.put_item(
        Item={
            "PK": pk,
            "SK": PLAN + s["datum"],
            "drin": [t["id"] for t in s["aufgaben"] if t["id"] in drin],
            "stand": {t["id"]: kennung(t) for t in s["aufgaben"]},
        }
    )
    return load(user_id)
