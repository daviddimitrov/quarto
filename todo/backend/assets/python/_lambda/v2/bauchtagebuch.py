"""Bauchtagebuch: jeden Abend ein Eintrag, dazu Phasen aus einem Plan und ein To-do vor jedem Wechsel.

Ein Eintrag pro Tag (BAUCH#YYYY-MM-DD) mit den Feldern aus FELDER, der Plan als Text in BAUCHPLAN.
Beides steht nur in der Datenbank. Ausgewertet wird in der App (web/src/todo/bauchtagebuch.ts).
"""

from datetime import date, datetime
from itertools import pairwise

import rechte
from collect_today import query_all, table
from gluecksmomente import heute

PREFIX = "BAUCH#"
PLAN_SK = "BAUCHPLAN"
START = date(2026, 12, 28)
MIT_LEBENSMITTEL = ("ohne", "gegenprobe")
ARTEN = ("normal", *MIT_LEBENSMITTEL, "info")
PLAN_MAX = 10_000
# Dieselben Felder und Optionen wie in web/src/todo/bauchtagebuch.ts
FELDER = {
    "stuhlgang": ("keiner", "1×", "2×", "3× oder mehr"),  # noqa: RUF001
    "form": ("flüssig", "flockig", "geformt"),
    "drang": ("stark", "leicht", "keiner"),
    "blaehungen": ("stark", "leicht", "keine"),
    "schmerzen": ("stark", "leicht", "keine"),
    "diaet": ("nein", "teilweise", "ja"),
    # Mehrfachauswahl: „Kaffee, Gluten“ in dieser Reihenfolge, ohne Auswahl „nichts“
    "gegessen": (
        "Milchprodukte",
        "Kaffee",
        "Gluten",
        "Zwiebeln/Knoblauch",
        "Hülsenfrüchte",
        "Süßstoffe",
        "Alkohol",
    ),
    "krank": ("nein", "ja"),
}


# ---------- Plan ----------


def datum_aus(text, nr):
    try:
        return datetime.strptime(text, "%d.%m.%Y").date()
    except ValueError:
        raise ValueError(f"Zeile {nr}: „{text}“ ist kein gültiges Datum (TT.MM.JJJJ)") from None


def zeile_lesen(zeile, nr):
    teile = [t.strip() for t in zeile.split("|", 4)]
    if len(teile) < 3:
        raise ValueError(f"Zeile {nr}: Es fehlt etwas, Aufbau: von | bis | art | lebensmittel | hinweis")
    von_text, bis_text, art, lebensmittel, hinweis = teile + [""] * (5 - len(teile))
    von, bis, art = datum_aus(von_text, nr), datum_aus(bis_text, nr), art.lower()
    if bis < von:
        raise ValueError(f"Zeile {nr}: „bis“ liegt vor „von“")
    if art not in ARTEN:
        raise ValueError(f"Zeile {nr}: Art „{art}“ gibt es nicht, möglich sind {', '.join(ARTEN)}")
    if art in MIT_LEBENSMITTEL and not lebensmittel:
        raise ValueError(f"Zeile {nr}: Bei „{art}“ fehlt das Lebensmittel")
    return {"von": von, "bis": bis, "art": art, "lebensmittel": lebensmittel, "hinweis": hinweis, "nr": nr}


def plan_lesen(text):
    """Phasen aus dem Plan, nach Datum sortiert. Fehler als ValueError mit Zeilennummer."""
    phasen = [zeile_lesen(z, nr) for nr, z in enumerate(text.splitlines(), 1) if z.strip()]
    phasen.sort(key=lambda p: p["von"])
    for a, b in pairwise(phasen):
        if b["von"] <= a["bis"]:
            erste, zweite = sorted((a["nr"], b["nr"]))
            raise ValueError(f"Zeile {zweite}: Der Zeitraum überschneidet sich mit Zeile {erste}")
    return phasen


def phase_am(phasen, tag):
    return next((p for p in phasen if p["von"] <= tag <= p["bis"]), None)


def wechsel(phasen, tag, erledigt):
    """To-dos für Phasen mit Hinweis, die morgen beginnen. Vor einem Montag schon ab Samstag, sonntags ist alles zu."""
    todos = []
    for p in phasen:
        tage = (p["von"] - tag).days
        if not p["hinweis"] or not (tage == 1 or (tage == 2 and p["von"].weekday() == 0)):
            continue
        name = {
            "normal": "Normal essen",
            "ohne": f"Ohne {p['lebensmittel']}",
            "gegenprobe": f"Gegenprobe {p['lebensmittel']}",
            "info": p["hinweis"],
        }[p["art"]]
        von = p["von"].isoformat()
        todos.append(
            {
                "von": von,
                "name": f"Ab {'morgen' if tage == 1 else 'Montag'}: {name}",
                "hinweis": "" if p["art"] == "info" else p["hinweis"],
                "erledigt": von in erledigt,
            }
        )
    return todos


