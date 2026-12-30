"""Bestellungen aus Gmail: To-dos zum Bezahlen und Zurückschicken, dazwischen die Frage „Behalten oder zurück?“.

Ein Apps Script im Google-Konto des Nutzers (todo/backend/bestellmails.gs) schickt nur Bestellmails an
POST /bestellmail. Claude liest sie (Lambda „quarto-assistent“), gespeichert werden Shop, Nummer, Betrag und Fristen
als BESTELLUNG#<id>, nie die Mail.
"""

import json
import os
import re
import uuid
from contextlib import suppress
from datetime import date, timedelta
from decimal import Decimal

import boto3
from botocore.config import Config

from collect_today import AWS_CONFIG, query_all, table
from gluecksmomente import heute

PREFIX = "BESTELLUNG#"
KEY_PARAM = os.environ.get("BESTELLMAIL_PARAM", "/quarto/bestellmail")
FUNCTION = os.environ.get("ASSISTENT_FUNCTION", "quarto-assistent")
ANTWORTEN = ("behalten", "zurueck")
# Gesetzliche Widerrufsfrist. Ab Versand statt ab Lieferung gerechnet, also eher zu früh als zu spät
WIDERRUF_TAGE = 14
ZAHLUNGSZIEL_TAGE = 14
# Gefragt wird, wenn das Paket da sein müsste
FRAGE_NACH_VERSAND = 5
FRAGE_NACH_BESTELLUNG = 10
# Eine Mail ohne passende Nummer gehört höchstens zu einer so alten Bestellung
ZUORDNEN_TAGE = 60


class NichtGelesenError(Exception):
    """Assistent antwortet nicht. `spaeter`: liegt nicht an dieser Mail (Budget, Zugang), das Skript soll warten."""

    def __init__(self, spaeter):
        super().__init__("Assistent")
        self.spaeter = spaeter


def schluessel():
    """Geheimer Schlüssel des Skripts aus SSM. None, solange nichts eingerichtet ist."""
    params = boto3.client("ssm", config=AWS_CONFIG).get_parameters(Names=[KEY_PARAM], WithDecryption=True)["Parameters"]
    return params[0]["Value"].strip() if params else None


def lesen(mail):
    """Fragt den Assistenten. None, wenn es keine Bestellmail ist."""
    config = Config(connect_timeout=2, read_timeout=22, retries={"max_attempts": 1})
    try:
        res = boto3.client("lambda", config=config).invoke(
            FunctionName=FUNCTION, Payload=json.dumps({"aktion": "bestellung", **mail}, ensure_ascii=False).encode()
        )
        answer = json.loads(res["Payload"].read() or b"{}")
    except Exception as e:
        print(f"Bestellmail: Assistent nicht erreichbar: {type(e).__name__}")
        raise NichtGelesenError(True) from e
    if res.get("FunctionError") or "bestellung" not in answer:
        print(f"Bestellmail nicht gelesen: {answer.get('fehler')}")
        raise NichtGelesenError(answer.get("fehler") in ("budget", "kein-zugang"))
    return answer["bestellung"]


def _platt(text):
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def finde(bestellungen, d, tag):
    """Die Bestellung zu einer Mail: gleiche Nummer, sonst gleicher Shop ohne Widerspruch."""
    nummer, shop = _platt(d["nummer"]), _platt(d["shop"])
    neueste = sorted(bestellungen, key=lambda b: b["bestellt"], reverse=True)
    if nummer:
        for b in neueste:
            if _platt(b.get("nummer")) == nummer:
                return b
    grenze = (tag - timedelta(days=ZUORDNEN_TAGE)).isoformat()
    for b in neueste:
        if _platt(b["shop"]) != shop or b["bestellt"] < grenze:
            continue
        gleicher_betrag = d["betrag"] is not None and b.get("betrag") == Decimal(str(d["betrag"]))
        if nummer and b.get("nummer"):
            # Zahlungsdienste nennen oft ihre eigene Nummer, dann muss der Betrag passen
            passt = d["art"] == "rechnung" and gleicher_betrag
        else:
            passt = gleicher_betrag or d["betrag"] is None or b.get("betrag") is None
        if passt:
            return b
    return None


def euro(betrag):
    return f"{betrag:.2f} €".replace(".", ",")


def frist(b):
    """(letzter Tag der Rückgabe, geschätzt?)"""
    if b.get("rueckgabe_bis"):
        return date.fromisoformat(b["rueckgabe_bis"]), False
    ab = date.fromisoformat(b.get("versandt") or b["bestellt"])
    return ab + timedelta(days=int(b.get("rueckgabe_tage") or WIDERRUF_TAGE)), not b.get("rueckgabe_tage")


def _todo(user_id, items, name, deadline):
    """Kommt morgen auf Heute und bleibt dort bis erledigt, wie eine verschobene Evergreen-Kopie."""
    task_id = uuid.uuid4().hex
    table.put_item(
        Item={
            "PK": f"USER#{user_id}",
            "SK": f"TASK#{task_id}",
            "id": task_id,
            "name": name,
            "kontext": "privat",
            "spontan": True,
            "long_term": False,
            "today": 0,
            "due_date": (heute() + timedelta(days=1)).isoformat(),
            "deadline": deadline.isoformat(),
            "ordnung": max((i.get("ordnung", 0) for i in items if i["SK"].startswith("TASK#")), default=0) + 1000,
        }
    )
    return task_id


