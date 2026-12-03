"""Reine Logik für Einkauf: Eingaben prüfen und die Einkaufsliste zusammenfassen."""

from __future__ import annotations

import re
import unicodedata
from decimal import Decimal, InvalidOperation
from typing import Any

UNITS = ("Stück", "g", "kg", "ml", "l", "EL", "TL", "Packung", "Dose", "Bund", "Prise")
LISTS = ("haushalt", "lebensmittel")
LIST_LABELS = {"haushalt": "Haushalt", "lebensmittel": "Lebensmittel"}

MAX_NAME = 80
MAX_QTY = Decimal(100000)
MAX_INGREDIENTS = 60


class InvalidInput(ValueError):
    """Eingabe passt nicht, wird als 400 gemeldet."""


def norm(name: str) -> str:
    """Schlüssel für „gleicher Artikel“: ohne Groß/klein, doppelte Leerzeichen und Unicode-Varianten."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", name)).strip().casefold()


def clean_name(value: Any) -> str:
    if not isinstance(value, str):
        raise InvalidInput("name fehlt")
    name = re.sub(r"\s+", " ", unicodedata.normalize("NFC", value)).strip()
    if not name or len(name) > MAX_NAME:
        raise InvalidInput(f"name muss 1 bis {MAX_NAME} Zeichen haben")
    return name


def clean_qty(value: Any) -> Decimal | None:
    """Menge ist optional (z. B. „Brot“). Sonst größer 0, höchstens drei Nachkommastellen."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise InvalidInput("qty ungültig")
    try:
        qty = Decimal(str(value).replace(",", "."))
    except InvalidOperation as exc:
        raise InvalidInput("qty ungültig") from exc
    if not qty.is_finite() or qty <= 0 or qty > MAX_QTY:
        raise InvalidInput("qty muss größer 0 sein")
    if qty != qty.quantize(Decimal("0.001")):
        raise InvalidInput("qty hat zu viele Nachkommastellen")
    return qty.normalize() if qty != qty.to_integral_value() else qty.quantize(Decimal(1))


def clean_unit(value: Any) -> str:
    if value is None or value == "":
        return ""
    if value not in UNITS:
        raise InvalidInput(f"unit muss eine von {', '.join(UNITS)} sein")
    return str(value)


def clean_list(value: Any) -> str:
    if value not in LISTS:
        raise InvalidInput("list muss haushalt oder lebensmittel sein")
    return str(value)


def clean_ingredient(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise InvalidInput("Zutat ungültig")
    return {
        "name": clean_name(raw.get("name")),
        "qty": clean_qty(raw.get("qty")),
        "unit": clean_unit(raw.get("unit")),
        "pantry": bool(raw.get("pantry", False)),
    }


def clean_recipe(body: dict[str, Any]) -> dict[str, Any]:
    raw = body.get("ingredients", [])
    if not isinstance(raw, list) or len(raw) > MAX_INGREDIENTS:
        raise InvalidInput(f"ingredients muss eine Liste mit höchstens {MAX_INGREDIENTS} Zutaten sein")
    return {"name": clean_name(body.get("name")), "ingredients": [clean_ingredient(i) for i in raw]}


def clean_ids(value: Any) -> list[str]:
    if not isinstance(value, list) or not value or len(value) > 100 or not all(isinstance(i, str) for i in value):
        raise InvalidInput("ids muss eine Liste von IDs sein")
    return value


# --------------------------------------------------------------------------- #
# Einkaufsliste
# --------------------------------------------------------------------------- #


def origin_label(line: dict[str, Any], recipes: dict[str, str]) -> str | None:
    source = line.get("source") or {}
    kind = source.get("kind")
    if kind == "meal":
        return recipes.get(source.get("recipe", ""), source.get("label"))
    if kind == "staple":
        return LIST_LABELS.get(source.get("list", ""))
    return None


def group_lines(lines: list[dict[str, Any]], recipes: dict[str, str]) -> list[dict[str, Any]]:
    """Fasst Zeilen mit gleichem Artikel und gleicher Einheit zusammen.

    Mengen werden addiert, die Herkunft (Rezepte, Haushalt, Lebensmittel) steht dabei.
    Offene und erledigte Zeilen bleiben getrennte Gruppen, damit Nachgekauftes nicht als erledigt gilt.
    """
    groups: dict[tuple[str, str, bool], dict[str, Any]] = {}
    for line in sorted(lines, key=lambda x: x.get("created", "")):
        done = bool(line.get("done"))
        key = (norm(line["name"]), line.get("unit", ""), done)
        group = groups.get(key)
        if group is None:
            group = groups[key] = {
                "key": f"{key[0]}|{key[1]}|{int(done)}",
                "name": line["name"],
                "unit": line.get("unit", ""),
                "qty": None,
                "done": done,
                "ids": [],
                "origins": [],
                "kinds": set(),
            }
        group["ids"].append(line["id"])
        # Großgeschriebene Schreibweise gewinnt („Quark“ statt „quark“)
        if group["name"][:1].islower() and line["name"][:1].isupper():
            group["name"] = line["name"]
        if line.get("qty") is not None:
            group["qty"] = (group["qty"] or Decimal(0)) + Decimal(str(line["qty"]))
        label = origin_label(line, recipes)
        if label and label not in group["origins"]:
            group["origins"].append(label)
        group["kinds"].add((line.get("source") or {}).get("kind", "manual"))
    result = list(groups.values())
    for group in result:
        # Menge ändern geht nur bei einer einzelnen, nicht aus einem Rezept stammenden Zeile
        kinds = group.pop("kinds")
        group["editable"] = len(group["ids"]) == 1 and "meal" not in kinds
    result.sort(key=lambda g: (g["done"], sort_key(g["name"])))
    return result


def sort_key(name: str) -> str:
    """Alphabetisch wie im Deutschen üblich: Umlaute wie ihr Grundbuchstabe."""
    decomposed = unicodedata.normalize("NFD", name.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("ß", "ss")


def suggestions(state: dict[str, Any]) -> list[dict[str, Any]]:
    """Gemeinsamer Artikelkatalog: jeder Name einmal, mit der zuletzt genutzten Einheit."""
    seen: dict[str, dict[str, Any]] = {}

    def add(name: str, unit: str) -> None:
        key = norm(name)
        if key not in seen:
            seen[key] = {"name": name, "unit": unit}

    for recipe in state["recipes"]:
        for ing in recipe.get("ingredients", []):
            add(ing["name"], ing.get("unit", ""))
    for staple in state["staples"]:
        add(staple["name"], staple.get("unit", ""))
    for line in state["lines"]:
        add(line["name"], line.get("unit", ""))
    return sorted(seen.values(), key=lambda s: sort_key(s["name"]))


def staple_open(staple_id: str, lines: list[dict[str, Any]]) -> bool:
    """Ein Haushalts- oder Lebensmittelartikel ist abgehakt, solange er offen auf der Einkaufsliste steht."""
    return any(
        (line.get("source") or {}).get("kind") == "staple"
        and line["source"].get("staple") == staple_id
        and not line.get("done")
        for line in lines
    )
