"""Ein Siri-Kurzbefehl für alles: „Milch und Eier auf die Liste und erinner mich morgen an den Müll“.

Claude zerlegt den Satz nur in Befehle für die beiden bestehenden Kurzbefehle (To-Do und Einkauf) und
formuliert sie so, wie deren feste Regeln sie verstehen. Ausgeführt wird dann über deren eigene Endpunkte
mit demselben Schlüssel, die ganze Logik (Abhaken, Evergreens, Deadlines, Mengen) bleibt also dort.
Die beiden bisherigen Kurzbefehle kosten weiter nichts.
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr

MAX_COMMANDS = 6
ENDPOINTS = {"todo": "/api/todo/quick", "einkauf": "/api/einkauf/quick"}

SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "befehle": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "bereich": {"type": "string", "enum": list(ENDPOINTS)},
                    "satz": {"type": "string"},
                },
                "required": ["bereich", "satz"],
                "additionalProperties": False,
            },
        },
        "antwort": {"type": "string"},
    },
    "required": ["befehle", "antwort"],
    "additionalProperties": False,
}

SYSTEM = """Du zerlegst einen diktierten deutschen Satz in Befehle für zwei Siri-Kurzbefehle der Haushalts-App
Quarto. Jeder Kurzbefehl versteht nur feste Satzformen, also formulierst du die Befehle genau so:

bereich "todo" (Aufgaben):
- "Was steht heute an?" liest die offenen Aufgaben von heute vor.
- "<Aufgabe> erledigt" hakt eine Aufgabe ab, z. B. "Küche saugen erledigt".
- "<Vorlage> heute" holt eine wiederkehrende Vorlage auf heute, z. B. "Einkaufen heute".
- Alles andere wird eine neue einmalige Aufgabe: kurzer Name, optional mit " bis <Termin>" am Ende. Termin ist
  "heute", "morgen", "übermorgen", ein Wochentag ("Freitag") oder ein Datum ("3. Dezember").
  "Arbeit: " vorn macht eine Arbeitsaufgabe daraus.

bereich "einkauf" (Einkaufsliste):
- "Was steht auf der Liste?" liest die Einkaufsliste vor.
- Sonst eine Aufzählung von Artikeln, z. B. "Milch, 2 Liter Hafermilch und 500 g Mehl". Alle Artikel eines
  Satzes gehören in einen einzigen Befehl.

Regeln: Höchstens sechs Befehle, in der Reihenfolge des Satzes. "antwort" bleibt leer, außer etwas passt in
keinen Bereich (z. B. Finanzen): dann sagst du dort in einem kurzen Satz, was du nicht kannst."""


def hash_key(key: str) -> str:
    """Wie hash_key in todo/backend/assets/python/_lambda/v2/api.py."""
    return hashlib.sha256(key.encode()).hexdigest()


class KeyCheck:
    """Prüft den Siri-Schlüssel gegen die Profile der To-Do-Tabelle, wie einkauf/quick.py."""

    def __init__(self, table: Any | None = None) -> None:
        self._table = table

    def table(self) -> Any:
        if self._table is None:
            self._table = boto3.resource("dynamodb").Table(os.environ.get("QUICK_KEY_TABLE", "quarto"))
        return self._table

    def valid(self, key: str | None) -> bool:
        if not key:
            return False
        h = hash_key(key)
        profiles = self.table().scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
        return any(secrets.compare_digest(str(p.get("quick_key_hash", "")), h) for p in profiles)


Send = Callable[[str, str, str], str]


def send(bereich: str, satz: str, key: str) -> str:
    """Ruft den bestehenden Kurzbefehl-Endpunkt auf und gibt seinen Text zurück (auch bei 4xx)."""
    base = os.environ.get("QUARTO_URL", "https://quarto.daviddimitrov.de")
    request = urllib.request.Request(  # noqa: S310 - feste https-Adresse aus der Konfiguration
        base + ENDPOINTS[bereich],
        data=json.dumps({"text": satz}).encode(),
        headers={"content-type": "application/json", "x-quarto-key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as res:  # noqa: S310
            return res.read().decode()
    except urllib.error.HTTPError as err:
        return err.read().decode() or "Das hat nicht geklappt."
    except (urllib.error.URLError, TimeoutError):
        return "Das hat nicht geklappt."


def run(data: dict[str, Any] | None, key: str, sender: Send = send) -> str:
    """Führt die zerlegten Befehle nacheinander aus und hängt die Antworten für Siri aneinander."""
    if data is None:
        return "Dabei kann ich nicht helfen."
    answers = []
    for cmd in (data.get("befehle") or [])[:MAX_COMMANDS]:
        if not isinstance(cmd, dict) or cmd.get("bereich") not in ENDPOINTS:
            continue
        satz = str(cmd.get("satz") or "").strip()[:300]
        if satz:
            answers.append(sender(cmd["bereich"], satz, key).strip())
    extra = str(data.get("antwort") or "").strip()[:300]
    if extra:
        answers.append(extra)
    return " ".join(a for a in answers if a) or "Ich habe nichts verstanden."
