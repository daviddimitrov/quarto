"""Reine Logik für Einkauf: Eingaben prüfen und die Einkaufsliste zusammenfassen."""

from __future__ import annotations

import re
import unicodedata
import uuid
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from einkauf import categories as cat

UNITS = ("Stück", "g", "kg", "ml", "l", "EL", "TL", "Packung", "Dose", "Bund", "Prise")
LISTS = ("haushalt", "lebensmittel")
LIST_LABELS = {"haushalt": "Haushalt", "lebensmittel": "Lebensmittel"}

MAX_NAME = 80
MAX_QTY = Decimal(100000)
MAX_INGREDIENTS = 60
MAX_URL = 2000
MAX_STEPS = 40
MAX_STEP = 1000
MAX_PORTIONS = 99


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
    }


def clean_url(value: Any) -> str:
    """Link zum Originalrezept ist optional. Nur http(s), damit kein javascript: in der Kochansicht landet."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise InvalidInput("url ungültig")
    url = value.strip()
    if not url:
        return ""
    if len(url) > MAX_URL or re.search(r"\s", url) or not re.match(r"https?://[^/?#]+", url, re.IGNORECASE):
        raise InvalidInput("url muss mit http:// oder https:// beginnen")
    return url


def clean_portions(value: Any) -> int | None:
    """Portionen sind optional, ganze Zahl ab 1."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_PORTIONS:
        raise InvalidInput(f"portions muss eine ganze Zahl von 1 bis {MAX_PORTIONS} sein")
    return value


def scale_qty(qty: Any, unit: str, portions: int | None, base: int | None) -> Decimal | None:
    """Menge auf andere Portionen umrechnen, gerundet wie in der Küche (g und ml ganz, Stück und Löffel auf Viertel).

    Dieselbe Rundung steht in web/src/einkauf/logic.ts (scaleQty) für die Kochansicht.
    """
    if qty is None or not portions or not base or portions == base:
        return qty
    exact = Decimal(str(qty)) * portions / base
    if unit in ("kg", "l"):
        step = Decimal("0.001")
    elif unit in ("g", "ml"):
        step = Decimal(1) if exact >= 10 else Decimal("0.1")
    else:
        step = Decimal("0.25")
    return tidy_qty(max((exact / step).quantize(Decimal(1), ROUND_HALF_UP), Decimal(1)) * step)


def clean_recipe(body: dict[str, Any]) -> dict[str, Any]:
    raw = body.get("ingredients", [])
    if not isinstance(raw, list) or len(raw) > MAX_INGREDIENTS:
        raise InvalidInput(f"ingredients muss eine Liste mit höchstens {MAX_INGREDIENTS} Zutaten sein")
    recipe: dict[str, Any] = {"name": clean_name(body.get("name")), "ingredients": [clean_ingredient(i) for i in raw]}
    url = clean_url(body.get("url"))
    if url:
        recipe["url"] = url
    steps = clean_steps(body.get("steps"))
    if steps:
        recipe["steps"] = steps
    group = body.get("group")
    if group:
        if not isinstance(group, str) or not GROUP_ID.match(group):
            raise InvalidInput("group ist keine gültige Kategorie")
        recipe["group"] = group
    no_swipe = body.get("noSwipe", False)
    if not isinstance(no_swipe, bool):
        raise InvalidInput("noSwipe muss true oder false sein")
    if no_swipe:
        recipe["noSwipe"] = True
    portions = clean_portions(body.get("portions"))
    if portions:
        recipe["portions"] = portions
    return recipe


# Rezept-Kategorien (Family Dinner), fest und alphabetisch, „Sonstiges“ zuletzt. Jede ID hat in der App ein Logo
# (web/src/einkauf/icons.tsx). Rezepte ohne oder mit unbekannter Kategorie zeigt die App unter „Sonstiges“.
GROUP_ID = re.compile(r"^[a-z0-9-]{1,40}$")
DINNER_GROUPS = [
    {"id": i, "name": n}
    for i, n in [
        ("auflauf", "Aufläufe"),
        ("beikost", "Beikost"),
        ("bowl", "Bowls"),
        ("brot", "Brot & Burger"),
        ("curry", "Curry & Eintopf"),
        ("fruehstueck", "Frühstück"),
        ("kartoffel", "Kartoffeln"),
        ("kuchen", "Kuchen & Süßes"),
        ("pasta", "Pasta"),
        ("pfanne", "Pfanne & Wok"),
        ("pizza", "Pizza & Flammkuchen"),
        ("salat", "Salate"),
        ("suppe", "Suppen"),
        ("sonstiges", "Sonstiges"),
    ]
]

