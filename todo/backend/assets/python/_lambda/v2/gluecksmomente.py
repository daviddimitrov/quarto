"""Glücksmomente: jeden Abend einer, daraus der schönste der Woche, des Monats und des Jahres.

Ein Eintrag pro Tag (GLUECK#YYYY-MM-DD). Leerer Text heißt „Heute nicht“. `stufe` steigt mit jeder Wahl:
0 = Tag, 1 = Woche, 2 = Monat, 3 = Jahr. Eine Woche (Mo bis So) zählt zu dem Monat und Jahr, in dem ihr Sonntag liegt.
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import rechte
from collect_today import query_all, table

PREFIX = "GLUECK#"
START = date(2026, 12, 26)
WAHL_NAMEN = {1: "Glücksmoment der Woche", 2: "Glücksmoment des Monats", 3: "Glücksmoment des Jahres"}


def heute():
    """Der Tag endet wie überall erst um 2 Uhr."""
    return (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)).date()


def sonntag(tag):
    return tag + timedelta(days=6 - tag.weekday())


def zeitraum(tag, stufe):
    """Woche, Monat oder Jahr, um das die Wahl geht."""
    so = sonntag(tag)
    return {1: so.isoformat(), 2: so.isoformat()[:7], 3: so.isoformat()[:4]}[stufe]


def ist_vorbei(tag, stufe, bis):
    """Woche: ihr Sonntag ist eingetragen. Monat: ihr letzter Sonntag. Jahr: Silvester."""
    so = sonntag(tag)
    if stufe == 1:
        return so <= bis
    if stufe == 2:
        # Der nächste Sonntag nach bis liegt schon in einem anderen Monat
        return sonntag(bis + timedelta(days=1)).isoformat()[:7] > zeitraum(tag, 2)
    return date(so.year, 12, 31) <= bis


def offene_wahl(momente, tag):
    """Die älteste fällige Wahl, erst Wochen, dann Monate, dann Jahre. None, wenn nichts zu wählen ist."""
    # Am letzten Tag kommt die Wahl erst nach dem Eintrag
    bis = tag if any(m["datum"] == tag.isoformat() for m in momente) else tag - timedelta(days=1)
    for stufe in (1, 2, 3):
        gruppen = {}
        for m in momente:
            d = date.fromisoformat(m["datum"])
            # Vom Dezember 2026 gibt es nur zwei Tage, da lohnt keine Wahl für Monat und Jahr
            if stufe > 1 and sonntag(d).year == 2026:
                continue
            if m["text"] and m["stufe"] >= stufe - 1 and ist_vorbei(d, stufe, bis):
                gruppen.setdefault(zeitraum(d, stufe), []).append(m)
        for _, gruppe in sorted(gruppen.items()):
            if all(m["stufe"] < stufe for m in gruppe):
                return {"stufe": stufe, "kandidaten": [m["datum"] for m in gruppe]}
    return None


def stand(items, tag=None):
    """Alles für die App aus den Einträgen des Nutzers."""
    tag = tag or heute()
    momente = [
        {"datum": i["SK"].removeprefix(PREFIX), "text": i.get("text", ""), "stufe": int(i.get("stufe", 0))}
        for i in items
        if i["SK"].startswith(PREFIX)
    ]
    momente.sort(key=lambda m: m["datum"])
    return {
        "heute": tag.isoformat(),
        "start": START.isoformat(),
        "momente": momente,
        "offen": tag >= START and all(m["datum"] != tag.isoformat() for m in momente),
        "wahl": offene_wahl(momente, tag),
    }


def todos(items):
    """Offene Glücksmoment-To-dos für die Zahl am Icon und die Mitteilungen, nur für Konten mit To-Do."""
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None or not rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "todo"):
        return []
    s = stand(items)
    offen = [{"SK": PREFIX, "name": "Glücksmoment", "today": 1, "tageszeit": "abends"}] if s["offen"] else []
    wahl = [{"SK": PREFIX, "name": WAHL_NAMEN[s["wahl"]["stufe"]], "today": 1}] if s["wahl"] else []
    return offen + wahl


def load(user_id):
    return stand(query_all(f"USER#{user_id}"))


def save(user_id, datum, body):
    """Trägt einen Moment ein (`text`, nur laufende Woche) oder wählt ihn (`stufe`). Fehler als ValueError."""
    s = load(user_id)
    alt = next((m for m in s["momente"] if m["datum"] == datum), None)
    neu = {"text": "", "stufe": 0, **(alt or {})}
    if "stufe" in body:
        stufe = body["stufe"]
        if alt and stufe in WAHL_NAMEN and alt["stufe"] >= stufe:
            return s  # Doppelt gesendet
        if not s["wahl"] or s["wahl"]["stufe"] != stufe or datum not in s["wahl"]["kandidaten"]:
            raise ValueError("Diese Wahl steht gerade nicht an")
        neu["stufe"] = stufe
    else:
        tag = heute()
        montag = max(START, tag - timedelta(days=tag.weekday()))
        if not montag.isoformat() <= datum <= tag.isoformat():
            raise ValueError("Eintragen geht nur für die laufende Woche")
        date.fromisoformat(datum)
        neu["text"] = str(body.get("text") or "").strip()
        if len(neu["text"]) > 200:
            raise ValueError("Der Text ist zu lang")
        if not neu["text"] and neu["stufe"]:
            raise ValueError("Ein gewählter Moment braucht einen Text")
    table.put_item(
        Item={"PK": f"USER#{user_id}", "SK": PREFIX + datum, "text": neu["text"], "stufe": neu["stufe"]},
    )
    return load(user_id)