# ---------- Stand und To-dos ----------


def stand(items, tag=None):
    tag = tag or heute()
    eintraege = [
        {"datum": i["SK"].removeprefix(PREFIX), "werte": {f: i[f] for f in FELDER if f in i}}
        for i in items
        if i["SK"].startswith(PREFIX)
    ]
    eintraege.sort(key=lambda e: e["datum"])
    aus = any(i["SK"] == "PROFILE" and i.get("bauch_aus") for i in items)
    plan = next((i for i in items if i["SK"] == PLAN_SK), {})
    phasen = plan_lesen(plan.get("text", ""))
    iso = tag.isoformat()
    return {
        "heute": iso,
        "start": START.isoformat(),
        "eintraege": eintraege,
        "aus": aus,
        "offen": not aus and tag >= START and all(e["datum"] != iso for e in eintraege),
        "plan": plan.get("text", ""),
        "phasen": [
            {
                **{k: p[k] for k in ("art", "lebensmittel", "hinweis")},
                "von": p["von"].isoformat(),
                "bis": p["bis"].isoformat(),
            }
            for p in phasen
        ],
        "wechsel": [] if aus else wechsel(phasen, tag, plan.get("erledigt", [])),
    }


def todos(items):
    """Offene To-dos für die Zahl am Icon und die Mitteilungen, nur für Konten mit To-Do.
    Wechsel zählen den ganzen Tag."""
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None or not rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "todo"):
        return []
    s = stand(items)
    offen = [{"SK": PLAN_SK, "name": w["name"], "today": 1} for w in s["wechsel"] if not w["erledigt"]]
    if s["offen"]:
        offen.append({"SK": PREFIX, "name": "Bauchtagebuch", "today": 1, "tageszeit": "abends"})
    return offen


def load(user_id):
    return stand(query_all(f"USER#{user_id}"))


# ---------- Speichern ----------


def gueltig(feld, wert):
    if feld != "gegessen":
        return wert in FELDER[feld]
    return wert == "nichts" or (
        isinstance(wert, str) and wert == ", ".join(o for o in FELDER[feld] if o in wert.split(", "))
    )


def save(user_id, datum, body):
    """Trägt einen Tag ein oder ersetzt ihn. Alle sichtbaren Felder sind Pflicht. Fehler als ValueError."""
    tag = date.fromisoformat(datum)
    if tag.isoformat() != datum or not START <= tag <= heute():
        raise ValueError("Eintragen geht vom Start bis heute")
    plan = table.get_item(Key={"PK": f"USER#{user_id}", "SK": PLAN_SK}).get("Item", {})
    phase = phase_am(plan_lesen(plan.get("text", "")), tag)
    weg = {"form", "drang"} if body.get("stuhlgang") == "keiner" else set()
    if not phase or phase["art"] not in MIT_LEBENSMITTEL:
        weg.add("diaet")
    felder = [f for f in FELDER if f not in weg]
    if not all(body.get(f) and gueltig(f, body[f]) for f in felder):
        raise ValueError("Bitte alle Fragen beantworten")
    table.put_item(Item={"PK": f"USER#{user_id}", "SK": PREFIX + datum, **{f: body[f] for f in felder}})
    return load(user_id)


def plan_speichern(user_id, text):
    if not isinstance(text, str) or len(text) > PLAN_MAX:
        raise ValueError("Der Plan ist zu lang")
    plan_lesen(text)
    table.update_item(
        Key={"PK": f"USER#{user_id}", "SK": PLAN_SK},
        UpdateExpression="SET #t = :t",
        ExpressionAttributeNames={"#t": "text"},
        ExpressionAttributeValues={":t": text},
    )
    return load(user_id)


def wechsel_erledigt(user_id, von):
    """Hakt das To-do der Phase ab, die an diesem Tag beginnt."""
    if von not in [w["von"] for w in load(user_id)["wechsel"]]:
        raise ValueError("Diesen Wechsel gibt es nicht mehr")
    table.update_item(
        Key={"PK": f"USER#{user_id}", "SK": PLAN_SK},
        UpdateExpression="SET erledigt = list_append(if_not_exists(erledigt, :leer), :v)",
        ExpressionAttributeValues={":leer": [], ":v": [von]},
    )
    return load(user_id)


def schalten(user_id, aus):
    """Bauchtagebuch samt Wechsel-To-dos aus- oder einschalten. Einträge und Plan bleiben."""
    table.update_item(
        Key={"PK": f"USER#{user_id}", "SK": "PROFILE"},
        UpdateExpression="SET bauch_aus = :a",
        ExpressionAttributeValues={":a": aus},
        ConditionExpression="attribute_exists(PK)",
    )
    return load(user_id)