# Bis 29.12.2026 selbst angelegte Kategorien: Stichwort im Namen, neue ID. Der erste Treffer gilt.
OLD_GROUP_WORDS = [
    (r"beikost|baby|brei", "beikost"),
    (r"pizza|flammkuchen", "pizza"),
    (r"kuchen|gebäck|backen|dessert|nachtisch|süß|plätzchen|keks", "kuchen"),
    (r"frühstück", "fruehstueck"),
    (r"auflauf|aufläufe|gratin|lasagne", "auflauf"),
    (r"salat", "salat"),
    (r"bowl", "bowl"),
    (r"suppe", "suppe"),
    (r"curry|eintopf|eintöpfe", "curry"),
    (r"pasta|nudel", "pasta"),
    (r"kartoffel", "kartoffel"),
    (r"brot|sandwich|burger", "brot"),
    (r"pfanne|wok", "pfanne"),
]


def with_fixed_groups(state: dict[str, Any]) -> list[dict[str, Any]]:
    """Rezepte aus früher selbst angelegten Kategorien nach deren Namen in die feste Liste einordnen."""
    saved = state.get("dinner_groups") or []
    fixed = {g["id"] for g in DINNER_GROUPS}
    old = {
        g["id"]: next((new for words, new in OLD_GROUP_WORDS if re.search(words, g["name"].lower())), "sonstiges")
        for g in (saved[0]["groups"] if saved else [])
        if g["id"] not in fixed
    }
    return [{**r, "group": old[r["group"]]} if r.get("group") in old else r for r in state["recipes"]]


MAX_STORES = 50
DEFAULT_STORES = [{"id": "dm", "name": "dm"}, {"id": "rossmann", "name": "Rossmann"}]


def store_list(state: dict[str, Any]) -> list[dict[str, str]]:
    saved = state.get("stores") or []
    return [dict(s) for s in (saved[0]["stores"] if saved else DEFAULT_STORES)]


def clean_store_id(value: Any) -> str:
    if not isinstance(value, str) or not GROUP_ID.match(value):
        raise InvalidInput("Laden ungültig")
    return value


def upsert_store(stores: list[dict[str, str]], store_id: str, name: str) -> list[dict[str, str]]:
    """Laden anlegen oder umbenennen, die Reihenfolge bleibt."""
    if norm(name) in {norm(s["name"]) for s in stores if s["id"] != store_id}:
        raise InvalidInput(f"{name} gibt es schon")
    new = {"id": store_id, "name": name}
    if any(s["id"] == store_id for s in stores):
        return [new if s["id"] == store_id else s for s in stores]
    if len(stores) >= MAX_STORES:
        raise InvalidInput(f"Höchstens {MAX_STORES} Läden")
    return [*stores, new]


def clean_item_stores(value: Any) -> list[dict[str, Any]]:
    """Artikel und ihre Läden, leer heißt noch keiner. Derselbe Artikel nur einmal, der letzte zählt."""
    if not isinstance(value, list) or not value or len(value) > MAX_INGREDIENTS:
        raise InvalidInput(f"items muss eine Liste mit 1 bis {MAX_INGREDIENTS} Artikeln sein")
    result: dict[str, dict[str, Any]] = {}
    for raw in value:
        if not isinstance(raw, dict):
            raise InvalidInput("Artikel ungültig")
        name = clean_name(raw.get("name"))
        stores = raw.get("stores")
        if not isinstance(stores, list) or len(stores) > MAX_STORES:
            raise InvalidInput("Läden ungültig")
        # Die leere ID war bis zum 29.12.2026 der Supermarkt, ältere App-Stände schicken sie noch
        ids = list(dict.fromkeys(clean_store_id(s) for s in stores if s != ""))
        result[norm(name)] = {"id": cat.override_id(norm(name)), "name": name, "stores": ids}
    return list(result.values())


def item_store_ids(item: dict[str, Any]) -> list[str]:
    """Bis zum 29.12.2026 gespeicherte Artikel haben genau einen Laden im Feld `store`."""
    return item["stores"] if "stores" in item else [item["store"]]


