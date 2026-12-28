"""Google-Kalender: Termine eines Tages für „Morgen planen“, nur lesend.

Ein Google-Dienstkonto liest die Kalender, die für seine Adresse freigegeben sind. Schlüssel und Kalender-IDs liegen
in SSM (siehe README), nichts davon steht im Repo. Termine werden nie gespeichert, sondern bei jedem Öffnen geholt.
"""

import base64
import json
import os
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import boto3
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

from collect_today import AWS_CONFIG

KEY_PARAM = os.environ.get("KALENDER_KEY_PARAM", "/quarto/google-kalender")
IDS_PARAM = os.environ.get("KALENDER_IDS_PARAM", "/quarto/google-kalender-ids")
TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - Adresse, kein Passwort
API = "https://www.googleapis.com/calendar/v3/calendars"
SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly"
BERLIN = ZoneInfo("Europe/Berlin")

_token = {"wert": None, "bis": 0}


def zugang():
    """(Schlüssel, [(Kalender-ID, Name oder None)]) aus SSM. None, solange nichts eingerichtet ist."""
    ssm = boto3.client("ssm", config=AWS_CONFIG)
    params = ssm.get_parameters(Names=[KEY_PARAM, IDS_PARAM], WithDecryption=True)["Parameters"]
    werte = {p["Name"]: p["Value"] for p in params}
    if len(werte) < 2:
        return None
    kalender = [zeile.strip().partition("=") for zeile in werte[IDS_PARAM].split(",") if zeile.strip()]
    return json.loads(werte[KEY_PARAM]), [(kid.strip(), wer.strip() or None) for kid, _, wer in kalender]


def b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")


def anfrage(url, daten=None, headers=None):
    request = urllib.request.Request(url, data=daten, headers=headers or {})  # noqa: S310 - feste https-URLs
    with urllib.request.urlopen(request, timeout=6) as response:  # noqa: S310 - feste https-URLs
        return json.loads(response.read())


def token(key):
    """Zugriffstoken gegen ein signiertes JWT, gilt eine Stunde und bleibt so lange im Speicher."""
    jetzt = int(time.time())
    if _token["bis"] > jetzt + 60:
        return _token["wert"]
    claims = {"iss": key["client_email"], "scope": SCOPE, "aud": TOKEN_URL, "iat": jetzt, "exp": jetzt + 3600}
    teil = b".".join(b64u(json.dumps(x).encode()) for x in ({"alg": "RS256", "typ": "JWT"}, claims))
    privat = serialization.load_pem_private_key(key["private_key"].encode(), None)
    jwt = teil + b"." + b64u(privat.sign(teil, padding.PKCS1v15(), hashes.SHA256()))
    body = {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt.decode()}
    antwort = anfrage(TOKEN_URL, urllib.parse.urlencode(body).encode())
    _token.update(wert=antwort["access_token"], bis=jetzt + antwort["expires_in"])
    return _token["wert"]


def termin(event, tag, wer):
    """Ein Termin für die App oder None, wenn er nicht an diesem Tag liegt, abgesagt oder abgelehnt ist."""
    abgelehnt = any(a.get("self") and a.get("responseStatus") == "declined" for a in event.get("attendees") or [])
    if event.get("status") == "cancelled" or event.get("eventType") == "workingLocation" or abgelehnt:
        return None
    basis = {"name": event.get("summary") or "Ohne Titel", "wer": wer}
    if "date" in event["start"]:
        # Das Ende ganztägiger Termine ist bei Google der Tag danach
        if not event["start"]["date"] <= tag.isoformat() < event["end"]["date"]:
            return None
        return {**basis, "von": None, "bis": None}
    von, bis = (datetime.fromisoformat(event[k]["dateTime"]).astimezone(BERLIN) for k in ("start", "end"))
    anfang = datetime.combine(tag, datetime.min.time(), BERLIN)
    ende = datetime.combine(tag + timedelta(days=1), datetime.min.time(), BERLIN)
    if von >= ende or bis < anfang or (bis == anfang and von < anfang):
        return None
    if von <= anfang and bis >= ende:
        return {**basis, "von": None, "bis": None}
    return {**basis, "von": f"{max(von, anfang):%H:%M}", "bis": f"{bis:%H:%M}"}


def termine(tag: date):
    """Alle Termine des Tages, ganztägige zuerst. `fehler`: mindestens ein Kalender war nicht lesbar."""
    daten = zugang()
    if daten is None:
        return {"termine": [], "fehler": False}
    key, kalender = daten
    gefunden, fehler = {}, False
    for kid, wer in kalender:
        query = urllib.parse.urlencode(
            {
                "timeMin": datetime.combine(tag, datetime.min.time(), BERLIN).isoformat(),
                "timeMax": datetime.combine(tag + timedelta(days=1), datetime.min.time(), BERLIN).isoformat(),
                "singleEvents": "true",
                "maxResults": 100,
            }
        )
        try:
            url = f"{API}/{urllib.parse.quote(kid, safe='')}/events?{query}"
            events = anfrage(url, headers={"Authorization": f"Bearer {token(key)}"})["items"]
        except Exception as e:  # ein gesperrter Kalender darf die anderen nicht verdecken
            # Ohne Kalender-ID und Adresse, beides sind private Daten
            print(f"Kalender {wer or 'ohne Namen'} nicht lesbar: {type(e).__name__} {getattr(e, 'code', '')}")
            fehler = True
            continue
        for event in events:
            t = termin(event, tag, wer)
            # Derselbe Termin in mehreren Kalendern erscheint einmal, der erste Kalender gewinnt
            if t:
                gefunden.setdefault((event.get("iCalUID"), t["von"]), t)
    return {"termine": sorted(gefunden.values(), key=lambda t: (t["von"] or "", t["name"])), "fehler": fehler}
