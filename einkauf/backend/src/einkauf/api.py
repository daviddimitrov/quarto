"""Lambda-Handler für das HTTP API (Payload-Format 2.0). Alle Routen liegen unter /api/einkauf."""

from __future__ import annotations

import base64
import json
import re
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from einkauf import categories, ki, logic, news, quick, rechte, rezept_import
from einkauf.repo import CATEGORY, ITEM_STORE, LINE, MEAL, RECIPE, STAPLE, STORES, Repo

ID_RE = re.compile(r"^[a-f0-9]{32}$")
PREFIX = "/api/einkauf"


class HttpError(Exception):
    """Fehler mit HTTP-Status, landet als {"error": …} beim Client."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def _json_value(value: Any) -> Any:
    if not isinstance(value, Decimal):
        raise TypeError(f"not serializable: {type(value)}")
    return int(value) if value % 1 == 0 else float(value)


def response(status: int, body: Any) -> dict[str, Any]:
    headers = {"content-type": "application/json", "cache-control": "no-store"}
    return {"statusCode": status, "headers": headers, "body": json.dumps(body, default=_json_value, ensure_ascii=False)}


def parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body") or "{}"
    text = base64.b64decode(raw).decode() if event.get("isBase64Encoded") else raw
    try:
        body = json.loads(text, parse_float=Decimal)
    except json.JSONDecodeError:
        body = None
    if not isinstance(body, dict):
        raise HttpError(400, "body must be a json object")
    return body


def new_id() -> str:
    return uuid.uuid4().hex


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def check_id(value: str) -> str:
    if not ID_RE.match(value):
        raise HttpError(404, "not found")
    return value


# --------------------------------------------------------------------------- #
# Routing
# --------------------------------------------------------------------------- #

Handler = Callable[[Repo, dict[str, Any], dict[str, str]], Any]
ROUTES: list[tuple[str, re.Pattern[str], Handler, str | None]] = []


def route(method: str, pattern: str, area: str | None) -> Callable[[Handler], Handler]:
    """`area` ist der Bereich aus rollen.json, None heißt: jedes Konto (die Antwort wird dann gefiltert)."""
    regex = re.compile("^" + re.sub(r"\{(\w+)\}", r"(?P<\1>[^/]+)", PREFIX + pattern) + "$")

    def register(fn: Handler) -> Handler:
        ROUTES.append((method, regex, fn, area))
        return fn

    return register


def match(method: str, path: str) -> tuple[Handler, dict[str, str], str | None] | None:
    for m, regex, fn, area in ROUTES:
        found = regex.match(path)
        if found and m == method:
            return fn, found.groupdict(), area
    return None


# Was ein Bereich in der Sicht für die App ausmacht. Ohne den Bereich bleibt das Feld leer.
VIEW_AREAS = {"list": "einkauf", "staples": "vorrat", "recipes": "dinner", "meals": "dinner", "dinnerGroups": "dinner"}


def restrict(body: Any, erlaubt: rechte.Erlaubt) -> Any:
    if erlaubt == rechte.ALLE or not isinstance(body, dict) or "list" not in body:
        return body
    return {k: [] if k in VIEW_AREAS and not rechte.darf(erlaubt, VIEW_AREAS[k]) else v for k, v in body.items()}


# --------------------------------------------------------------------------- #
# Sicht für die App
# --------------------------------------------------------------------------- #


def view(state: dict[str, Any]) -> dict[str, Any]:
    recipes = sorted(logic.with_fixed_groups(state), key=lambda r: logic.sort_key(r["name"]))
    names = {r["id"]: r["name"] for r in recipes}
    staples = [
        {**s, "open": logic.staple_open(s["id"], state["lines"])}
        for s in sorted(state["staples"], key=lambda s: logic.sort_key(s["name"]))
    ]
    # Gekauft heißt: keine Zeile des Essens mehr auf der Liste (nach „Einkauf abschließen“, gelöscht oder ohne Zutaten)
    on_list = {(x.get("source") or {}).get("meal") for x in state["lines"]}
    meals = [
        {**m, "name": names.get(m["recipe"], m.get("label", "")), "bought": m["id"] not in on_list}
        for m in sorted(state["meals"], key=lambda m: m.get("created", ""))
    ]
    stores = logic.store_map(state)
    lines = logic.group_lines(state["lines"], names, logic.category_map(state))
    return {
        "units": logic.UNITS,
        "categories": [{"key": key, "label": label} for key, label in categories.CATEGORIES],
        "stores": logic.store_list(state),
        "list": [{**g, "stores": stores.get(logic.norm(g["name"]), [])} for g in lines],
        "staples": staples,
        "recipes": recipes,
        "meals": meals,
        "dinnerGroups": logic.DINNER_GROUPS,
        "suggestions": logic.suggestions(state),
    }


_classifier = ki.Classifier()


def categorize(repo: Repo, state: dict[str, Any]) -> None:
    """Neue Artikelnamen vom KI-Assistenten einordnen lassen und merken. Ohne Antwort gilt die Stichwort-Schätzung."""
    missing = logic.uncategorized(state)
    found = _classifier.classify(missing[: ki.MAX_NAMES]) if missing else None
    if not found:
        return
    asked = {logic.norm(n): n for n in missing[: ki.MAX_NAMES]}
    items = []
    for name in asked.values():
        # Was der Assistent ausgelassen hat, bekommt die Schätzung, damit es nicht jedes Mal wieder kostet
        category = found.get(name) or categories.guess(name)
        source = "ki" if name in found else "schaetzung"
        items.append(
            {
                "id": categories.override_id(logic.norm(name)),
                "name": name,
                "category": category,
                "source": source,
                "v": categories.KI_VERSION,
            }
        )
    repo.put_many([(CATEGORY, item) for item in items])
    # Gleiche id überschreibt in der Tabelle, also auch im Zustand den alten Eintrag ersetzen
    new = {item["id"] for item in items}
    state["categories"] = [*(c for c in state.get("categories", []) if c.get("id") not in new), *items]


def fresh(repo: Repo) -> dict[str, Any]:
    state = repo.state()
    categorize(repo, state)
    return view(state)


@route("GET", "/state", None)
def get_state(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return fresh(repo)


# --------------------------------------------------------------------------- #
# Einkaufsliste
# --------------------------------------------------------------------------- #


def line(
    name: str, qty: Decimal | None, unit: str, source: dict[str, Any], line_id: str | None = None
) -> dict[str, Any]:
    return {
        "id": line_id or new_id(),
        "name": name,
        "qty": qty,
        "unit": unit,
        "done": False,
        "source": source,
        "created": now(),
    }


def client_id(body: dict[str, Any], field: str = "id") -> str | None:
    """Offline angelegte Einträge bringen ihre ID mit. So legt ein wiederholter Versuch nichts doppelt an."""
    value = body.get(field)
    if value is None:
        return None
    if not isinstance(value, str) or not ID_RE.match(value):
        raise logic.InvalidInput(f"{field} muss 32 Hex-Zeichen haben")
    return value


@route("POST", "/lines", "einkauf")
def add_line(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    body = parse_body(event)
    item = line(
        logic.clean_name(body.get("name")),
        logic.clean_qty(body.get("qty")),
        logic.clean_unit(body.get("unit")),
        {"kind": "manual"},
        client_id(body),
    )
    if repo.get(LINE, item["id"]) is None:
        repo.put(LINE, item)
    return fresh(repo)


@route("PATCH", "/lines", "einkauf")
def check_lines(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    body = parse_body(event)
    ids = set(logic.clean_ids(body.get("ids")))
    done = bool(body.get("done"))
    lines = [x for x in repo.state()["lines"] if x["id"] in ids]
    repo.put_many([(LINE, {**x, "done": done, "checked": now() if done else None}) for x in lines])
    return fresh(repo)


@route("PATCH", "/lines/{id}", "einkauf")
def edit_line(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    body = parse_body(event)
    current = repo.get(LINE, check_id(params["id"]))
    if current is None:
        raise HttpError(404, "not found")
    current["qty"] = logic.clean_qty(body.get("qty"))
    if "unit" in body:
        current["unit"] = logic.clean_unit(body.get("unit"))
    repo.put(LINE, current)
    return fresh(repo)


@route("POST", "/lines/adjust", "einkauf")
def adjust_lines(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Menge einer Sammelzeile setzen (z. B. 450 g Quark aus zwei Rezepten auf 200 g), ohne Menge: entfernen.

    Zielzustand statt Differenz, damit ein offline wiederholter Versuch nichts doppelt abzieht.
    Bereits gelöschte Zeilen werden übergangen.
    """
    body = parse_body(event)
    ids = set(logic.clean_ids(body.get("ids")))
    target = logic.clean_qty(body.get("qty")) if body.get("qty") not in (0, "0") else None
    unit = logic.clean_unit(body.get("unit"))
    lines = [x for x in repo.state()["lines"] if x["id"] in ids]
    puts, deletes = logic.adjust_lines(lines, target, unit)
    if deletes:
        repo.delete_many([(LINE, i) for i in deletes])
    if puts:
        repo.put_many([(LINE, x) for x in puts])
    return fresh(repo)


