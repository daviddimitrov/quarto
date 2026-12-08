"""Stündlich: in Quarto abgehakte Arbeits-To-dos an das Claude-Projekt „Deloitte“ melden.

Das Projekt hat eine geplante Aufgabe mit API-Auslöser. Jeder Anstoß startet dort einen Lauf und kostet Nutzung,
deshalb gebündelt höchstens einmal pro Stunde und nur, wenn seit dem letzten Mal etwas abgehakt wurde. Was das
Projekt selbst über den Connector abgehakt hat (quelle "mcp"), meldet es sich nicht zurück.
Ohne DELOITTE_FIRE_URL und DELOITTE_FIRE_TOKEN (GitHub-Secrets) passiert nichts.
"""

import json
import os
import urllib.request

import api
from collect_today import query_all, table


def neu_erledigt(uid, seit):
    items = [
        i
        for i in query_all(f"USER#{uid}")
        if i["SK"].startswith("DONE#")
        and i.get("kontext") == "arbeit"
        and i.get("quelle") != "mcp"
        and i.get("done_at", "") > seit
    ]
    return sorted(items, key=lambda i: i["done_at"])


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


def handler(event, context):
    url, token = os.environ.get("DELOITTE_FIRE_URL", ""), os.environ.get("DELOITTE_FIRE_TOKEN", "")
    uid = api.user_id_for(os.environ.get("HAUSHALT_USER", ""))
    if not (url and token and uid):
        return None
    profile = api.get_profile(uid) or {}
    neu = neu_erledigt(uid, profile.get("deloitte_bis", ""))
    if not neu:
        return None
    zeilen = [f"- {i['name']} (id {i['task_id']}, erledigt {i['done_at'][:16]})" for i in neu]
    fire(url, token, "In Quarto abgehakte Arbeits-To-dos:\n" + "\n".join(zeilen))
    # Erst nach erfolgreichem Anstoß weiterrücken, sonst kommt alles in der nächsten Stunde noch einmal
    table.update_item(
        Key={"PK": f"USER#{uid}", "SK": "PROFILE"},
        UpdateExpression="SET deloitte_bis = :b",
        ExpressionAttributeValues={":b": neu[-1]["done_at"]},
    )
    return len(neu)
