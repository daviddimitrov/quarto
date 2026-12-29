"""Web Push ohne Zusatzbibliothek außer cryptography.

Verschlüsselung nach RFC 8291 (aes128gcm), Anmeldung beim Push-Dienst nach RFC 8292 (VAPID).
Die VAPID-Schlüssel liegen als SecureString in SSM, erzeugt mit `npx web-push generate-vapid-keys --json`.
"""

import base64
import functools
import hashlib
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import boto3
from boto3.dynamodb.conditions import Attr
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

import bauchtagebuch
import dates
import gluecksmomente
import morgen
import rechte
import retro
import tagebuch
from collect_today import AWS_CONFIG, pausiert, query_all, table

VAPID_PARAM = os.environ.get("VAPID_PARAM", "/quarto/vapid")
VAPID_SUB = os.environ.get("VAPID_SUB", "mailto:d.taureck@gmail.com")
# Die gemeinsame App; Hash-Routen wie #/todo/kino
APP_URL = os.environ.get("APP_URL", "https://quarto.daviddimitrov.de/")
HEUTE_URL = APP_URL + "#/todo"


def b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64u(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


@functools.cache
def vapid_keys():
    """{"publicKey": ..., "privateKey": ...} aus SSM, pro Lambda-Instanz gecacht."""
    ssm = boto3.client("ssm", config=AWS_CONFIG)
    return json.loads(ssm.get_parameter(Name=VAPID_PARAM, WithDecryption=True)["Parameter"]["Value"])


# ---------- Krypto ----------


def encrypt(p256dh, auth, payload):
    """Verschlüsselt payload für ein Abo (RFC 8291). Gibt den fertigen Request-Body zurück."""
    ua_public = unb64u(p256dh)
    auth_secret = unb64u(auth)
    as_private = ec.generate_private_key(ec.SECP256R1())
    as_public = as_private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    shared = as_private.exchange(ec.ECDH(), ua_key)

    ikm = HKDF(hashes.SHA256(), 32, salt=auth_secret, info=b"WebPush: info\x00" + ua_public + as_public).derive(shared)
    salt = os.urandom(16)
    cek = HKDF(hashes.SHA256(), 16, salt=salt, info=b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt=salt, info=b"Content-Encoding: nonce\x00").derive(ikm)
    ciphertext = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)

    header = salt + (4096).to_bytes(4, "big") + bytes([len(as_public)]) + as_public
    return header + ciphertext


def vapid_header(endpoint):
    """Authorization-Header mit signiertem JWT für den Push-Dienst des Endpoints."""
    keys = vapid_keys()
    url = urllib.parse.urlparse(endpoint)
    claims = {"aud": f"{url.scheme}://{url.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": VAPID_SUB}
    signing_input = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}).encode()) + "." + b64u(json.dumps(claims).encode())
    private = ec.derive_private_key(int.from_bytes(unb64u(keys["privateKey"]), "big"), ec.SECP256R1())
    r, s = decode_dss_signature(private.sign(signing_input.encode(), ec.ECDSA(hashes.SHA256())))
    jwt = signing_input + "." + b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    return f"vapid t={jwt}, k={keys['publicKey']}"