def store_map(state: dict[str, Any]) -> dict[str, list[str]]:
    """Läden je normalisiertem Namen in fester Reihenfolge. Artikel ohne (noch vorhandenen) Laden fehlen."""
    order = [s["id"] for s in store_list(state)]
    found = {norm(i["name"]): [s for s in order if s in item_store_ids(i)] for i in state.get("item_stores", [])}
    return {name: ids for name, ids in found.items() if ids}


def clean_steps(value: Any) -> list[str]:
    """Zubereitung ist optional: Liste von Schritten, leere fallen weg."""
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_STEPS or not all(isinstance(s, str) for s in value):
        raise InvalidInput(f"steps muss eine Liste mit höchstens {MAX_STEPS} Schritten sein")
    steps = [re.sub(r"\s+", " ", s).strip() for s in value]
    if any(len(s) > MAX_STEP for s in steps):
        raise InvalidInput(f"Ein Schritt darf höchstens {MAX_STEP} Zeichen haben")
    return [s for s in steps if s]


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


def part_of(line: dict[str, Any], recipes: dict[str, str]) -> tuple[str, str]:
    """(Art, Name) für die Aufschlüsselung je Herkunft. „extra“ ist, was von Hand auf die Menge draufkam."""
    kind = (line.get("source") or {}).get("kind", "manual")
    if kind == "extra":
        return kind, "Von Hand"
    label = origin_label(line, recipes)
    return (kind, label) if label else ("manual", "Selbst hinzugefügt")


# Kleine Einheit -> (große Einheit, Faktor). g und kg sowie ml und l werden zusammengezählt.
CONVERT = {"g": ("kg", Decimal(1000)), "ml": ("l", Decimal(1000))}


def to_large(qty: Decimal, unit: str) -> tuple[Decimal, str]:
    """Menge in der größeren Einheit, andere Einheiten bleiben wie sie sind."""
    if unit in CONVERT:
        large, factor = CONVERT[unit]
        return qty / factor, large
    return qty, unit


def finish_qty(group: dict[str, Any]) -> None:
    """Kam nur die kleine Einheit vor (200 g + 250 g), bleibt sie stehen. Gemischt wird in kg bzw. l angezeigt."""
    small = next((s for s, (large, _) in CONVERT.items() if large == group["unit"]), None)
    if small and group.pop("units") == {small}:
        group["unit"] = small
        if group["qty"] is not None:
            group["qty"] *= CONVERT[small][1]
    group.pop("units", None)
    if group["qty"] is not None:
        group["qty"] = group["qty"].normalize() if group["qty"] % 1 else group["qty"].quantize(Decimal(1))


def category_map(state: dict[str, Any]) -> dict[str, str]:
    """Gemerkte Kategorien vom KI-Assistenten je normalisiertem Namen. Was fehlt, wird live aus dem Namen geraten."""
    return {
        norm(c["name"]): c["category"]
        for c in state.get("categories", [])
        if c.get("category") in cat.ORDER and c.get("source") != "schaetzung"
    }


def category_of(name: str, overrides: dict[str, str]) -> str:
    return overrides.get(norm(name)) or cat.guess(name)


