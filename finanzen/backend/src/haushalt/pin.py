"""PIN vor den Finanzen: vier Ziffern je Konto, gilt auf allen Geräten.

Eine Sperre gegen jemanden mit dem entsperrten Handy in der Hand, kein zweiter Login: Gefragt wird in der App,
die übrigen Routen prüfen weiter nur das Token. Gespeichert wird nur ein Hash. Nach MAX_TRIES falschen Eingaben
oder „PIN vergessen“ gilt die PIN nicht mehr, eine neue geht erst nach einer neuen Anmeldung (auth_time im Token).
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from typing import Any

MAX_TRIES = 5
PIN_RE = re.compile(r"^[0-9]{4}\Z")


def _hash(pin: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 100_000).hex()


def status(item: dict[str, Any] | None, auth_time: int) -> str:
    """an: PIN eingeben, aus: keine Sperre, neu: PIN festlegen, anmelden: erst neu anmelden."""
    if not item:
        return "neu"
    if item.get("off"):
        return "aus"
    if "reset_at" in item:
        return "neu" if auth_time > item["reset_at"] else "anmelden"
    return "an"


def create(pin: str) -> dict[str, Any]:
    salt = secrets.token_hex(16)
    return {"salt": salt, "hash": _hash(pin, salt), "tries": 0}


def reset() -> dict[str, Any]:
    return {"reset_at": int(time.time())}


def matches(item: dict[str, Any], pin: str) -> bool:
    return hmac.compare_digest(_hash(pin, item["salt"]), item["hash"])
