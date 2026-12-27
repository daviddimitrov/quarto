"""Tagebuch: jeden Abend ein Eintrag nur aus Auswahlfeldern, dazu die Auswertung in der App.

Ein Eintrag pro Tag (TAGEBUCH#YYYY-MM-DD) mit den Feldern aus FELDER. Einträge stehen nur in der Datenbank.
"""

from datetime import date

import rechte
from collect_today import query_all, table
from gluecksmomente import heute

PREFIX = "TAGEBUCH#"
START = date(2026, 12, 28)
SCHLECHT_GUT = ("schlecht", "mittel", "gut")
# Dieselben Felder und Optionen wie in web/src/todo/tagebuch.ts
FELDER = {
    "dosis": ("0 mg", "10 mg", "20 mg", "30 mg"),
    "einnahme": ("vergessen", "später", "pünktlich"),
    "konzentration": SCHLECHT_GUT,
    "impulskontrolle": SCHLECHT_GUT,
    "stimmung": SCHLECHT_GUT,
    "schlaf": SCHLECHT_GUT,
    "appetit": ("kaum", "weniger", "normal"),
    "unruhe": ("stark", "leicht", "keine"),
    "kopfschmerzen": ("stark", "leicht", "keine"),
    "wirkung_endet": ("mittags", "nachmittags", "abends"),
    "tief_abends": ("stark", "leicht", "keins"),
}


def sichtbar(werte):
    """Ohne Dosis gibt es keine Einnahme, ohne Einnahme keine Wirkung."""
    weg = set()
    if werte.get("dosis") == "0 mg":
        weg = {"einnahme", "wirkung_endet"}
    elif werte.get("einnahme") == "vergessen":
        weg = {"wirkung_endet"}
    return [f for f in FELDER if f not in weg]


def stand(items, tag=None):
    tag = (tag or heute()).isoformat()
    eintraege = [
        {"datum": i["SK"].removeprefix(PREFIX), "werte": {f: i[f] for f in FELDER if f in i}}
        for i in items
        if i["SK"].startswith(PREFIX)
    ]
    eintraege.sort(key=lambda e: e["datum"])
    aus = any(i["SK"] == "PROFILE" and i.get("tagebuch_aus") for i in items)
    return {
        "heute": tag,
        "start": START.isoformat(),
        "eintraege": eintraege,
        "aus": aus,
        "offen": not aus and tag >= START.isoformat() and all(e["datum"] != tag for e in eintraege),
    }


def todos(items):
    """Das offene Abend-To-do für die Zahl am Icon und die Mitteilungen, nur für Konten mit To-Do."""
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None or not rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "todo"):
        return []
    return [{"SK": PREFIX, "name": "Tagebuch", "today": 1, "tageszeit": "abends"}] if stand(items)["offen"] else []


def load(user_id):
    return stand(query_all(f"USER#{user_id}"))


def save(user_id, datum, body):
    """Trägt einen Tag ein oder ersetzt ihn. Alle sichtbaren Felder sind Pflicht. Fehler als ValueError."""
    if date.fromisoformat(datum).isoformat() != datum or not START <= date.fromisoformat(datum) <= heute():
        raise ValueError("Eintragen geht vom Start bis heute")
    felder = sichtbar(body)
    if any(body.get(f) not in FELDER[f] for f in felder):
        raise ValueError("Bitte alle Fragen beantworten")
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": PREFIX + datum, **{f: body[f] for f in felder}})
    return load(user_id)


def schalten(user_id, aus):
    """Tägliches To-do aus- oder einschalten, Einträge bleiben."""
    table.update_item(
        Key={"PK": f"USER#{user_id}", "SK": "PROFILE"},
        UpdateExpression="SET tagebuch_aus = :a",
        ExpressionAttributeValues={":a": aus},
        ConditionExpression="attribute_exists(PK)",
    )
    return load(user_id)