def group_lines(
    lines: list[dict[str, Any]], recipes: dict[str, str], overrides: dict[str, str] | None = None
) -> list[dict[str, Any]]:
    """Fasst Zeilen mit gleichem Artikel und gleicher (oder umrechenbarer) Einheit zusammen.

    Mengen werden addiert, g und kg sowie ml und l gemeinsam. Die Herkunft (Rezepte, Haushalt, Lebensmittel)
    steht dabei. Offene und erledigte Zeilen bleiben getrennte Gruppen, damit Nachgekauftes nicht als erledigt gilt.
    Sortiert wird wie im Laden: offene vor erledigten, dann nach Ladenkategorie, darin alphabetisch.
    """
    overrides = overrides or {}
    groups: dict[tuple[str, str, bool], dict[str, Any]] = {}
    for line in sorted(lines, key=lambda x: x.get("created", "")):
        done = bool(line.get("done"))
        unit = line.get("unit", "")
        large = to_large(Decimal(0), unit)[1]
        key = (norm(line["name"]), large, done)
        group = groups.get(key)
        if group is None:
            group = groups[key] = {
                "key": f"{key[0]}|{key[1]}|{int(done)}",
                "name": line["name"],
                "unit": large,
                "qty": None,
                "done": done,
                "ids": [],
                "origins": [],
                "parts": {},
                "kinds": set(),
                "units": set(),
            }
        group["units"].add(unit)
        group["ids"].append(line["id"])
        # Großgeschriebene Schreibweise gewinnt („Quark“ statt „quark“)
        if group["name"][:1].islower() and line["name"][:1].isupper():
            group["name"] = line["name"]
        kind, part_label = part_of(line, recipes)
        part = group["parts"].setdefault(
            (kind, part_label), {"kind": kind, "label": part_label, "qty": None, "meals": set()}
        )
        if kind == "meal":
            part["meals"].add(line["source"].get("meal"))
        if line.get("qty") is not None:
            qty = to_large(Decimal(str(line["qty"])), unit)[0]
            group["qty"] = (group["qty"] or Decimal(0)) + qty
            part["qty"] = (part["qty"] or Decimal(0)) + qty
        label = origin_label(line, recipes)
        if label and label not in group["origins"]:
            group["origins"].append(label)
        group["kinds"].add((line.get("source") or {}).get("kind", "manual"))
    result = list(groups.values())
    for group in result:
        # Menge ändern geht nur bei einer einzelnen, nicht aus einem Rezept stammenden Zeile
        kinds = group.pop("kinds")
        group["editable"] = len(group["ids"]) == 1 and "meal" not in kinds
        finish_qty(group)
        # Teilmengen in derselben Einheit wie die Summe
        factor = next((f for s, (_, f) in CONVERT.items() if s == group["unit"]), Decimal(1))
        group["parts"] = [
            {
                "kind": p["kind"],
                "label": p["label"],
                "qty": None if p["qty"] is None else tidy_qty(p["qty"] * factor),
                "times": max(len(p["meals"]), 1),
            }
            for p in group["parts"].values()
        ]
        group["category"] = category_of(group["name"], overrides)
    result.sort(key=lambda g: (g["done"], cat.ORDER[g["category"]], sort_key(g["name"])))
    return result


