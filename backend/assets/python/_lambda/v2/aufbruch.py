"""Aufbruch: Plan für einen frühen Termin, rückwärts von der Ankunft gebaut.

Ein Plan pro Nutzer (AUFBRUCH#PLAN): Datum, Ankunft und Schritte mit Startzeit.
Die Vorlage (AUFBRUCH#VORLAGE) hält die Schrittnamen und die letzten Pläne,
daraus kommen Vorschläge für Dauer und Reihenfolge.
"""

import re
from collections import Counter
from itertools import pairwise

from collect_today import table

PLAN_SK = "AUFBRUCH#PLAN"
VORLAGE_SK = "AUFBRUCH#VORLAGE"
HISTORY = 10
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# fixed: Schritt startet zu einer festen Uhrzeit (Bahn), sonst zählt die Dauer
DEFAULT_STEPS = [
    {"name": "Bahn", "minutes": 30, "fixed": True},
    {"name": "Taxi", "minutes": 20, "fixed": False},
    {"name": "Losgehen", "minutes": 5, "fixed": False},
    {"name": "Kaffee", "minutes": 10, "fixed": False},
    {"name": "Waschen", "minutes": 20, "fixed": False},
    {"name": "Aufstehen", "minutes": 0, "fixed": False},
]


def pk(user_id):
    return f"USER#{user_id}"


def minutes_of(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def get_plan(user_id, today):
    """Der aktuelle Plan, solange sein Tag nicht vorbei ist."""
    plan = table.get_item(Key={"PK": pk(user_id), "SK": PLAN_SK}).get("Item")
    if not plan or plan.get("date", "") < today:
        return None
    return {k: plan[k] for k in ("date", "arrival", "steps") if k in plan}


def get_vorlage(user_id):
    return table.get_item(Key={"PK": pk(user_id), "SK": VORLAGE_SK}).get("Item") or {}


def suggestions(vorlage):
    """Schritte mit vorgeschlagener Dauer (zuletzt benutzt) und je Schritt die üblichen Vorgänger."""
    steps = [dict(s) for s in vorlage.get("steps") or DEFAULT_STEPS]
    history = sorted(vorlage.get("history") or [], key=lambda p: p.get("date", ""), reverse=True)
    last = {}
    before = {}
    for plan in history:
        chain = [*plan.get("steps", []), {"name": "Ankunft"}]
        for earlier, later in pairwise(chain):
            before.setdefault(later["name"], Counter())[earlier["name"]] += 1
        for s in plan.get("steps", []):
            if s.get("minutes") is not None and not s.get("fixed"):
                last.setdefault(s["name"], int(s["minutes"]))
    for s in steps:
        s["minutes"] = last.get(s["name"], int(s.get("minutes") or 0))
        s["fixed"] = bool(s.get("fixed"))
    return {
        "steps": steps,
        "before": {name: [n for n, _ in c.most_common()] for name, c in before.items()},
    }


def clean_plan(body):
    """Prüft den Plan aus dem Frontend. Rückgabe: (Plan, Fehlermeldung)."""
    date, arrival = body.get("date", ""), body.get("arrival", "")
    if not DATE.match(str(date)) or not TIME.match(str(arrival)):
        return None, "date und arrival (HH:MM) sind nötig"
    steps = []
    for s in body.get("steps") or []:
        name, start = str(s.get("name", "")).strip()[:40], str(s.get("start", ""))
        if not name or not TIME.match(start):
            return None, "Jeder Schritt braucht name und start (HH:MM)"
        step = {"name": name, "start": start, "fixed": bool(s.get("fixed"))}
        if s.get("minutes") is not None:
            step["minutes"] = max(0, min(int(s["minutes"]), 600))
        steps.append(step)
    return {"date": date, "arrival": arrival, "steps": steps[:20]}, None


def save_plan(user_id, plan):
    table.put_item(Item={"PK": pk(user_id), "SK": PLAN_SK, **plan})
    # Verlauf für Vorschläge: ein Eintrag pro Datum, neuere ersetzen ältere
    vorlage = get_vorlage(user_id)
    history = [p for p in vorlage.get("history") or [] if p.get("date") != plan["date"]]
    history = sorted([*history, plan], key=lambda p: p["date"], reverse=True)[:HISTORY]
    steps = list(vorlage.get("steps") or DEFAULT_STEPS)
    known = {s["name"].lower() for s in steps}
    for s in plan["steps"]:
        if s["name"].lower() not in known:
            steps.append({"name": s["name"], "minutes": s.get("minutes", 0), "fixed": s["fixed"]})
            known.add(s["name"].lower())
    table.put_item(Item={"PK": pk(user_id), "SK": VORLAGE_SK, "steps": steps, "history": history})


def save_steps(user_id, steps):
    """Vorlage ändern (umbenennen, löschen, neu), der Verlauf bleibt."""
    clean = []
    for s in steps or []:
        name = str(s.get("name", "")).strip()[:40]
        if name and name.lower() not in {c["name"].lower() for c in clean}:
            clean.append(
                {"name": name, "minutes": max(0, min(int(s.get("minutes") or 0), 600)), "fixed": bool(s.get("fixed"))}
            )
    vorlage = get_vorlage(user_id)
    table.put_item(Item={"PK": pk(user_id), "SK": VORLAGE_SK, "steps": clean, "history": vorlage.get("history", [])})
    return clean


def delete_plan(user_id):
    table.delete_item(Key={"PK": pk(user_id), "SK": PLAN_SK})


def due_steps(plan, today, window_start, window_minutes=5):
    """Schritte (inklusive Ankunft), deren Startzeit in das Fenster ab window_start fällt."""
    if not plan or plan.get("date") != today:
        return []
    start = minutes_of(window_start)
    chain = [*plan.get("steps", []), {"name": "Ankunft", "start": plan["arrival"]}]
    return [s for s in chain if start <= minutes_of(s["start"]) < start + window_minutes]


def message(step, plan, app_url):
    """Mitteilung für einen Schritt, mit dem, was danach kommt."""
    chain = [*plan.get("steps", []), {"name": "Ankunft", "start": plan["arrival"]}]
    idx = next(i for i, s in enumerate(chain) if s is step or s == step)
    nxt = chain[idx + 1] if idx + 1 < len(chain) else None
    body = f"Danach {nxt['name']} um {nxt['start']}" if nxt else "Du bist da."
    return {
        "title": f"{step['start']} {step['name']}",
        "body": body,
        "url": app_url + "#aufbruch",
        "tag": "quarto-aufbruch",
    }
