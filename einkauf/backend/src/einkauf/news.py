"""Aktionen für die Sammelnachricht an den anderen (Essen geplant, gekocht).

Die Einträge liegen in der To-Do-Tabelle unter PK NEWS, der To-Do-Stack verschickt sie (push.send_news).
"""

from __future__ import annotations

import functools
import os
import time
from typing import Any

import boto3


@functools.cache
def table() -> Any:
    name = os.environ.get("QUICK_KEY_TABLE")
    return boto3.resource("dynamodb").Table(name) if name else None


def add(claims: dict[str, Any], kind: str, item_id: str, name: str) -> None:
    """Darf die eigentliche Aktion nie scheitern lassen."""
    login = str(claims.get("cognito:username") or claims.get("username") or "").lower()
    try:
        if login and table() is not None:
            table().put_item(
                Item={
                    "PK": "NEWS",
                    "SK": f"{kind}#{item_id}",
                    "by": login,
                    "kind": kind,
                    "name": name,
                    "at": int(time.time()),
                }
            )
    except Exception as e:
        print(f"Sammelnachricht nicht vorgemerkt: {e}")


def remove(kind: str, item_id: str) -> None:
    try:
        if table() is not None:
            table().delete_item(Key={"PK": "NEWS", "SK": f"{kind}#{item_id}"})
    except Exception as e:
        print(f"Sammelnachricht nicht entfernt: {e}")
