"""Kinder: Größen, Gesundheit, Nummern und Kontakte je Kind, für den ganzen Haushalt.

Alles liegt unter einem gemeinsamen Schlüssel (KINDER):
- KIND#<id>: name, geburtstag (YYYY-MM-DD oder leer), erwartet (noch nicht geboren, geburtstag ist dann der
  errechnete Termin), created, werte {feld: {wert, stand}} und
  felder {id: {titel, text}} für selbst benannte Angaben. „stand“ ist der Tag, an dem ein Wert zuletzt bestätigt wurde
- KONTAKT#<id>: rolle, name, adresse, telefon, website, kinder (IDs)
"""

import re
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

from collect_today import query_all, table
from geschenke import clean_link

PK = "KINDER"
WERTE = {
    *("kleidung", "schuhe", "groesse", "gewicht", "muetze", "windeln"),
    *("allergien", "unvertraeglichkeiten", "medikamente", "blutgruppe"),
    *("krankenkasse", "versichertennummer", "steuer_id", "ausweis", "ausweis_bis"),
}
FELD_ID = re.compile(r"[\w-]{1,40}")
MAX_FELDER = 50


def heute():
    return datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()


def zeile(value, size=120):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:size]


def datum(value):
    try:
        return date.fromisoformat(str(value)).isoformat() if value else ""
    except ValueError:
        raise ValueError("Das Datum ist ungültig") from None


def kind_dto(i):
    return {
        "id": i["SK"].removeprefix("KIND#"),
        "name": i["name"],
        "geburtstag": i.get("geburtstag", ""),
        "erwartet": bool(i.get("erwartet")),
        "werte": i.get("werte", {}),
        "felder": i.get("felder", {}),
    }


def kontakt_dto(i):
    felder = {k: i.get(k, "") for k in ("rolle", "name", "adresse", "telefon", "website")}
    return {"id": i["SK"].removeprefix("KONTAKT#"), **felder, "kinder": i.get("kinder", [])}


def load():
    items = query_all(PK)
    kinder = sorted((i for i in items if i["SK"].startswith("KIND#")), key=lambda i: i["created"])
    ids = {i["SK"].removeprefix("KIND#") for i in kinder}
    kontakte = [kontakt_dto(i) for i in items if i["SK"].startswith("KONTAKT#")]
    for k in kontakte:
        # Gehört ein Kontakt nur zu gelöschten Kindern, erscheint er bei allen, sonst wäre er unsichtbar
        k["kinder"] = [x for x in k["kinder"] if x in ids] or sorted(ids)
    return {
        "heute": heute(),
        "kinder": [kind_dto(i) for i in kinder],
        "kontakte": sorted(kontakte, key=lambda k: (k["rolle"] or k["name"]).lower()),
    }


def add_kind(body):
    name = zeile(body.get("name"), 60)
    if not name:
        raise ValueError("Name fehlt")
    kind_id = uuid.uuid4().hex[:12]
    item = {
        "PK": PK,
        "SK": f"KIND#{kind_id}",
        "name": name,
        "geburtstag": datum(body.get("geburtstag")),
        "erwartet": bool(body.get("erwartet")),
        "created": datetime.now(ZoneInfo("UTC")).isoformat(),
        "werte": {},
        "felder": {},
    }
    table.put_item(Item=item)
    return kind_dto(item)


def objekt(value):
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("Ungültige Angabe")
    return value


def update_kind(kind_id, body):
    """Ändert nur die mitgeschickten Angaben, damit sich zwei Geräte nicht gegenseitig überschreiben.

    Leere Angaben werden entfernt. None, wenn es das Kind nicht (mehr) gibt. Fehler als ValueError.
    """
    # (Pfad, neuer Wert), None entfernt
    changes = []
    if "name" in body:
        name = zeile(body["name"], 60)
        if not name:
            raise ValueError("Name fehlt")
        changes.append((["name"], name))
    if "geburtstag" in body:
        changes.append((["geburtstag"], datum(body["geburtstag"])))
    if "erwartet" in body:
        changes.append((["erwartet"], bool(body["erwartet"])))
    for key, value in objekt(body.get("werte")).items():
        if key not in WERTE:
            raise ValueError("Unbekannte Angabe")
        wert = datum(value) if key == "ausweis_bis" else str(value or "").strip()[:1000]
        changes.append((["werte", key], {"wert": wert, "stand": heute()} if wert else None))
    for key, value in objekt(body.get("felder")).items():
        if not FELD_ID.fullmatch(key):
            raise ValueError("Unbekannte Angabe")
        feld = objekt(value)
        titel, text = zeile(feld.get("titel"), 60), str(feld.get("text") or "").strip()[:1000]
        if value and not (titel and text):
            raise ValueError("Titel und Text sind nötig")
        changes.append((["felder", key], {"titel": titel, "text": text} if value else None))
    if not changes:
        raise ValueError("Nichts zu ändern")
    if len(changes) > MAX_FELDER:
        raise ValueError("Zu viele Angaben auf einmal")

    names, values, setzen, entfernen = {}, {}, [], []
    for n, (pfad, value) in enumerate(changes):
        platz = {f"#p{n}_{t}": teil for t, teil in enumerate(pfad)}
        names.update(platz)
        if value is None:
            entfernen.append(".".join(platz))
        else:
            values[f":v{n}"] = value
            setzen.append(f"{'.'.join(platz)} = :v{n}")
    ausdruck = [f"SET {', '.join(setzen)}"] if setzen else []
    if entfernen:
        ausdruck.append(f"REMOVE {', '.join(entfernen)}")
    try:
        item = table.update_item(
            Key={"PK": PK, "SK": f"KIND#{kind_id}"},
            UpdateExpression=" ".join(ausdruck),
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeNames=names,
            ReturnValues="ALL_NEW",
            **({"ExpressionAttributeValues": values} if values else {}),
        )["Attributes"]
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
    return kind_dto(item)


def save_kontakt(body, kontakt_id=None):
    """Neu oder ändern, immer mit allen Feldern. None, wenn es ihn nicht (mehr) gibt. Fehler als ValueError."""
    rolle, name = zeile(body.get("rolle"), 60), zeile(body.get("name"))
    if not rolle and not name:
        raise ValueError("Name fehlt")
    website, fehler = clean_link(body.get("website"))
    if fehler:
        raise ValueError(fehler)
    kinder = body.get("kinder")
    if not isinstance(kinder, list) or not kinder or len(kinder) > MAX_FELDER:
        raise ValueError("Bitte mindestens ein Kind wählen")
    item = {
        "PK": PK,
        "SK": f"KONTAKT#{kontakt_id or uuid.uuid4().hex[:12]}",
        "rolle": rolle,
        "name": name,
        "adresse": zeile(body.get("adresse"), 200),
        "telefon": zeile(body.get("telefon"), 40),
        "website": website,
        "kinder": [zeile(k, 40) for k in kinder],
    }
    try:
        # Hat ihn der andere inzwischen gelöscht, soll er nicht wieder auftauchen
        table.put_item(Item=item, **({"ConditionExpression": Attr("PK").exists()} if kontakt_id else {}))
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
    return kontakt_dto(item)


def delete(sort_key):
    table.delete_item(Key={"PK": PK, "SK": sort_key})
