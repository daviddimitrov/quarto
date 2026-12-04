"""Lambda-Handler: Ladenkategorien für Einkaufsartikel und Rezept-Import für Family Dinner.

Aufgerufen wird sie nur direkt von der Einkauf-Lambda mit {"aktion": "kategorie", …} (kategorie.py)
oder {"aktion": "rezept", …} (rezept.py). Es gibt kein HTTP API.
"""

from __future__ import annotations

from typing import Any

from assistent import kategorie, rezept
from assistent.budget import Budget
from assistent.claude import Claude, Failed, NoAccess


class Deps:
    """Alles mit Außenwirkung, in Tests austauschbar."""

    def __init__(self, claude: Claude | None = None, budget: Budget | None = None) -> None:
        self.claude = claude or Claude()
        self.budget = budget or Budget()


def categorize(event: dict[str, Any], deps: Deps) -> dict[str, Any]:
    cats = kategorie.categories(event.get("kategorien"))
    names = kategorie.items(event.get("artikel"))
    if not cats or not names or deps.budget.exhausted():
        return {"kategorien": {}}
    try:
        answer = deps.claude.ask(
            kategorie.SYSTEM, kategorie.prompt(names, cats), kategorie.schema(list(cats)), max_tokens=4000
        )
    except (NoAccess, Failed):
        return {"kategorien": {}}
    deps.budget.add(answer.cost)
    return {"kategorien": kategorie.result(answer.data, names, cats)}


def import_recipe(event: dict[str, Any], deps: Deps) -> dict[str, Any]:
    units = rezept.einheiten(event.get("einheiten"))
    names = rezept.katalog(event.get("katalog"))
    found = rezept.inhalt(event, units, names)
    if found is None or not units:
        return {"fehler": "kein-rezept"}
    if deps.budget.exhausted():
        return {"fehler": "budget"}
    content, ganz = found
    try:
        # Ein ganzes Rezept mit Schritten braucht mehr Platz und Zeit als nur die Zutaten
        answer = deps.claude.ask(
            rezept.SYSTEM, content, rezept.schema(units, ganz), max_tokens=4000 if ganz else 2500, timeout=24.0
        )
    except NoAccess:
        return {"fehler": "kein-zugang"}
    except Failed:
        return {"fehler": "fehler"}
    deps.budget.add(answer.cost)
    result = rezept.ergebnis(answer.data, units, names, ganz)
    if result is None:
        return {"fehler": "kein-rezept", "usd": float(answer.cost)}
    return {"rezept": result, "usd": float(answer.cost)}


_deps: Deps | None = None


def handler(event: dict[str, Any], context: Any = None, deps: Deps | None = None) -> dict[str, Any]:
    global _deps
    if deps is None:
        _deps = _deps or Deps()
        deps = _deps
    if event.get("aktion") == "kategorie":
        return categorize(event, deps)
    if event.get("aktion") == "rezept":
        return import_recipe(event, deps)
    return {"error": "unbekannte Aktion"}
