"""Google-Kalender: Termine eines Tages für „Morgen planen“ und „Planen“, nur lesend.

Ein Apps Script im Google-Konto des Nutzers (todo/backend/google-kalender.gs) liefert die Termine. Seine Adresse ist
geheim und liegt in SSM (siehe README). Termine werden nie gespeichert, sondern bei jedem Öffnen geholt.
"""

import json
import os
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import boto3

from collect_today import AWS_CONFIG

URL_PARAM = os.environ.get("KALENDER_PARAM", "/quarto/google-kalender")
BERLIN = ZoneInfo("Europe/Berlin")
# Apps Script antwortet ab und zu mit 404 oder einer HTML-Seite, der nächste Versuch klappt meist.
# Sekunden je Versuch, zusammen unter dem Lambda-Limit von 25 s
VERSUCHE = (9, 6, 5)


def adresse():
    """Adresse des Apps Scripts aus SSM. None, solange nichts eingerichtet ist."""
    ssm = boto3.client("ssm", config=AWS_CONFIG)
    params = ssm.get_parameters(Names=[URL_PARAM], WithDecryption=True)["Parameters"]
    return params[0]["Value"].strip() if params else None


def anfrage(url, sekunden):
    if not url.startswith("https://script.google.com/"):
        raise ValueError("Keine Apps-Script-Adresse")
    with urllib.request.urlopen(url, timeout=sekunden) as response:  # noqa: S310 - oben auf https geprüft
        return json.loads(response.read())


def termin(event, tag):
    """Ein Termin für die App oder None, wenn er nicht an diesem Tag liegt."""
    basis = {"name": event["name"] or "Ohne Titel", "wer": event["wer"] or None}
    if event["ganztag"]:
        # Das Ende ganztägiger Termine ist bei Google der Tag danach
        return {**basis, "von": None, "bis": None} if event["start"] <= tag.isoformat() < event["ende"] else None
    von, bis = (datetime.fromisoformat(event[k]).astimezone(BERLIN) for k in ("start", "ende"))
    anfang, ende = grenzen(tag)
    if von >= ende or bis < anfang or (bis == anfang and von < anfang):
        return None
    if von <= anfang and bis >= ende:
        return {**basis, "von": None, "bis": None}
    return {**basis, "von": f"{max(von, anfang):%H:%M}", "bis": f"{bis:%H:%M}"}


def grenzen(tag):
    return tuple(datetime.combine(t, datetime.min.time(), BERLIN) for t in (tag, tag + timedelta(days=1)))


def termine(tag: date):
    """Alle Termine des Tages, ganztägige zuerst. `fehler`: mindestens ein Kalender war nicht lesbar."""
    url = adresse()
    if url is None:
        return {"termine": [], "fehler": False}
    von, bis = (g.isoformat() for g in grenzen(tag))
    for nummer, sekunden in enumerate(VERSUCHE):
        if nummer:
            time.sleep(1)
        try:
            daten = anfrage(f"{url}?{urllib.parse.urlencode({'von': von, 'bis': bis})}", sekunden)
            break
        except Exception as e:  # Google weg oder Zugang entzogen: Planen muss trotzdem gehen
            # Ohne Meldungstext, darin könnte die geheime Adresse stehen
            print(f"Google-Kalender nicht lesbar, Versuch {nummer + 1}: {type(e).__name__} {getattr(e, 'code', '')}")
    else:
        return {"termine": [], "fehler": True}
    if daten["fehlt"]:
        print(f"Google-Kalender: {len(daten['fehlt'])} nicht gefunden")
    gefunden = {}
    for event in daten["events"]:
        t = termin(event, tag)
        # Derselbe Termin in mehreren Kalendern erscheint einmal, der erste Kalender gewinnt
        if t:
            gefunden.setdefault((event["uid"], t["von"]), t)
    return {
        "termine": sorted(gefunden.values(), key=lambda t: (t["von"] or "", t["name"])),
        "fehler": bool(daten["fehlt"]),
    }
