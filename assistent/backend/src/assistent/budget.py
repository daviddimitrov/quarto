"""Harte Monatsgrenze für die Kosten des Assistenten, gemeinsam für den ganzen Haushalt.

Gezählt wird in US-Dollar, so rechnet Anthropic ab. Standard sind 1,00 $ im Monat (knapp 1 €), änderbar
über MONTHLY_LIMIT_USD. Ist die Grenze erreicht, lehnt der Assistent bis zum Monatsende ab.
"""

from __future__ import annotations

import os
from datetime import datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import boto3

BERLIN = ZoneInfo("Europe/Berlin")
PK = "BUDGET"


def month(now: datetime | None = None) -> str:
    return (now or datetime.now(BERLIN)).astimezone(BERLIN).strftime("%Y-%m")


class Budget:
    def __init__(self, table: Any | None = None, limit: Decimal | None = None) -> None:
        self._table = table
        self.limit = limit if limit is not None else Decimal(os.environ.get("MONTHLY_LIMIT_USD", "1.00"))

    def table(self) -> Any:
        if self._table is None:
            self._table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
        return self._table

    def spent(self) -> Decimal:
        item = self.table().get_item(Key={"pk": PK, "sk": month()}).get("Item") or {}
        return Decimal(str(item.get("usd", 0)))

    def exhausted(self) -> bool:
        return self.spent() >= self.limit

    def add(self, cost: Decimal) -> Decimal:
        result = self.table().update_item(
            Key={"pk": PK, "sk": month()},
            UpdateExpression="ADD usd :c, anfragen :one",
            ExpressionAttributeValues={":c": cost.quantize(Decimal("0.000001")), ":one": 1},
            ReturnValues="UPDATED_NEW",
        )
        return Decimal(str(result["Attributes"]["usd"]))
