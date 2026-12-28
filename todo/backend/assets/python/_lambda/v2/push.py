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
import tagebuch
from collect_today import AWS_CONFIG, pausiert, query_all, table

VAPID_PARAM = os.environ.get("VAPID_PARAM", "/quarto/vapid")
VAPID_SUB = os.environ.get("VAPID_SUB", "mailto:d.taureck@gmail.com")
# Die gemeinsame App; Hash-Routen wie #/todo/kino
APP_URL = os.environ.get("APP_URL", "https://quarto.daviddimitrov.de/")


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
    """Kennung eines Geräts: dieselben 32 Zeichen wie im SK des Abos, das Frontend rechnet sie genauso."""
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


def notify_status(user_id, exclude_device=None):
    """Nach einer Änderung von außen (Mac, Siri): Stand von Heute als Mitteilung, damit die Zahl am Icon stimmt.
    Das Gerät, von dem die Änderung kam, bekommt nichts, dort ist die App ja offen."""
    items = query_all(f"USER#{user_id}")
    waiting = len(all_today(items)) > len(visible_today(items))
    done = "Für jetzt alles erledigt" if waiting else "Heute alles erledigt"
    message = open_message(items) or {"title": done, "body": "", "url": APP_URL}
    return send_to_user(
        user_id, {**message, "tag": "quarto-status"}, items, exclude_device=exclude_device, urgency="high"
    )


def send_to_user(user_id, message, items=None, exclude_device=None, urgency="high"):
    """Schickt an alle Geräte des Nutzers. Abgelaufene Abos (404, 410) werden gelöscht."""
    items = items if items is not None else query_all(f"USER#{user_id}")
    # Zahl am App-Icon: offene private Aufgaben von heute, der Service Worker setzt sie
    message = {**message, "badge": open_today_count(items)}
    sent = 0
    for sub in [i for i in items if i["SK"].startswith("PUSH#")]:
        if exclude_device and sub["SK"] == f"PUSH#{exclude_device}":
            continue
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
    """Eine Nachricht aus allem, was eine Person gesammelt hat."""
    parts = []
    for kind, one, many in (
        ("meal", "Essen geplant", "{} Essen geplant"),
        ("cooked", "Gekocht", "{} Essen gekocht"),
        ("media", "Neuer Film", "{} neue Filme"),
        ("date", "Date geplant", "{} Dates geplant"),
    ):
        names = [n["name"] for n in sorted(news, key=lambda n: n["at"]) if n["kind"] == kind]
        if not names:
            continue
        # Serien stehen mit in der Liste, dann passt „Film“ nicht
        if kind == "media" and any(n["SK"].startswith("media#tv-") for n in news):
            labels = ("Neu in Kino & TV", "{} neu in Kino & TV")
        else:
            labels = (one, many)
        parts.append((labels[0] if len(names) == 1 else labels[1].format(len(names)), ", ".join(names)))
    body = " · ".join([parts[0][1], *(f"{label}: {names}" for label, names in parts[1:])])
    kinds = {n["kind"] for n in news}
    view = {"media": "#/freizeit/kino", "date": "#/freizeit/dates"}.get(kinds.pop()) if len(kinds) == 1 else None
    return {
        "title": f"{who}: {parts[0][0]}",
        "body": body,
        "url": APP_URL + (view or "#/einkauf/dinner"),
        "tag": "quarto-partner",
    }


def send_news(profiles):
    """Schickt je Person, deren älteste Aktion 30 Minuten her ist, eine Nachricht an alle anderen."""
    by_login = {}
    for item in query_all(NEWS):
        by_login.setdefault(item["by"], []).append(item)
    results = {}
    for login, news in by_login.items():
        if min(n["at"] for n in news) > time.time() - NEWS_WAIT:
            continue
        for profile in profiles:
            name = str(profile.get("name", ""))
            if name.lower() == login or not profile.get("partner_push", True):
                continue
            erlaubt = rechte.bereiche({"cognito:groups": profile.get("rolle")})
            visible = [
                n for n in news if rechte.darf(erlaubt, {"media": "kino", "date": "dates"}.get(n["kind"], "dinner"))
            ]
            if visible:
                user_id = profile["PK"].removeprefix("USER#")
                results[user_id] = send_to_user(user_id, news_message(login.capitalize(), visible))
        for n in news:
            table.delete_item(Key={"PK": NEWS, "SK": n["SK"]})
    return results


def send_dates(profiles):
    """Date Nights an alle, die den Bereich dürfen. Unabhängig von Urlaub, wie früher der Telegram-Bot."""
    messages = dates.nachrichten(APP_URL + "#/freizeit/dates")
    results = {}
    for profile in profiles:
        if messages and rechte.darf(rechte.bereiche({"cognito:groups": profile.get("rolle")}), "dates"):
            user_id = profile["PK"].removeprefix("USER#")
            results[user_id] = [send_to_user(user_id, m) for m in messages]
    return results


# ---------- Morgennachricht ----------


