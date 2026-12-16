"""Zählt je Konto, wie weit die Bücher nachgeschlagen sind. Nur lesend, nur Zahlen (öffentliches Log)."""

import boto3
from boto3.dynamodb.conditions import Attr, Key

table = boto3.resource("dynamodb").Table("quarto")


def query(pk):
    items, start = [], {}
    while True:
        page = table.query(KeyConditionExpression=Key("PK").eq(pk), **start)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return items
        start = {"ExclusiveStartKey": page["LastEvaluatedKey"]}


for p in table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]:
    items = query(p["PK"])
    books = [i for i in items if i["SK"].startswith("BOOK#")]
    seeds = sorted(i["SK"] for i in items if i["SK"].startswith("BOOK_SEED#"))
    read = [b for b in books if b.get("status") == "gelesen"]
    print(
        f"{p.get('name', '?')}: {len(books)} Bücher, Importe {seeds or '-'}, "
        f"Cover {sum(bool(b.get('cover')) for b in books)}, "
        f"Sachbuch {sum(bool(b.get('sachbuch')) for b in books)}, "
        f"Roman/Sachbuch offen {sum(not b.get('kind_v') and not b.get('kind_manual') for b in books)}, "
        f"Genre offen {sum(not b.get('genre_v') for b in read)}, "
        f"Erstausgabe offen {sum(not b.get('first_v') for b in read)}"
    )
