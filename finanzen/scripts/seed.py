"""Lädt eine seed.json (Stammdaten + Historie) in die DynamoDB-Tabelle.

Die seed.json enthält echte Finanzdaten und gehört NICHT ins Repo.

    AWS_PROFILE=... python scripts/seed.py seed.json --table <TableName>
"""

from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend" / "src"))

from haushalt.repo import HOUSEHOLD


def items(seed: dict) -> list[dict]:
    result = [{"sk": "SETTINGS", **seed["settings"]}]
    result += [{"sk": f"CONTRACT#{c['id']}", **c} for c in seed["contracts"]]
    result += [{"sk": f"BUDGET#{b['valid_from']}", **b} for b in seed["budgets"]]
    result += [{"sk": f"MONTH#{m['month']}", **m} for m in seed["months"]]
    return [{"pk": HOUSEHOLD, **i} for i in result]


def main() -> None:
    import boto3

    parser = argparse.ArgumentParser()
    parser.add_argument("seed", type=Path)
    parser.add_argument("--table", required=True)
    args = parser.parse_args()
    path = args.seed.resolve()
    if path.suffix != ".json" or not path.is_file():
        parser.error("seed muss eine vorhandene .json-Datei sein")
    seed = json.loads(path.read_text(), parse_float=Decimal, parse_int=Decimal)
    table = boto3.resource("dynamodb").Table(args.table)
    with table.batch_writer() as batch:
        for item in items(seed):
            batch.put_item(Item=item)
    print(f"{len(items(seed))} Einträge geschrieben")


if __name__ == "__main__":
    main()