def send(subscription, message, urgency="normal"):
    """Schickt eine Nachricht an ein Abo. Gibt den HTTP-Status zurück."""
    if not subscription["endpoint"].startswith("https://"):
        raise ValueError("Push-Endpoint muss https sein")
    body = encrypt(subscription["keys"]["p256dh"], subscription["keys"]["auth"], json.dumps(message).encode())
    request = urllib.request.Request(  # noqa: S310 - Schema oben geprüft
        subscription["endpoint"],
        data=body,
        method="POST",
        headers={
            "Authorization": vapid_header(subscription["endpoint"]),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": "43200",
            # "high" stellt sofort zu, "normal" darf Apple bündeln und verzögern, etwa im Stromsparmodus
            "Urgency": urgency,
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310 - Schema oben geprüft
            return response.status
    except urllib.error.HTTPError as e:
        print(f"Push {e.code}: {e.read()[:200]!r}")
        return e.code


# ---------- Abos ----------


def sub_key(user_id, endpoint):
    return {"PK": f"USER#{user_id}", "SK": "PUSH#" + device_id(endpoint)}


def save_subscription(user_id, subscription):
    table.put_item(
        Item={
            **sub_key(user_id, subscription["endpoint"]),
            "endpoint": subscription["endpoint"],
            "keys": {"p256dh": subscription["keys"]["p256dh"], "auth": subscription["keys"]["auth"]},
            "created": datetime.now(ZoneInfo("Europe/Berlin")).isoformat(),
        }
    )


def delete_subscription(user_id, endpoint):
    table.delete_item(Key=sub_key(user_id, endpoint))


def device_id(endpoint):
    """Kennung eines Geräts: die 32 Zeichen im SK des Abos."""
    return hashlib.sha256(endpoint.encode()).hexdigest()[:32]


ABEND_AB = "18:00"


def abend_ab(items):
    """Ab wann Abend-To-dos zählen, aus dem Profil unter den items. Standard 18 Uhr."""
    return next((i.get("abend_ab") for i in items if i["SK"] == "PROFILE"), None) or ABEND_AB


def waits_for_evening(task, now, start):
    """Abend-To-do vor der eingestellten Uhrzeit (deutsche Ortszeit), auch ASAP. Ab 2 Uhr ist neuer Tag."""
    hhmm = f"{now.hour:02d}:{now.minute:02d}"
    return task.get("tageszeit") == "abends" and "02:00" <= hhmm < start


def ohne_auszeit(items):
    """Aufgaben, die heute nicht wegen Urlaub oder Reise ruhen."""
    profile = next((i for i in items if i["SK"] == "PROFILE"), {})
    day = (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)).date().isoformat()
    return [i for i in items if i["SK"].startswith("TASK#") and not pausiert(i, profile, day)]


def all_today(items):
    """Alles auf Heute, mit Tagebüchern, Glücksmomenten und „Morgen planen“, die nicht als Aufgabe gespeichert sind."""
    tasks = [i for i in ohne_auszeit(items) if i.get("today") == 1]
    return (
        tasks + tagebuch.todos(items) + bauchtagebuch.todos(items) + gluecksmomente.todos(items) + morgen.todos(items)
    )


def visible_today(items):
    """Aufgaben auf Heute ohne die Abend-To-dos, die noch warten."""
    now = datetime.now(ZoneInfo("Europe/Berlin"))
    start = abend_ab(items)
    return [i for i in all_today(items) if not waits_for_evening(i, now, start)]


def open_today_count(items):
    """Zahl am App-Icon: wie Heute, also Privates immer und Arbeit nur werktags, wartende Abend-To-dos nicht.
    Bis 2 Uhr gilt der Vortag."""
    weekday = (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)).weekday() < 5
    return sum(1 for i in visible_today(items) if i.get("kontext", "privat") == "privat" or weekday)


def send_to_user(user_id, message, items=None, urgency="high"):
    """Schickt an alle Geräte des Nutzers. Abgelaufene Abos (404, 410) werden gelöscht."""
    items = items if items is not None else query_all(f"USER#{user_id}")
    # Zahl am App-Icon: offene private Aufgaben von heute, der Service Worker setzt sie
    message = {**message, "badge": open_today_count(items)}
    sent = 0
    for sub in [i for i in items if i["SK"].startswith("PUSH#")]:
        status = send(sub, message, urgency)
        if status in (404, 410):
            delete_subscription(user_id, sub["endpoint"])
        elif 200 <= status < 300:
            sent += 1
    return sent


# ---------- Aktionen des anderen ----------

# Warteschlange: PK NEWS, SK <kind>#<id>. Essen und Gekocht schreibt die Einkaufs-API (einkauf/news.py),
# neue gemeinsame Filme und geplante Dates die To-Do-API. Wird etwas vorher wieder entfernt, ist der Eintrag weg.
NEWS = "NEWS"
# Etwas unter 30 Minuten, damit der 15-Minuten-Takt nicht knapp verfehlt wird
NEWS_WAIT = 29 * 60


def add_news(login, kind, item_id, name):
    """Merkt eine Aktion für die Sammelnachricht. Darf die Aktion selbst nie scheitern lassen."""
    try:
        table.put_item(
            Item={
                "PK": NEWS,
                "SK": f"{kind}#{item_id}",
                "by": login,
                "kind": kind,
                "name": name,
                "at": int(time.time()),
            }
        )
    except Exception as e:
        print(f"Sammelnachricht nicht vorgemerkt: {e}")


