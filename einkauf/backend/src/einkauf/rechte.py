"""Welche Bereiche ein Konto sehen und ändern darf.

Rollen sind Cognito-Gruppen, ihre Bereiche stehen in `rollen.json` im Repo-Root und kommen beim Deploy als
Umgebungsvariable ROLLEN in die Lambda. Ein Konto ohne Gruppe darf alles. Eine Gruppe, die es in rollen.json nicht
gibt, darf nichts. Dieselbe Logik steht in todo/backend/assets/python/_lambda/v2/rechte.py.
"""

from __future__ import annotations

import json
import os
from typing import Any

ALLE = "*"
Erlaubt = frozenset[str] | str


def claims(event: dict[str, Any]) -> dict[str, Any]:
    return event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims") or {}


def gruppen(token: dict[str, Any]) -> list[str]:
    """Gruppen aus dem Token. Das HTTP-API reicht Listen-Claims als Text weiter, etwa "[familie andere]"."""
    raw = token.get("cognito:groups")
    if not raw:
        return []
    if isinstance(raw, list):
        return [str(g) for g in raw]
    return [g for g in str(raw).strip("[]").replace(",", " ").split() if g]


def bereiche(token: dict[str, Any]) -> Erlaubt:
    namen = gruppen(token)
    if not namen:
        return ALLE
    definiert = json.loads(os.environ.get("ROLLEN") or "{}").get("rollen", {})
    erlaubt: set[str] = set()
    for name in namen:
        erlaubt.update((definiert.get(name) or {}).get("bereiche", []))
    return frozenset(erlaubt)


def darf(erlaubt: Erlaubt, bereich: str) -> bool:
    return erlaubt == ALLE or bereich in erlaubt