@route("DELETE", "/lines/{id}", "einkauf")
def delete_line(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    repo.delete_many([(LINE, check_id(params["id"]))])
    return fresh(repo)


@route("POST", "/finish", "einkauf")
def finish(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Einkauf abschließen: alle abgehakten Zeilen verschwinden.

    Mit `ids` nur diese. So nimmt ein offline abgeschlossener Einkauf nichts mit, was andere inzwischen abgehakt haben.
    """
    body = parse_body(event)
    only = set(logic.clean_ids(body["ids"])) if "ids" in body else None
    lines = [x for x in repo.state()["lines"] if x.get("done") and (only is None or x["id"] in only)]
    repo.delete_many([(LINE, x["id"]) for x in lines])
    return fresh(repo)


# --------------------------------------------------------------------------- #
# Läden
# --------------------------------------------------------------------------- #


def keep_item_stores(repo: Repo, items: list[dict[str, Any]]) -> None:
    repo.put_many([(ITEM_STORE, i) for i in items if i["stores"]])
    repo.delete_many([(ITEM_STORE, i["id"]) for i in items if not i["stores"]])


@route("POST", "/stores", "einkauf")
def save_store(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Laden anlegen, mit bekannter `id` umbenennen."""
    body = parse_body(event)
    store_id = logic.clean_store_id(body.get("id") or new_id())
    stores = logic.upsert_store(logic.store_list(repo.state()), store_id, logic.clean_name(body.get("name")))
    repo.put(STORES, {"id": "all", "stores": stores})
    return quick_view(repo)


@route("DELETE", "/stores/{id}", "einkauf")
def delete_store(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Laden löschen. Artikel, die es nur dort gab, haben dann keinen mehr."""
    state = repo.state()
    repo.put(STORES, {"id": "all", "stores": [s for s in logic.store_list(state) if s["id"] != params["id"]]})
    keep_item_stores(
        repo,
        [
            {"id": i["id"], "name": i["name"], "stores": [s for s in ids if s != params["id"]]}
            for i in state["item_stores"]
            if params["id"] in (ids := logic.item_store_ids(i))
        ],
    )
    return quick_view(repo)


@route("PUT", "/item-stores", "einkauf")
def save_item_stores(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Läden je Artikel merken. Gilt überall, wo der Artikel vorkommt."""
    keep_item_stores(repo, logic.clean_item_stores(parse_body(event).get("items")))
    return quick_view(repo)


# --------------------------------------------------------------------------- #
# Haushalt und Lebensmittel
# --------------------------------------------------------------------------- #


def clean_staple(body: dict[str, Any]) -> dict[str, Any]:
    return {
        "list": logic.clean_list(body.get("list")),
        "name": logic.clean_name(body.get("name")),
        "qty": logic.clean_qty(body.get("qty")),
        "unit": logic.clean_unit(body.get("unit")),
    }


@route("POST", "/staples", "vorrat")
def add_staple(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    repo.put(STAPLE, {"id": new_id(), **clean_staple(parse_body(event))})
    return fresh(repo)


@route("PUT", "/staples/{id}", "vorrat")
def edit_staple(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    staple_id = check_id(params["id"])
    if repo.get(STAPLE, staple_id) is None:
        raise HttpError(404, "not found")
    repo.put(STAPLE, {"id": staple_id, **clean_staple(parse_body(event))})
    return fresh(repo)


def open_staple_lines(lines: list[dict[str, Any]], staple_id: str) -> list[dict[str, Any]]:
    return [
        x
        for x in lines
        if (x.get("source") or {}).get("kind") == "staple" and x["source"].get("staple") == staple_id and not x["done"]
    ]


@route("DELETE", "/staples/{id}", "vorrat")
def delete_staple(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    staple_id = check_id(params["id"])
    keys = [(LINE, x["id"]) for x in open_staple_lines(repo.state()["lines"], staple_id)]
    repo.delete_many([*keys, (STAPLE, staple_id)])
    return fresh(repo)


@route("POST", "/staples/{id}/toggle", "vorrat")
def toggle_staple(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Abhaken setzt den Artikel auf die Einkaufsliste, nochmal tippen nimmt ihn wieder herunter.

    Mit `open` gibt die App das Ziel vor. Dann ändert ein wiederholter Versuch nichts mehr.
    """
    body = parse_body(event)
    staple = repo.get(STAPLE, check_id(params["id"]))
    if staple is None:
        raise HttpError(404, "not found")
    existing = open_staple_lines(repo.state()["lines"], staple["id"])
    want = bool(body["open"]) if "open" in body else not existing
    if existing and not want:
        repo.delete_many([(LINE, x["id"]) for x in existing])
    elif not existing and want:
        source = {"kind": "staple", "staple": staple["id"], "list": staple["list"]}
        repo.put(LINE, line(staple["name"], staple.get("qty"), staple.get("unit", ""), source, client_id(body, "line")))
    return fresh(repo)


# --------------------------------------------------------------------------- #
# Rezepte und Family Dinner
# --------------------------------------------------------------------------- #


@route("POST", "/recipes", "dinner")
def add_recipe(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Neues Rezept. Mit `id` vom Gerät legt ein doppelter Tipp auf Speichern nichts doppelt an."""
    body = parse_body(event)
    recipe = {"id": client_id(body) or new_id(), **logic.clean_recipe(body)}
    repo.put(RECIPE, recipe)
    return {**quick_view(repo), "created": recipe["id"]}


@route("PUT", "/recipes/{id}", "dinner")
def edit_recipe(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    recipe_id = check_id(params["id"])
    old = repo.get(RECIPE, recipe_id)
    if old is None:
        raise HttpError(404, "not found")
    # Portionen fehlen bei älteren App-Ständen und bleiben dann, wie sie waren
    kept = {k: old[k] for k in ("cooked", "portions") if old.get(k)}
    repo.put(RECIPE, {"id": recipe_id, **kept, **logic.clean_recipe(parse_body(event))})
    return quick_view(repo)


@route("POST", "/recipes/{id}/cooked", "dinner")
def recipe_cooked(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Merkt das Datum des letzten „Gekocht“ (für die Karte im Essen-Swipe)."""
    recipe = repo.get(RECIPE, check_id(params["id"]))
    if recipe is None:
        raise HttpError(404, "not found")
    repo.put(RECIPE, {**recipe, "cooked": datetime.now(UTC).date().isoformat()})
    news.add(rechte.claims(event), "cooked", recipe["id"], recipe["name"])
    return quick_view(repo)


def quick_view(repo: Repo) -> dict[str, Any]:
    """Stand ohne KI-Kategorien. Zutaten eines Rezepts brauchen erst eine Ladenkategorie, wenn sie auf der Liste
    stehen. Die fragt der nächste andere Aufruf ab. So wartet Speichern nicht auf den Assistenten (mehrere Sekunden)."""
    return view(repo.state())


_importer = ki.Importer()

IMPORT_ERRORS = {
    "budget": "Das KI-Budget für diesen Monat ist aufgebraucht. Ab dem Monatsersten geht es wieder.",
    "kein-zugang": "Die KI ist in Bedrock noch nicht freigeschaltet.",
    "kein-rezept": "Darin ist kein Rezept zu erkennen.",
}


def import_payload(state: dict[str, Any]) -> dict[str, Any]:
    names = [s["name"] for s in logic.suggestions(state)]
    return {"einheiten": list(logic.UNITS), "katalog": names[:400]}


@route("POST", "/recipes/import", "dinner")
def import_recipe(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Rezept aus Link, eingefügtem Text oder Fotos lesen, nur als Vorschau. Gespeichert wird mit POST /recipes.

    Bei Text und Fotos darf `url` dabei sein (Seite, die keinen Abruf zulässt), sie kommt als Link ins Rezept.
    """
    body = parse_body(event)
    state = repo.state()
    url = ""
    steps: list[Any] = []
    portions: Any = None
    found: dict[str, Any] | None = None
    try:
        if body.get("bilder") or body.get("text"):
            url = rezept_import.normalize_url(body["url"]) if body.get("url") else ""
        if body.get("bilder"):
            if not isinstance(body["bilder"], list) or len(body["bilder"]) > rezept_import.MAX_IMAGES:
                raise rezept_import.ImportFailed(f"Höchstens {rezept_import.MAX_IMAGES} Fotos oder Screenshots")
            name, answer = "", _importer.ask({**import_payload(state), "bilder": body["bilder"]})
        elif body.get("text"):
            text = body["text"] if isinstance(body["text"], str) else ""
            if len(text.strip()) < 20:
                raise rezept_import.ImportFailed("Bitte den ganzen Rezepttext einfügen")
            name, answer = "", _importer.ask({**import_payload(state), "text": text.strip()[: rezept_import.MAX_TEXT]})
        else:
            url = rezept_import.normalize_url(body.get("url"))
            page = rezept_import.fetch(url)
            found = rezept_import.recipe_data(page)
            if found:
                name, steps, portions = found["name"], found["steps"], found["portions"]
                answer = _importer.ask({**import_payload(state), "zutaten": found["lines"]})
            else:
                name, answer = "", _importer.ask({**import_payload(state), "text": rezept_import.page_text(page)})
    except rezept_import.ImportFailed as err:
        raise HttpError(422, str(err)) from err

    result = answer.get("rezept") if isinstance(answer.get("rezept"), dict) else None
    if result is not None:
        ingredients = rezept_import.from_ki(result.get("zutaten") or [])
        name = name or str(result.get("name") or "")
        steps = steps or result.get("schritte") or []
        portions = portions or result.get("portionen")
    elif url and found:
        # Ohne KI: Zutaten einfach zerlegen, der Rest kommt aus den Rezeptdaten der Seite
        ingredients = [rezept_import.simple_ingredient(line) for line in found["lines"]]
    else:
        problem = answer.get("fehler")
        raise HttpError(422, IMPORT_ERRORS.get(problem, "Die KI ist gerade nicht erreichbar. Bitte später nochmal."))
    usd = answer.get("usd")
    return {
        "recipe": {
            "name": " ".join(name.split())[: logic.MAX_NAME],
            "url": url,
            "ingredients": ingredients[: logic.MAX_INGREDIENTS],
            "steps": rezept_import.clean_steps(steps),
            "portions": rezept_import.portions(portions),
        },
        "ki": result is not None,
        "usd": usd if isinstance(usd, int | float) else None,
    }


def meal_keys(state: dict[str, Any], meal_ids: set[str]) -> list[tuple[str, str]]:
    """Schlüssel der Essen samt ihrer noch nicht gekauften Zutaten. Gekauftes bleibt auf der Liste."""
    keys = [(MEAL, m) for m in meal_ids]
    keys += [
        (LINE, x["id"])
        for x in state["lines"]
        if (x.get("source") or {}).get("kind") == "meal" and x["source"].get("meal") in meal_ids and not x["done"]
    ]
    return keys


@route("DELETE", "/recipes/{id}", "dinner")
def delete_recipe(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    recipe_id = check_id(params["id"])
    state = repo.state()
    meals = {m["id"] for m in state["meals"] if m["recipe"] == recipe_id}
    repo.delete_many([*meal_keys(state, meals), (RECIPE, recipe_id)])
    for meal_id in meals:
        news.remove("meal", meal_id)
    return fresh(repo)


@route("POST", "/meals", "dinner")
def activate_meal(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Essen für diese Woche aktivieren: alle Zutaten landen auf der Einkaufsliste, umgerechnet auf `portions`.

    Ohne `portions` (Essen-Swipe) gilt die normale Größe des Rezepts.
    """
    body = parse_body(event)
    recipe_id = body.get("recipe")
    recipe = repo.get(RECIPE, check_id(recipe_id)) if isinstance(recipe_id, str) else None
    if recipe is None:
        raise HttpError(404, "recipe not found")
    base = int(recipe["portions"]) if recipe.get("portions") else None
    portions = logic.clean_portions(body.get("portions"))
    if portions and not base:
        raise HttpError(400, "Rezept hat noch keine Portionen")
    portions = portions or base
    meal = {"id": new_id(), "recipe": recipe["id"], "label": recipe["name"], "created": now()}
    if portions:
        meal["portions"] = portions
    source = {"kind": "meal", "meal": meal["id"], "recipe": recipe["id"], "label": recipe["name"]}
    lines = [
        line(i["name"], logic.scale_qty(i.get("qty"), i.get("unit", ""), portions, base), i.get("unit", ""), source)
        for i in recipe.get("ingredients", [])
    ]
    repo.put_many([(MEAL, meal), *((LINE, x) for x in lines)])
    news.add(rechte.claims(event), "meal", meal["id"], recipe["name"])
    return fresh(repo)


@route("DELETE", "/meals/{id}", "dinner")
def deactivate_meal(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Deaktivieren oder „Gekocht“: noch nicht gekaufte Zutaten verschwinden von der Liste."""
    meal_id = check_id(params["id"])
    repo.delete_many(meal_keys(repo.state(), {meal_id}))
    news.remove("meal", meal_id)
    return fresh(repo)


# --------------------------------------------------------------------------- #
# Siri-Kurzbefehl
# --------------------------------------------------------------------------- #

_keys = quick.KeyCheck()


def quick_add(repo: Repo, text: str) -> str:
    """Legt gesprochene Artikel an und antwortet mit einem Satz für Siri.

    Artikel aus Haushalt/Lebensmittel ohne Mengenangabe werden dort abgehakt (Standardmenge),
    alles andere landet als freie Zeile auf der Einkaufsliste.
    """
    text = text.strip()
    if quick.LIST_PATTERN.search(text):
        return quick.say_list(fresh(repo))
    state = repo.state()
    catalog = logic.suggestions(state)
    staples = {logic.norm(s["name"]): s for s in state["staples"]}
    added: list[str] = []
    already: list[str] = []
    for part in quick.split_items(text):
        raw_name, qty, unit = quick.parse_item(part)
        if not raw_name:
            continue
        name = quick.canonical_name(logic.clean_name(raw_name), catalog)
        staple = staples.get(logic.norm(name))
        if staple is not None and qty is None:
            if logic.staple_open(staple["id"], state["lines"]):
                already.append(staple["name"])
                continue
            source = {"kind": "staple", "staple": staple["id"], "list": staple["list"]}
            item = line(staple["name"], staple.get("qty"), staple.get("unit", ""), source)
        else:
            item = line(name, logic.clean_qty(qty), logic.clean_unit(unit), {"kind": "manual"})
        repo.put(LINE, item)
        state["lines"].append(item)
        added.append(item["name"])
    answer = []
    if added:
        verb = "steht" if len(added) == 1 else "stehen"
        answer.append(f"{quick.say_names(added)} {verb} auf der Einkaufsliste.")
    if already:
        answer.append(f"{quick.say_names(already)} stand schon drauf.")
    return " ".join(answer) or "Ich habe nichts verstanden."


def quick_handler(event: dict[str, Any], repo: Repo | None, keys: quick.KeyCheck) -> dict[str, Any]:
    """POST /api/einkauf/quick, ohne Cognito. Antwortet mit Klartext, den Siri vorliest."""
    global _repo
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}

    def say(status: int, text: str) -> dict[str, Any]:
        return {"statusCode": status, "headers": {"content-type": "text/plain; charset=utf-8"}, "body": text}

    if not keys.valid(headers.get("x-quarto-key")):
        return say(403, "Schlüssel ungültig. Erzeuge in Quarto unter Einstellungen einen neuen.")
    try:
        body = parse_body(event)
    except HttpError:
        body = {"text": event.get("body") or ""}
    text = str(body.get("text") or "")
    if not text.strip():
        return say(400, "Ich habe nichts verstanden.")
    try:
        if repo is None:
            _repo = _repo or Repo()
            repo = _repo
        return say(200, quick_add(repo, text))
    except logic.InvalidInput as err:
        return say(400, f"Das ging nicht: {err}")


# --------------------------------------------------------------------------- #
# Lambda
# --------------------------------------------------------------------------- #

_repo: Repo | None = None


def handler(
    event: dict[str, Any], context: Any = None, repo: Repo | None = None, keys: quick.KeyCheck | None = None
) -> dict[str, Any]:
    global _repo
    http = event.get("requestContext", {}).get("http", {})
    if http.get("method") == "POST" and event.get("rawPath") == PREFIX + "/quick":
        return quick_handler(event, repo, keys or _keys)
    found = match(http.get("method", ""), event.get("rawPath", ""))
    if found is None:
        return response(404, {"error": "not found"})
    fn, params, area = found
    erlaubt = rechte.bereiche(rechte.claims(event))
    # Die Sicht für die App braucht irgendeinen Bereich des Einkaufs, jede andere Route genau ihren
    needed = [area] if area else sorted(set(VIEW_AREAS.values()))
    if not any(rechte.darf(erlaubt, a) for a in needed):
        return response(403, {"error": "forbidden"})
    try:
        if repo is None:
            _repo = _repo or Repo()
            repo = _repo
        return response(200, restrict(fn(repo, event, params), erlaubt))
    except HttpError as err:
        return response(err.status, {"error": str(err)})
    except logic.InvalidInput as err:
        return response(400, {"error": str(err)})