def remove_news(kind, item_id):
    try:
        table.delete_item(Key={"PK": NEWS, "SK": f"{kind}#{item_id}"})
    except Exception as e:
        print(f"Sammelnachricht nicht entfernt: {e}")


def news_message(who, news):
    """Eine kurze Nachricht zu einem Bereich: nur die Zahl, Namen stehen in der App."""
    labels = {
        "meal": ("Essen geplant", "{} Essen geplant"),
        "cooked": ("Essen gekocht", "{} Essen gekocht"),
        "media": ("Neu in Kino & TV", "{} neu in Kino & TV"),
        "date": ("Date geplant", "{} Dates geplant"),
    }
    kinds = {n["kind"] for n in news}
    one, many = labels[min(kinds)] if len(kinds) == 1 else ("", "{} Neuigkeiten")
    view = "#/freizeit/dates" if "date" in kinds else "#/einkauf/dinner"
    if kinds == {"media"}:
        view = "#/freizeit/kino"
    return {
        "title": f"{who}: {one if len(news) == 1 else many.format(len(news))}",
        "body": "",
        "url": APP_URL + view,
        # Je Bereich eigener Tag, sonst ersetzt Freizeit die Mitteilung vom Einkauf
        "tag": "quarto-partner-" + view.split("/")[1],
    }


def send_news(profiles):
    """Schickt je Person, deren älteste Aktion 30 Minuten her ist, eine Nachricht je Bereich an alle anderen."""
    by_login = {}
    for item in query_all(NEWS):
        by_login.setdefault(item["by"], []).append(item)
    results = {}
    for login, news in by_login.items():
        if min(n["at"] for n in news) > time.time() - NEWS_WAIT:
            continue
        for profile in profiles:
            name = str(profile.get("name", ""))
            if name.lower() == login:
                continue
            erlaubt = rechte.bereiche({"cognito:groups": profile.get("rolle")})
            user_id = profile["PK"].removeprefix("USER#")
            for schalter, rechte_je_art in (
                ("partner_push", {"meal": "dinner", "cooked": "dinner"}),
                ("push_freizeit", {"media": "kino", "date": "dates"}),
            ):
                visible = [
                    n for n in news if n["kind"] in rechte_je_art and rechte.darf(erlaubt, rechte_je_art[n["kind"]])
                ]
                if visible and profile.get(schalter, True):
                    message = news_message(login.capitalize(), visible)
                    results[user_id] = results.get(user_id, 0) + send_to_user(user_id, message)
        for n in news:
            table.delete_item(Key={"PK": NEWS, "SK": n["SK"]})
    return results


def send_dates(profiles):
    """Date Nights an alle, die den Bereich dürfen. Unabhängig von Urlaub, wie früher der Telegram-Bot."""
    messages = dates.nachrichten(APP_URL + "#/freizeit/dates")
    results = {}
    for profile in profiles:
        if not profile.get("push_freizeit", True):
            continue
        if messages and rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "dates"):
            user_id = profile["PK"].removeprefix("USER#")
            results[user_id] = [send_to_user(user_id, m) for m in messages]
    return results


# ---------- Retro Romantico ----------


def send_retro(profiles):
    """Start und Erinnerung an alle, die noch nicht ausgefüllt haben."""
    messages = retro.erinnerungen(profiles, APP_URL + "#/freizeit/retro")
    an = {p["PK"].removeprefix("USER#") for p in profiles if p.get("push_freizeit", True)}
    return {user_id: send_to_user(user_id, m) for user_id, m in messages.items() if user_id in an}


def send_retro_bereit():
    """Beide sind fertig. Darf das Speichern der letzten Antwort nie scheitern lassen."""
    try:
        profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
        an = {p["PK"].removeprefix("USER#") for p in profiles if p.get("push_freizeit", True)}
        for user_id, _ in retro.teilnehmer(profiles):
            if user_id in an:
                send_to_user(user_id, retro.nachricht("Eure Retro ist bereit", APP_URL + "#/freizeit/retro"))
    except Exception as e:
        print(f"Retro-Mitteilung nicht gesendet: {e}")


# ---------- To-Do morgens und abends ----------

