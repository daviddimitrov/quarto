"""Siri-Kurzbefehl für die Einkaufsliste: „Milch, 2 Liter Hafermilch und Brot“.

Der Kurzbefehl schickt `POST /api/einkauf/quick` mit dem Header `X-Quarto-Key` und `{"text": "…"}`.
Es gilt derselbe Schlüssel wie für den To-Do-Kurzbefehl (Einstellungen → Siri-Kurzbefehl). Die Tabelle
`quarto` speichert nur seinen SHA-256-Hash im Profil, hier wird er nur gelesen.
"""

from __future__ import annotations

import hashlib
import os
import re
import secrets
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr

from einkauf import logic

# Gesprochene Einheiten, auch in der Mehrzahl. Schlüssel ohne Groß/klein.
UNIT_WORDS = {
    "stück": "Stück",
    "stk": "Stück",
    "g": "g",
    "gramm": "g",
    "kg": "kg",
    "kilo": "kg",
    "kilogramm": "kg",
    "ml": "ml",
    "milliliter": "ml",
    "l": "l",
    "liter": "l",
    "el": "EL",
    "esslöffel": "EL",
    "tl": "TL",
    "teelöffel": "TL",
    "packung": "Packung",
    "packungen": "Packung",
    "packs": "Packung",
    "pack": "Packung",
    "päckchen": "Packung",
    "dose": "Dose",
    "dosen": "Dose",
    "bund": "Bund",
    "bunde": "Bund",
    "prise": "Prise",
    "prisen": "Prise",
}

NUMBER_WORDS = {
    "ein": 1,
    "eine": 1,
    "einen": 1,
    "eins": 1,
    "zwei": 2,
    "drei": 3,
    "vier": 4,
    "fünf": 5,
    "sechs": 6,
    "sieben": 7,
    "acht": 8,
    "neun": 9,
    "zehn": 10,
    "zwölf": 12,
    "halbe": Decimal("0.5"),
    "halben": Decimal("0.5"),
    "halbes": Decimal("0.5"),
}

# „Was steht auf der Liste?“, „Was muss ich kaufen?“
LIST_PATTERN = re.compile(r"^(was|lies|zeig)\b.*\b(liste|kaufen|einkaufen|einkauf|brauche|brauchen|fehlt)\b", re.I)
# Füllwörter, die Siri oft mitnimmt: „Setz Milch auf die Einkaufsliste“
FILLER = re.compile(
    r"\b(bitte|noch|auch|setz(e)?|schreib(e)?|pack|füg(e)?|hinzu|auf die (einkaufs)?liste|zur (einkaufs)?liste)\b",
    re.I,
)
MAX_ITEMS = 20


def hash_key(key: str) -> str:
    """Wie `hash_key` in todo/backend/assets/python/_lambda/v2/api.py."""
    return hashlib.sha256(key.encode()).hexdigest()


class KeyCheck:
    """Prüft den Siri-Schlüssel gegen die Profile der To-Do-Tabelle.

    Ohne Cache: Erzeugt jemand in To-Do einen neuen Schlüssel, gilt der alte hier sofort nicht mehr.
    Ein Scan über die paar Profile kostet nichts.
    """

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


def split_items(text: str) -> list[str]:
    """„Milch, Eier und 2 Liter Hafermilch“ -> drei Teile."""
    text = FILLER.sub(" ", text)
    parts = re.split(r",|;|\bund\b|\bsowie\b|\n", text, flags=re.I)
    return [p.strip(" .!?") for p in parts if p.strip(" .!?")][:MAX_ITEMS]


def parse_qty(word: str) -> Decimal | None:
    word = word.casefold()
    if word in NUMBER_WORDS:
        return Decimal(NUMBER_WORDS[word])
    if re.fullmatch(r"\d+([.,]\d+)?", word):
        return Decimal(word.replace(",", "."))
    return None


def parse_item(part: str) -> tuple[str, Decimal | None, str]:
    """„2 Liter Hafermilch“ -> ("Hafermilch", 2, "l"). „500g Mehl“ geht auch, „Brot“ ohne Menge."""
    words = re.sub(r"(\d)([a-zA-Zä]+)\b", r"\1 \2", part).split()
    qty = parse_qty(words[0]) if words else None
    if qty is not None:
        words = words[1:]
    unit = ""
    if words and qty is not None and words[0].casefold().rstrip(".") in UNIT_WORDS:
        unit = UNIT_WORDS[words[0].casefold().rstrip(".")]
        words = words[1:]
    if words and words[0].casefold() == "mal":
        words = words[1:]
    name = " ".join(words)
    if qty is not None and not unit and qty == 1 and name:
        qty = None  # „eine Gurke“ ist einfach „Gurke“
    return name, qty, unit


def canonical_name(name: str, catalog: list[dict[str, Any]]) -> str:
    """Schreibweise aus dem Artikelkatalog übernehmen („milch“ -> „Milch“), sonst groß anfangen."""
    for entry in catalog:
        if logic.norm(entry["name"]) == logic.norm(name):
            return str(entry["name"])
    return name[:1].upper() + name[1:]


def say_names(names: list[str]) -> str:
    if len(names) == 1:
        return names[0]
    return ", ".join(names[:-1]) + " und " + names[-1]


def say_list(view: dict[str, Any]) -> str:
    """Offene Zeilen der Einkaufsliste zum Vorlesen."""
    names = [g["name"] for g in view["list"] if not g.get("done")]
    if not names:
        return "Die Einkaufsliste ist leer."
    if len(names) > 15:
        return f"{len(names)} Sachen, unter anderem {say_names(names[:15])}."
    return f"Auf der Liste: {say_names(names)}."
