"""DynamoDB-Zugriff. Der ganze Haushalt teilt sich eine Partition."""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

HOUSEHOLD = "HH#default"

# Präfixe der Sortierschlüssel
RECIPE = "RECIPE#"
STAPLE = "STAPLE#"
LINE = "LINE#"
MEAL = "MEAL#"
# Eigene Ladenkategorie eines Artikels, ID aus dem normalisierten Namen
CATEGORY = "CAT#"
# Früher selbst angelegte Rezept-Kategorien, nur noch zum Einordnen alter Rezepte (logic.with_fixed_groups)
DINNER_GROUPS = "DGROUPS#"
# Läden neben dem Supermarkt, ein Eintrag mit der ganzen Liste
STORES = "STORES#"
# Laden eines Artikels, ID aus dem normalisierten Namen. Ohne Eintrag gilt der Supermarkt
ITEM_STORE = "ISTORE#"


class Repo:
    def __init__(self, table: Any | None = None) -> None:
        self.table = table or boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])

    def all_items(self) -> Iterator[dict[str, Any]]:
        """Alle Einträge des Haushalts, Seite für Seite."""
        start: dict[str, Any] | None = None
        while True:
            extra = {"ExclusiveStartKey": start} if start else {}
            page = self.table.query(KeyConditionExpression=Key("pk").eq(HOUSEHOLD), **extra)
            yield from page["Items"]
            start = page.get("LastEvaluatedKey")
            if not start:
                return

    def get(self, prefix: str, item_id: str) -> dict[str, Any] | None:
        item = self.table.get_item(Key={"pk": HOUSEHOLD, "sk": prefix + item_id}).get("Item")
        return strip_keys(item) if item else None

    def put(self, prefix: str, data: dict[str, Any]) -> None:
        self.put_many([(prefix, data)])

    def put_many(self, items: list[tuple[str, dict[str, Any]]]) -> None:
        with self.table.batch_writer() as batch:
            for prefix, data in items:
                batch.put_item(Item={"pk": HOUSEHOLD, "sk": prefix + data["id"], **drop_none(data)})

    def delete_many(self, keys: list[tuple[str, str]]) -> None:
        with self.table.batch_writer() as batch:
            for prefix, item_id in keys:
                batch.delete_item(Key={"pk": HOUSEHOLD, "sk": prefix + item_id})

    def state(self) -> dict[str, Any]:
        buckets = {
            RECIPE: "recipes",
            STAPLE: "staples",
            LINE: "lines",
            MEAL: "meals",
            CATEGORY: "categories",
            DINNER_GROUPS: "dinner_groups",
            STORES: "stores",
            ITEM_STORE: "item_stores",
        }
        state: dict[str, Any] = {name: [] for name in buckets.values()}
        for item in self.all_items():
            for prefix, name in buckets.items():
                if item["sk"].startswith(prefix):
                    state[name].append(strip_keys(item))
        return state


def strip_keys(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if k not in ("pk", "sk")}


def drop_none(data: dict[str, Any]) -> dict[str, Any]:
    """DynamoDB speichert keine leeren Mengen, fehlend heißt „ohne Menge“."""
    result: dict[str, Any] = {}
    for key, value in data.items():
        if value is None:
            continue
        if isinstance(value, list):
            result[key] = [drop_none(v) if isinstance(v, dict) else v for v in value]
        elif isinstance(value, dict):
            result[key] = drop_none(value)
        else:
            result[key] = value
    return result