MORGENS_UM = "07:30"


def morgens_um(profile):
    """Uhrzeit der Morgenmitteilung. Ohne eigene Wahl gilt die aus den früheren freien Erinnerungen."""
    alt = (n["time"] for n in profile.get("notifications") or [] if n.get("kind") == "morgen")
    return profile.get("morgens_um") or next(alt, MORGENS_UM)


def morning_message(items, today):
    """Zahl der ASAP-Aufgaben auf heute und Deadlines bis heute, Arbeit nur werktags. None, wenn nichts ansteht."""
    now = datetime.now(ZoneInfo("Europe/Berlin"))
    start = abend_ab(items)
    count = 0
    for t in ohne_auszeit(items):
        if t.get("inaktiv") or waits_for_evening(t, now, start):
            continue
        if t.get("kontext", "privat") != "privat" and now.weekday() >= 5:
            continue
        if t.get("long_term"):
            count += bool(t.get("deadline") and t["deadline"] <= today)
        elif int(t.get("priority") or 0) == 1:
            count += bool(t.get("today") == 1 or (t.get("due_date") and t["due_date"] <= today))
    if not count:
        return None
    title = "1 wichtiges To-do" if count == 1 else f"{count} wichtige To-dos"
    return {"title": title, "body": "", "url": HEUTE_URL}


def evening_message(items):
    """Zur Abend-Uhrzeit: alles Private, was heute noch offen ist. None, wenn alles erledigt ist."""
    tasks = [i for i in all_today(items) if i.get("kontext", "privat") == "privat"]
    if not tasks:
        return None
    minutes = sum(int(t.get("duration") or 0) for t in tasks)
    title = f"Noch {len(tasks)} To-do{'s' if len(tasks) > 1 else ''}" + (f" · {minutes} min" if minutes else "")
    return {"title": title, "body": "", "url": HEUTE_URL}


def lambda_handler(event, context):
    """Läuft alle 15 Minuten (EventBridge Scheduler, Europe/Berlin) und schickt,
    was ein Nutzer für dieses Viertelstunden-Fenster eingestellt hat."""
    now = datetime.now(ZoneInfo("Europe/Berlin"))
    slot = f"{now.hour:02d}:{now.minute - now.minute % 15:02d}"
    today = now.date().isoformat()
    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    news = send_news(profiles)
    if news:
        print(json.dumps({"partner": news}))
    if slot == dates.ERINNERN_UM:
        print(json.dumps({"dates": send_dates(profiles), "retro": send_retro(profiles)}))
    results = {}
    for profile in profiles:
        morning = slot == morgens_um(profile)
        evening = slot == (profile.get("abend_ab") or ABEND_AB)
        if not profile.get("push_todo", True) or not (morning or evening):
            continue
        user_id = profile["PK"].removeprefix("USER#")
        items = query_all(profile["PK"])
        message = evening_message(items) if evening else morning_message(items, today)
        results[user_id] = send_to_user(user_id, message, items) if message else "nichts"
    print(json.dumps({"slot": slot, **results}))
    return results


# ---------- Kostenwarnung ----------


def alert_users():
    """Empfänger der Kostenwarnung: Login-Namen aus ALERT_USERS (beim Deploy = FINANZEN_USERS),
    übersetzt in Nutzer-IDs über den Namen im Profil (wie api.user_from_token)."""
    logins = {u.strip().lower() for u in os.environ.get("ALERT_USERS", "").split(",") if u.strip()}
    if not logins:
        return []
    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    return [p["PK"].removeprefix("USER#") for p in profiles if str(p.get("name", "")).lower() in logins]


def alert_handler(event, context):
    """AWS Budgets meldet über SNS, dass die Monatskosten das Limit überschreiten (oder es laut Prognose werden)."""
    sent = {}
    for record in event.get("Records", []):
        # Der Text von Budgets ist lang und englisch, er steht nur im Log
        print(json.dumps({"budget": record.get("Sns", {}).get("Message")}))
        message = {"title": "AWS-Kosten zu hoch", "body": "", "url": APP_URL, "tag": "quarto-kosten"}
        for user_id in alert_users():
            sent[user_id] = sent.get(user_id, 0) + send_to_user(user_id, message, urgency="normal")
    print(json.dumps({"alert": sent}))
    return sent
