"""Mitteilung bei jeder neuen Anmeldung mit Passwort.

Cognito ruft `lambda_handler` nach jeder erfolgreichen Anmeldung auf (Post-Authentication-Trigger), nicht beim
stillen Erneuern des Tokens. Cognito wartet höchstens 5 Sekunden und lässt den Login scheitern, wenn der Trigger
hängt oder einen Fehler wirft. Deshalb ruft der Trigger sich selbst asynchron auf und kehrt sofort zurück. Das
Senden passiert im zweiten Aufruf, und jeder Fehler wird nur geloggt.
"""

import functools
import json
from datetime import datetime
from zoneinfo import ZoneInfo

import boto3
from boto3.dynamodb.conditions import Attr

import push
from collect_today import AWS_CONFIG, table


@functools.cache
def lambda_client():
    return boto3.client("lambda", config=AWS_CONFIG)


def user_id_for(login):
    """Profil zum Cognito-Namen, Groß- und Kleinschreibung egal (wie in api.py)."""
    login = (login or "").lower()
    if not login:
        return None
    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    match = next((i for i in profiles if i["name"].lower() == login), None)
    return match["PK"].removeprefix("USER#") if match else None


def login_message(now):
    return {
        "title": "Neue Anmeldung bei Quarto",
        "body": f"Heute um {now:%H:%M} Uhr hat sich jemand mit deinem Konto angemeldet. "
        "Warst du das nicht? Dann in To-Do unter Einstellungen auf allen Geräten abmelden und das Passwort ändern.",
        "url": push.APP_URL,
        # Eigener Tag: ersetzt nicht die Mitteilung mit dem Stand von Heute
        "tag": "quarto-login",
    }


def notify(login):
    user_id = user_id_for(login)
    if not user_id:
        return 0
    return push.send_to_user(user_id, login_message(datetime.now(ZoneInfo("Europe/Berlin"))))


def lambda_handler(event, context):
    if "notify" in event:
        try:
            sent = notify(event["notify"])
            print(json.dumps({"login": True, "sent": sent}))
        except Exception as e:  # eine fehlende Mitteilung darf nichts kaputtmachen
            print(f"Login-Mitteilung fehlgeschlagen: {e!r}")
        return {"ok": True}

    # Aufruf von Cognito: nur anstoßen, das Event unverändert zurückgeben
    try:
        lambda_client().invoke(
            FunctionName=context.invoked_function_arn,
            InvocationType="Event",
            Payload=json.dumps({"notify": event.get("userName", "")}).encode(),
        )
    except Exception as e:  # der Login selbst muss immer klappen
        print(f"Login-Mitteilung nicht angestoßen: {e!r}")
    return event