def _todo_aendern(user_id, task_id, feld, wert):
    """Nur solange das To-do noch offen ist."""
    with suppress(table.meta.client.exceptions.ConditionalCheckFailedException):
        table.update_item(
            Key={"PK": f"USER#{user_id}", "SK": f"TASK#{task_id}"},
            UpdateExpression="SET #f = :w",
            ExpressionAttributeNames={"#f": feld},
            ExpressionAttributeValues={":w": wert},
            ConditionExpression="attribute_exists(PK)",
        )


def eintragen(user_id, d, tag):
    """Trägt eine gelesene Mail vom Tag `tag` ein. Dieselbe Mail zweimal ändert nichts."""
    items = query_all(f"USER#{user_id}")
    b = finde([i for i in items if i["SK"].startswith(PREFIX)], d, tag)
    if d["art"] == "storno":
        if b:
            for task_id in (b.get("bezahlen"), b.get("zurueck")):
                if task_id:
                    table.delete_item(Key={"PK": b["PK"], "SK": f"TASK#{task_id}"})
            table.delete_item(Key={"PK": b["PK"], "SK": b["SK"]})
        return
    if b is None:
        bid = uuid.uuid4().hex
        b = {
            "PK": f"USER#{user_id}",
            "SK": PREFIX + bid,
            "id": bid,
            "shop": d["shop"],
            "bestellt": tag.isoformat(),
            "rueckgabe_moeglich": d["rueckgabe_moeglich"],
        }
    for feld in ("nummer", "betrag"):
        # Was zuerst kam, ist die Bestellung selbst; Teillieferungen und Raten nennen später andere Zahlen
        if d[feld] and not b.get(feld):
            b[feld] = Decimal(str(d[feld])) if feld == "betrag" else d[feld]
    for feld in ("rueckgabe_bis", "rueckgabe_tage"):
        if d[feld]:
            b[feld] = d[feld]
    if d["art"] == "versand" and not b.get("versandt"):
        b["versandt"] = tag.isoformat()
    if d["zu_bezahlen"]:
        bis = d["bezahlen_bis"]
        if not b.get("bezahlen"):
            betrag = f" ({euro(d['betrag'])})" if d["betrag"] else ""
            ziel = date.fromisoformat(bis) if bis else tag + timedelta(days=ZAHLUNGSZIEL_TAGE)
            b["bezahlen"] = _todo(user_id, items, f"{b['shop']} bezahlen{betrag}", ziel)
        elif bis:
            _todo_aendern(user_id, b["bezahlen"], "deadline", bis)
    table.put_item(Item=b)


def eingang(user_id, body):
    """Eine Mail vom Skript. Fehler in der Form als ValueError."""
    if not isinstance(body, dict) or not all(isinstance(body.get(k), str) for k in ("von", "betreff", "datum", "text")):
        raise ValueError("von, betreff, datum und text fehlen")
    tag = date.fromisoformat(body["datum"])
    d = lesen({k: body[k] for k in ("von", "betreff", "datum", "text")})
    if d:
        eintragen(user_id, d, tag)
    return bool(d)


def offen(items, tag):
    """Fragen „Behalten oder zurück?“ für Heute, die dringendste zuerst. Nach der Frist fragt niemand mehr."""
    fragen = []
    for b in items:
        if not b["SK"].startswith(PREFIX) or b.get("antwort") or not b.get("rueckgabe_moeglich"):
            continue
        warten = FRAGE_NACH_VERSAND if b.get("versandt") else FRAGE_NACH_BESTELLUNG
        ab = date.fromisoformat(b.get("versandt") or b["bestellt"]) + timedelta(days=warten)
        bis, geschaetzt = frist(b)
        if ab <= tag <= bis:
            fragen.append(
                {
                    "id": b["id"],
                    "shop": b["shop"],
                    "betrag": b.get("betrag"),
                    "bis": bis.isoformat(),
                    "geschaetzt": geschaetzt,
                }
            )
    return sorted(fragen, key=lambda f: f["bis"])


def load(user_id):
    return offen(query_all(f"USER#{user_id}"), heute())


def antworten(user_id, bestell_id, antwort):
    """„behalten“ oder „zurueck“ (mindestens ein Artikel). None, wenn es die Bestellung nicht gibt."""
    if antwort not in ANTWORTEN:
        raise ValueError("antwort muss behalten oder zurueck sein")
    items = query_all(f"USER#{user_id}")
    b = next((i for i in items if i["SK"] == PREFIX + bestell_id), None)
    if b is None:
        return None
    if not b.get("antwort"):
        b["antwort"] = antwort
        if antwort == "zurueck":
            b["zurueck"] = _todo(user_id, items, f"{b['shop']} zurückschicken", frist(b)[0])
            if b.get("bezahlen"):
                _todo_aendern(user_id, b["bezahlen"], "name", f"{b['shop']} bezahlen (minus Rückgabe)")
        table.put_item(Item=b)
    return load(user_id)
