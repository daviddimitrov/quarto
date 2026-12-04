"""Lambda-Handler: ordnet Einkaufsartikel einer Ladenkategorie zu.

Aufgerufen wird sie nur direkt von der Einkauf-Lambda mit {"aktion": "kategorie", …}, siehe kategorie.py.
Es gibt kein HTTP API.
"""

from __future__ import annotations

from typing import Any

from assistent import kategorie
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


_deps: Deps | None = None


def handler(event: dict[str, Any], context: Any = None, deps: Deps | None = None) -> dict[str, Any]:
    global _deps
    if deps is None:
        _deps = _deps or Deps()
        deps = _deps
    if event.get("aktion") == "kategorie":
        return categorize(event, deps)
    return {"error": "unbekannte Aktion"}
