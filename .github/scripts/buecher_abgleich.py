"""Einmalig: Bücher in Quarto mit Nook abgleichen, bevor sie in Quarto gelöscht werden. Nur lesend.

Gibt nur Zahlen aus (das Repo ist öffentlich, die Logs auch): Bücher je Quarto-Konto, wie viele davon in Nook
mit gleicher ID liegen, wie viele dort fehlen oder sich unterscheiden, und was sonst an Bücher-Einträgen existiert.
"""

import boto3
from boto3.dynamodb.conditions import Attr, Key

db = boto3.resource("dynamodb")
quarto = db.Table("quarto")
outputs = boto3.client("cloudformation").describe_stacks(StackName="Nook")["Stacks"][0]["Outputs"]
nook = db.Table(next(o["OutputValue"] for o in outputs if o["OutputKey"] == "TableName"))


def scan(table, **kwargs):
    while True:
        resp = table.scan(**kwargs)
        yield from resp["Items"]
        if "LastEvaluatedKey" not in resp:
            return
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


def query(table, pk, prefix):
    kwargs = {"KeyConditionExpression": Key("PK").eq(pk) & Key("SK").begins_with(prefix)}
    while True:
        resp = table.query(**kwargs)
        yield from resp["Items"]
        if "LastEvaluatedKey" not in resp:
            return
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


names = {p["PK"]: str(p.get("name", "?")) for p in scan(quarto, FilterExpression=Attr("SK").eq("PROFILE"))}
alle = list(scan(quarto, FilterExpression=Attr("SK").begins_with("BOOK") | Attr("PK").eq("BOOK_HEIGHT")))
books = [i for i in alle if i["SK"].startswith("BOOK#")]
print(f"Bücher-Einträge in Quarto gesamt: {len(alle)}, davon Bücher: {len(books)}")
for sk in sorted({i["SK"] for i in alle if i["PK"] != "BOOK_HEIGHT" and not i["SK"].startswith("BOOK#")}):
    print(f"  weitere: {sk}: {sum(1 for i in alle if i['SK'] == sk)}")
print(f"  weitere: BOOK_HEIGHT (Cache Höhenvergleich): {sum(1 for i in alle if i['PK'] == 'BOOK_HEIGHT')}")

# Nook-Konto je Quarto-Konto über den Umzugs-Marker
umzug = {m["from"]: m["PK"] for m in scan(nook, FilterExpression=Attr("SK").eq("IMPORT#quarto"))}
for pk in sorted({i["PK"] for i in books}):
    name = names.get(pk, "?")
    mine = {i["SK"]: i for i in books if i["PK"] == pk}
    target = umzug.get(name.lower())
    if not target:
        print(f"{name}: {len(mine)} Bücher, KEIN Umzug nach Nook gefunden")
        continue
    there = {i["SK"]: i for i in query(nook, target, "BOOK#")}
    fehlt = [sk for sk in mine if sk not in there]
    anders = [sk for sk in mine if sk in there and {**there[sk], "PK": pk} != mine[sk]]
    print(f"{name}: Quarto {len(mine)}, Nook {len(there)}, fehlen in Nook {len(fehlt)}, unterschiedlich {len(anders)}")
    # Nur Feldnamen und Status, keine Titel: Welche Seite hat was?
    for sk in fehlt:
        print(f"  fehlt in Nook: Status {mine[sk].get('status')}, Lesejahr {mine[sk].get('year')}")
    for sk in anders:
        q, n = mine[sk], there[sk]
        nur_q = sorted(k for k in q if k not in n)
        nur_n = sorted(k for k in n if k not in q)
        beide = sorted(k for k in q if k in n and k != "PK" and q[k] != n[k])
        print(f"  anders: nur Quarto {nur_q}, nur Nook {nur_n}, verschieden {beide}")