def sort_key(name: str) -> str:
    """Alphabetisch wie im Deutschen üblich: Umlaute wie ihr Grundbuchstabe."""
    decomposed = unicodedata.normalize("NFD", name.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("ß", "ss")


def catalog_names(state: dict[str, Any]) -> list[str]:
    """Alle Artikelnamen aus Rezepten, Haushalt/Lebensmittel und Einkaufsliste, jeder einmal."""
    seen: dict[str, str] = {}
    for recipe in state["recipes"]:
        for ing in recipe.get("ingredients", []):
            seen.setdefault(norm(ing["name"]), ing["name"])
    for item in [*state["staples"], *state["lines"]]:
        seen.setdefault(norm(item["name"]), item["name"])
    return list(seen.values())


def uncategorized(state: dict[str, Any]) -> list[str]:
    """Namen, die der KI-Assistent mit der aktuellen Anleitung noch nicht eingeordnet hat. Neueste Zeilen zuerst."""
    known = {norm(c["name"]) for c in state.get("categories", []) if c.get("v") == cat.KI_VERSION}
    return [name for name in reversed(catalog_names(state)) if norm(name) not in known]


def suggestions(state: dict[str, Any]) -> list[dict[str, Any]]:
    """Gemeinsamer Artikelkatalog: jeder Name einmal, mit zuletzt genutzter Einheit, Ladenkategorie und Läden."""
    seen: dict[str, dict[str, Any]] = {}
    overrides = category_map(state)
    stores = store_map(state)

    def add(name: str, unit: str) -> None:
        key = norm(name)
        if key not in seen:
            seen[key] = {"name": name, "unit": unit, "category": category_of(name, overrides)}
            if key in stores:
                seen[key]["stores"] = stores[key]

    for recipe in state["recipes"]:
        for ing in recipe.get("ingredients", []):
            add(ing["name"], ing.get("unit", ""))
    for staple in state["staples"]:
        add(staple["name"], staple.get("unit", ""))
    for line in state["lines"]:
        add(line["name"], line.get("unit", ""))
    # Auch wenn der Artikel gerade nirgends steht, bleiben seine Läden bekannt
    for item in state.get("item_stores", []):
        if norm(item["name"]) in stores:
            add(item["name"], "")
    return sorted(seen.values(), key=lambda s: sort_key(s["name"]))


def staple_open(staple_id: str, lines: list[dict[str, Any]]) -> bool:
    """Ein Haushalts- oder Lebensmittelartikel ist abgehakt, solange er offen auf der Einkaufsliste steht."""
    return any(
        (line.get("source") or {}).get("kind") == "staple"
        and line["source"].get("staple") == staple_id
        and not line.get("done")
        for line in lines
    )


def from_large(qty: Decimal, unit: str) -> Decimal:
    """Menge aus der größeren Einheit zurück in die Einheit der Zeile (0,2 kg -> 200 g)."""
    if unit in CONVERT:
        return qty * CONVERT[unit][1]
    return qty


def tidy_qty(qty: Decimal) -> Decimal:
    qty = qty.quantize(Decimal("0.001"))
    return qty.normalize() if qty % 1 else qty.quantize(Decimal(1))


def adds_to_source(line: dict[str, Any], target: Decimal, unit: str) -> bool:
    """Würde die neue Menge eine Zeile aus Rezept, Haushalt oder Lebensmittel erhöhen?"""
    if (line.get("source") or {}).get("kind") not in ("meal", "staple") or line.get("qty") is None:
        return False
    old, large = to_large(Decimal(str(line["qty"])), line.get("unit", ""))
    new, new_large = to_large(target, unit)
    return large == new_large and new > old


def adjust_lines(
    lines: list[dict[str, Any]], target: Decimal | None, unit: str
) -> tuple[list[dict[str, Any]], list[str]]:
    """Gesamtmenge einer Sammelzeile auf `target` setzen. Liefert (geänderte Zeilen, zu löschende IDs).

    Ohne Menge (oder 0) verschwinden alle Zeilen. Beim Reduzieren behalten die ältesten Zeilen ihre Menge,
    spätere werden kleiner oder fallen weg, so bleibt die Herkunft (Rezept, Haushalt) stimmig.
    Mehr als bisher kommt auf eine frei eingetragene Zeile, sonst auf eine neue „Von Hand“-Zeile, damit Rezept
    und Vorrat ihre Menge behalten. Eine einzelne Zeile darf dabei auch die Einheit wechseln.
    """
    lines = sorted(lines, key=lambda x: x.get("created", ""))
    if not lines or target is None:
        return [], [x["id"] for x in lines]
    large = to_large(Decimal(0), unit)[1]
    if len(lines) == 1 and not adds_to_source(lines[0], target, unit):
        return [{**lines[0], "qty": target, "unit": unit}], []
    if any(to_large(Decimal(0), x.get("unit", ""))[1] != large for x in lines):
        raise InvalidInput("unit passt nicht zu den Zeilen")
    with_qty = [x for x in lines if x.get("qty") is not None]
    if not with_qty:
        return [{**lines[0], "qty": target, "unit": unit}], []
    remaining = to_large(target, unit)[0]
    puts: list[dict[str, Any]] = []
    deletes: list[str] = []
    for x in with_qty:
        have = to_large(Decimal(str(x["qty"])), x.get("unit", ""))[0]
        take = min(have, remaining)
        remaining -= take
        if take <= 0:
            deletes.append(x["id"])
        elif take != have:
            puts.append({**x, "qty": tidy_qty(from_large(take, x.get("unit", "")))})
    if remaining > 0:
        last = with_qty[-1]
        have = to_large(Decimal(str(last["qty"])), last.get("unit", ""))[0]
        puts = [p for p in puts if p["id"] != last["id"]]
        if (last.get("source") or {}).get("kind") in ("meal", "staple"):
            # Feste ID aus den bisherigen Zeilen: ein offline wiederholter Versuch überschreibt, statt doppelt anzulegen
            extra_id = uuid.uuid5(uuid.NAMESPACE_OID, "|".join(sorted(x["id"] for x in lines))).hex
            puts.append(
                {
                    **last,
                    "id": extra_id,
                    "source": {"kind": "extra"},
                    "created": max(x.get("created", "") for x in lines) + "+",
                    "qty": tidy_qty(from_large(remaining, last.get("unit", ""))),
                }
            )
        else:
            puts.append({**last, "qty": tidy_qty(from_large(have + remaining, last.get("unit", "")))})
    return puts, deletes