def morning_message(items, today):
    """ASAP-Aufgaben auf heute und Deadlines bis heute. None, wenn nichts ansteht."""
    now = datetime.now(ZoneInfo("Europe/Berlin"))
    start = abend_ab(items)
    tasks = [i for i in ohne_auszeit(items) if not i.get("inaktiv") and not waits_for_evening(i, now, start)]
    asap = [
        t["name"]
        for t in tasks
        if int(t.get("priority") or 0) == 1
        and not t.get("long_term")
        and (t.get("today") == 1 or (t.get("due_date") and t["due_date"] <= today))
    ]
    due = [t for t in tasks if t.get("long_term") and t.get("deadline") and t["deadline"] <= today]
    lines = []
    if asap:
        lines.append("ASAP: " + ", ".join(asap))
    if due:
        today_names = [t["name"] for t in due if t["deadline"] == today]
        late_names = [t["name"] for t in due if t["deadline"] < today]
        if today_names:
            lines.append("Deadline heute: " + ", ".join(today_names))
        if late_names:
            lines.append("Deadline verpasst: " + ", ".join(late_names))
    if not lines:
        return None
    # iOS hängt den App-Namen selbst an ("… from Quarto"), deshalb steht der wichtigste Punkt im Titel
    return {"title": lines[0], "body": "\n".join(lines[1:]), "url": APP_URL}


DEFAULT_NOTIFICATIONS = [
    {"time": "07:30", "days": "taeglich", "kind": "morgen"},
    {"time": "19:00", "days": "taeglich", "kind": "offen"},
]
DAYS = {"taeglich": range(7), "werktags": range(5), "wochenende": (5, 6)}
KINDS = ("morgen", "offen", "aufwand")


def notifications_of(profile):
    return profile.get("notifications") or DEFAULT_NOTIFICATIONS


def open_message(items):
    """Offene private Aufgaben von heute. None, wenn alles erledigt ist."""
    open_tasks = sorted(
        [i for i in visible_today(items) if i.get("kontext", "privat") == "privat"],
        key=lambda t: (int(t.get("priority") or 99), t.get("ordnung", 0)),
    )
    if not open_tasks:
        return None
    minutes = sum(int(t.get("duration") or 0) for t in open_tasks)
    count = "Noch eine Aufgabe" if len(open_tasks) == 1 else f"Noch {len(open_tasks)} Aufgaben"
    title = count + (f" · {minutes} min" if minutes else "")
    return {"title": title, "body": ", ".join(t["name"] for t in open_tasks), "url": APP_URL}


def effort_message(items):
    """Nur die Minuten der offenen privaten Aufgaben von heute. None, wenn nichts offen ist."""
    open_tasks = [i for i in visible_today(items) if i.get("kontext", "privat") == "privat"]
    if not open_tasks:
        return None
    minutes = sum(int(t.get("duration") or 0) for t in open_tasks)
    return {"title": f"Heute {minutes} min", "body": "", "url": APP_URL}


def evening_message(items):
    """Zur Abend-Uhrzeit: die Abend-To-dos von Heute. None, wenn es keine gibt."""
    weekday = datetime.now(ZoneInfo("Europe/Berlin")).weekday() < 5
    tasks = [
        i
        for i in all_today(items)
        if i.get("tageszeit") == "abends" and (i.get("kontext", "privat") == "privat" or weekday)
    ]
    if not tasks:
        return None
    minutes = sum(int(t.get("duration") or 0) for t in tasks)
    count = "1 Aufgabe" if len(tasks) == 1 else f"{len(tasks)} Aufgaben"
    title = f"Abends: {count}" + (f" · {minutes} min" if minutes else "")
    return {"title": title, "body": ", ".join(t["name"] for t in tasks), "url": APP_URL}


def build_message(kind, items, today):
    if kind == "offen":
        return open_message(items)
    if kind == "aufwand":
        return effort_message(items)
    return morning_message(items, today)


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
        print(json.dumps({"dates": send_dates(profiles)}))
    results = {}
    for profile in profiles:
        user_id = profile["PK"].removeprefix("USER#")
        due = [
            n
            for n in notifications_of(profile)
            if n.get("time") == slot and now.weekday() in DAYS.get(n.get("days"), ())
        ]
        evening = slot == (profile.get("abend_ab") or ABEND_AB)
        if not due and not evening:
            continue
        items = query_all(profile["PK"])
        sent = []
        for n in due:
            message = build_message(n.get("kind"), items, today)
            sent.append(send_to_user(user_id, message, items) if message else "nichts")
        # Eigene Mitteilung zur selben Zeit zeigt die Abend-To-dos schon mit, sonst kämen zwei fast gleiche
        if evening and any(s != "nichts" for s in sent):
            sent.append("Abend in eigener Mitteilung")
        elif evening:
            message = evening_message(items)
            sent.append(send_to_user(user_id, message, items) if message else "kein Abend")
        results[user_id] = sent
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
        sns = record.get("Sns", {})
        subject = sns.get("Subject") or "AWS-Kosten über dem Limit"
        body = (sns.get("Message") or "").strip()
        # Budgets schickt langen Text, die Mitteilung zeigt nur den Anfang
        message = {"title": "Quarto: " + subject[:80], "body": body[:200], "url": APP_URL, "tag": "quarto-kosten"}
        for user_id in alert_users():
            sent[user_id] = sent.get(user_id, 0) + send_to_user(user_id, message, urgency="normal")
    print(json.dumps({"alert": sent}))
    return sent
