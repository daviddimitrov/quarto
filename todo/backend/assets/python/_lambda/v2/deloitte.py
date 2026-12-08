"""Stündlich: in Quarto neue, geänderte, abgehakte und gelöschte Arbeits-To-dos an das Claude-Projekt „Deloitte“.

Das Projekt hat eine geplante Aufgabe mit API-Auslöser. Jeder Anstoß startet dort einen Lauf und kostet Nutzung,
deshalb gebündelt höchstens einmal pro Stunde und nur, wenn sich seit dem letzten Mal etwas getan hat. Was das
Projekt selbst über den Connector getan hat (quelle "mcp"), meldet es sich nicht zurück.
Ohne DELOITTE_FIRE_URL und DELOITTE_FIRE_TOKEN (GitHub-Secrets) passiert nichts.
"""

import json
import os
import urllib.error
import urllib.request

import api
import push
from collect_today import table
from mcp import aenderungen


def fire(url, token, text):
    if not url.startswith("https://api.anthropic.com/"):
        raise ValueError("DELOITTE_FIRE_URL muss auf api.anthropic.com zeigen")
    req = urllib.request.Request(  # noqa: S310 - Schema oben geprüft
        url,
        data=json.dumps({"text": text}).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "anthropic-version": "2026-10-21",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=10) as r:  # noqa: S310 - Schema oben geprüft
        return r.status


def status(uid, text):
    """Letztes Ergebnis am Profil, lesbar über das Connector-Werkzeug deloitte_status (keine Log-Einsicht nötig)."""
    print(json.dumps({"deloitte": text}, ensure_ascii=False))
    if uid:
        stamp = api.datetime.now(api.ZoneInfo("Europe/Berlin")).isoformat(timespec="seconds")
        table.update_item(
            Key={"PK": f"USER#{uid}", "SK": "PROFILE"},
            UpdateExpression="SET deloitte_status = :s",
            ExpressionAttributeValues={":s": f"{stamp} {text}"[:500]},
        )


def handler(event, context):
    # Secrets per Hand kopiert: Leerzeichen, Zeilenumbruch oder ein mitkopiertes „Bearer“ abfangen
    url = os.environ.get("DELOITTE_FIRE_URL", "").strip()
    token = os.environ.get("DELOITTE_FIRE_TOKEN", "").strip().removeprefix("Bearer ").strip()
    uid = api.user_id_for(os.environ.get("HAUSHALT_USER", ""))
    if not (url and token and uid):
        status(uid, f"aus: url={bool(url)} token={bool(token)} nutzer={bool(uid)}")
        return None
    profile = api.get_profile(uid) or {}
    neu = aenderungen(uid, profile.get("deloitte_bis", ""), ohne_quelle="mcp")
    if not neu:
        return None
    zeilen = [f"- {a['art']}: {a['name']} (id {a['id']}, {a['zeit'][:16]})" for a in neu]
    try:
        fire(url, token, "Änderungen an Arbeits-To-dos in Quarto:\n" + "\n".join(zeilen))
    except Exception as e:
        # Ohne Log-Zugriff soll David sehen, was schiefging. Nächste Stunde kommt alles noch einmal.
        detail = e.read().decode(errors="replace") if isinstance(e, urllib.error.HTTPError) else ""
        fehler = f"fehler: {e} {detail}"
        # Push nur bei neuem Fehler, sonst käme dieselbe Meldung jede Stunde
        if fehler[:400] not in profile.get("deloitte_status", ""):
            message = {"title": "Quarto → Deloitte fehlgeschlagen", "body": fehler[:200], "tag": "quarto-deloitte"}
            push.send_to_user(uid, {**message, "url": push.APP_URL}, urgency="normal")
        status(uid, fehler)
        raise
    status(uid, f"angestoßen: {len(neu)} Einträge")
    # Erst nach erfolgreichem Anstoß weiterrücken, sonst kommt alles in der nächsten Stunde noch einmal
    table.update_item(
        Key={"PK": f"USER#{uid}", "SK": "PROFILE"},
        UpdateExpression="SET deloitte_bis = :b",
        ExpressionAttributeValues={":b": neu[-1]["zeit"]},
    )
    return len(neu)
