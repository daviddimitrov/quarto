"""Welche Bereiche ein Konto sehen und ändern darf.

Rollen sind Cognito-Gruppen, ihre Bereiche stehen in `rollen.json` im Repo-Root und kommen beim Deploy als
Umgebungsvariable ROLLEN in die Lambda. Ein Konto ohne Gruppe darf alles (das ist der Hauptnutzer). Ein Konto mit
einer Gruppe, die es in rollen.json nicht gibt, darf nichts: lieber zu viel gesperrt als zu viel gezeigt.
Dieselbe Logik steht in einkauf/backend/src/einkauf/rechte.py.
"""

import json
import os

ALLE = "*"


def rollen():
    return json.loads(os.environ.get("ROLLEN") or "{}")


def gruppen(claims):
    """Gruppen aus dem Token. Das HTTP-API reicht Listen-Claims als Text weiter, etwa "[familie andere]"."""
    raw = (claims or {}).get("cognito:groups")
    if not raw:
        return []
    if isinstance(raw, list):
        return [str(g) for g in raw]
    return [g for g in str(raw).strip("[]").replace(",", " ").split() if g]


def bereiche(claims):
    """Erlaubte Bereiche als Menge, ALLE für ein Konto ohne Rolle."""
    namen = gruppen(claims)
    if not namen:
        return ALLE
    definiert = rollen().get("rollen", {})
    erlaubt = set()
    for name in namen:
        erlaubt.update((definiert.get(name) or {}).get("bereiche", []))
    return frozenset(erlaubt)


def darf(erlaubt, bereich):
    return erlaubt == ALLE or bereich in erlaubt
