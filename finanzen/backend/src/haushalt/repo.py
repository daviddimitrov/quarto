"""DynamoDB-Zugriff. Ein Haushalt = eine Partition (PK)."""

from __future__ import annotations

import os
from datetime import date
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from haushalt import domain

HOUSEHOLD = "HH#default"


class Repo:
    def __init__(self, table: Any | None = None) -> None:
        self.table = table or boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])

    # ---- Rohdaten -------------------------------------------------------- #

    def all_items(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq(HOUSEHOLD)}
        while True:
            page = self.table.query(**kwargs)
            items.extend(page["Items"])
            if "LastEvaluatedKey" not in page:
                return items
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def put(self, sk: str, data: dict[str, Any]) -> None:
        self.table.put_item(Item={"pk": HOUSEHOLD, "sk": sk, **data})

    def get(self, sk: str) -> dict[str, Any] | None:
        item = self.table.get_item(Key={"pk": HOUSEHOLD, "sk": sk}).get("Item")
        return strip_keys(item) if item else None

    def delete(self, sk: str) -> None:
        self.table.delete_item(Key={"pk": HOUSEHOLD, "sk": sk})

    def state(self) -> dict[str, Any]:
        state: dict[str, Any] = {"settings": {}, "contracts": [], "budgets": [], "months": {}, "debts": []}
        for item in self.all_items():
            sk = item["sk"]
            data = strip_keys(item)
            if sk == "SETTINGS":
                state["settings"] = data
            elif sk.startswith("CONTRACT#"):
                state["contracts"].append(data)
            elif sk.startswith("BUDGET#"):
                state["budgets"].append(data)
            elif sk.startswith("MONTH#"):
                state["months"][data["month"]] = data
            elif sk.startswith("DEBT#"):
                state["debts"].append(data)
        state["contracts"].sort(key=lambda c: (c.get("kind", "fix"), c["name"].lower()))
        state["budgets"].sort(key=lambda b: b["valid_from"])
        state["debts"].sort(key=lambda x: (bool(x.get("settled")), x.get("date", "")), reverse=False)
        return state


def strip_keys(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if k not in ("pk", "sk")}


# ---- Umwandlung in Domain-Objekte --------------------------------------- #


def to_settings(raw: dict[str, Any]) -> domain.Settings:
    return domain.Settings(
        income=tuple(
            domain.IncomeLine(
                i["person"], i["kind"], domain.d(i["amount"]), i.get("valid_from") or None, i.get("valid_to") or None
            )
            for i in raw.get("income", [])
        ),
        hohe_kante_months=int(raw.get("hohe_kante_months", 3)),
        sonderposten=tuple((s["name"], domain.d(s["amount"])) for s in raw.get("sonderposten", [])),
        split_rules=tuple(
            domain.SplitRule(r["valid_from"], {k: domain.d(v) for k, v in r["shares"].items()})
            for r in raw.get("split_rules", [])
        ),
        goals=tuple((g["account"], g["name"], domain.d(g["amount"])) for g in raw.get("goals", [])),
    )


def to_contract(raw: dict[str, Any]) -> domain.Contract:
    pct = raw.get("percent_of_income")
    amount = raw.get("amount")
    ends = raw.get("ends")
    return domain.Contract(
        id=raw["id"],
        name=raw["name"],
        who=raw.get("who", "Alle"),
        turnus=int(raw.get("turnus", 1)),
        amount=domain.d(amount) if amount is not None else None,
        percent_of_income=domain.d(pct) if pct is not None else None,
        ends=date.fromisoformat(ends) if ends else None,
        kind=raw.get("kind", "fix"),
        active=bool(raw.get("active", True)),
    )


def to_budget(raw: dict[str, Any]) -> domain.Budget:
    return domain.Budget(raw["valid_from"], domain.d(raw["life"]), domain.d(raw["fun"]))


def balances_of(month: dict[str, Any]) -> dict[str, Decimal]:
    return {k: domain.d(v) for k, v in (month.get("balances") or {}).items()}
