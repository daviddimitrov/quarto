"""Retro Romantico: regelmäßiges Paargespräch. Erst füllt jeder still aus, dann gehen beide es zusammen durch.

Alles liegt unter einem gemeinsamen Schlüssel (RETRO):
- EINSTELLUNG: wochen (Abstand zwischen zwei Gesprächen)
- RUNDE#0001: start (Tag, an dem sie aufging), todo (Tag, an dem das To-do entstand), je Person antworten#<Nutzer-ID>,
  fertig#<Nutzer-ID> und gemeldet#<Nutzer-ID> (Mitteilung an den anderen ist raus), gespraech (Stand des
  gemeinsamen Teils) und nach dem Abschluss datum. Die nächste Runde öffnet `wochen` nach `datum`

Was der andere geschrieben hat, verlässt den Server erst, wenn beide fertig sind.
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

import rechte
from collect_today import query_all, table

PK = "RETRO"
WOCHEN = 4
ERINNERN_ALLE = 3
WORTE = (
    "verliebt",
    "vertraut",
    "albern",
    "geborgen",
    "eingespielt",
    "müde",
    "gehetzt",
    "angespannt",
    "einsam",
    "hoffnungsvoll",
)
GEFUEHLE = ("überfordert", "traurig", "allein", "nicht gesehen", "unsicher", "wütend", "enttäuscht")
WUNSCH = ("ja", "anders", "nicht")


def heute():
    return datetime.now(ZoneInfo("Europe/Berlin")).date()


# ---------- Eingaben prüfen ----------


def text(wert, laenge=2000):
    return wert.strip()[:laenge] if isinstance(wert, str) else ""


def auswahl(werte, erlaubt, hoechstens):
    return [w for w in erlaubt if isinstance(werte, list) and w in werte][:hoechstens]


def liste(wert, laenge=0):
    """Liste aus Objekten, auf Wunsch genau so viele wie Personen."""
    werte = wert if isinstance(wert, list) else []
    return (werte + [None] * laenge)[:laenge] if laenge else werte


def antworten_aus(raw):
    """Nur bekannte Felder, unvollständig ist erlaubt (Entwurf)."""
    raw = raw if isinstance(raw, dict) else {}
    herz = raw.get("herz") if isinstance(raw.get("herz"), dict) else {}
    naehe = raw.get("naehe")
    danke = [
        {"was": text(d.get("was")), "zeigt": text(d.get("zeigt"))}
        for d in liste(raw.get("danke"))
        if isinstance(d, dict)
    ]
    return {
        "naehe": naehe if type(naehe) is int and 1 <= naehe <= 5 else 0,
        "worte": auswahl(raw.get("worte"), WORTE, 3),
        "dahinter": text(raw.get("dahinter")),
        "danke": [d for d in danke if d["was"] or d["zeigt"]][:3],
        "moment": text(raw.get("moment")),
        "gelungen": text(raw.get("gelungen")),
        "herz": {
            "nichts": herz.get("nichts") is True,
            "situation": text(herz.get("situation")),
            "gefuehle": auswahl(herz.get("gefuehle"), GEFUEHLE, len(GEFUEHLE)),
            **{k: text(herz.get(k)) for k in ("brauche", "blick", "anteil")},
        },
        "wunsch": text(raw.get("wunsch")),
    }


def vollstaendig(a):
    """Alles ausgefüllt, was nicht freiwillig ist. Dieselbe Regel je Seite steht in web/src/todo/retro.ts."""
    h = a["herz"]
    return bool(
        a["naehe"]
        and a["worte"]
        and a["danke"]
        and all(d["was"] and d["zeigt"] for d in a["danke"])
        and a["moment"]
        and a["gelungen"]
        and (h["nichts"] or (h["situation"] and h["gefuehle"] and h["brauche"] and h["blick"]))
        and a["wunsch"]
    )


def gespraech_aus(raw):
    """Stand des gemeinsamen Teils. Listen gelten je Person in der Reihenfolge von `personen`."""
    raw = raw if isinstance(raw, dict) else {}
    seite, pause = raw.get("seite"), raw.get("pause")
    return {
        "seite": seite if type(seite) is int and 0 <= seite < 100 else 0,
        "pause": pause if type(pause) is int and pause > 0 else 0,
        "schritte": [text(s, 300) for s in liste(raw.get("schritte"), 2)],
        "wuensche": [w if w in WUNSCH else "" for w in liste(raw.get("wuensche"), 2)],
        "verschoben": [v is True for v in liste(raw.get("verschoben"), 2)],
    }


# ---------- Runden ----------


def teilnehmer(profiles=None, bereich="retro"):
    """Alle mit dem Bereich, als (Nutzer-ID, Name) nach Namen: David, Judith."""
    if profiles is None:
        profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    return sorted(
        (
            (p["PK"].removeprefix("USER#"), p.get("name", "?"))
            for p in profiles
            if rechte.darf(rechte.bereiche({"cognito:groups": p.get("rolle")}), bereich)
        ),
        key=lambda p: p[1],
    )


def wochen(items):
    return int(next((i["wochen"] for i in items if i["SK"] == "EINSTELLUNG"), WOCHEN))


def naechste(items):
    """Tag, an dem die nächste Runde öffnet. None, solange es noch kein Gespräch gab."""
    letzte = max((i["datum"] for i in items if i.get("datum")), default=None)
    return letzte and date.fromisoformat(letzte) + timedelta(weeks=wochen(items))


def todo_id(nr):
    return f"retro-{nr}"


def todo_anlegen(nr, tag):
    """Einmaliges To-do, fällig heute, für alle mit To-Do-Bereich. Nach dem Gespräch hakt api.py es ab."""
    for uid, _ in teilnehmer(bereich="todo"):
        pk = f"USER#{uid}"
        ordnung = max((i.get("ordnung", 0) for i in query_all(pk) if i["SK"].startswith("TASK#")), default=0) + 1000
        table.put_item(
            Item={
                "PK": pk,
                "SK": f"TASK#{todo_id(nr)}",
                "id": todo_id(nr),
                "name": "Retro machen",
                "kontext": "privat",
                "long_term": True,
                "spontan": False,
                "today": 0,
                "ordnung": ordnung,
                "deadline": tag.isoformat(),
            }
        )


def todo_datieren(nr, tag):
    """To-do vom 01.01.2027, noch ohne Datum. Abgehakte und von Hand datierte bleiben, wie sie sind."""
    for uid, _ in teilnehmer(bereich="todo"):
        try:
            table.update_item(
                Key={"PK": f"USER#{uid}", "SK": f"TASK#{todo_id(nr)}"},
                UpdateExpression="SET deadline = :d",
                ExpressionAttributeValues={":d": tag.isoformat()},
                ConditionExpression=Attr("PK").exists() & Attr("deadline").not_exists(),
            )
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise


def offene_runde(items, tag):
    """Die laufende Runde. Ist eine fällig, wird sie hier angelegt, so zählen die Erinnerungen ab dem ersten Tag."""
    runden = [i for i in items if i["SK"].startswith("RUNDE#")]
    offen = next((r for r in runden if not r.get("datum")), None)
    faellig = naechste(items)
    if not offen:
        if faellig and faellig > tag:
            return None
        offen = {"PK": PK, "SK": f"RUNDE#{len(runden) + 1:04d}", "start": tag.isoformat()}
        try:
            table.put_item(Item=offen, ConditionExpression=Attr("PK").not_exists())
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            # Der andere war im selben Moment schneller
            offen = table.get_item(Key={"PK": PK, "SK": offen["SK"]}, ConsistentRead=True)["Item"]
    if not isinstance(offen.get("todo"), str):
        # True stammt aus der Zeit, als das To-do noch kein Datum hatte
        (todo_datieren if offen.get("todo") else todo_anlegen)(int(offen["SK"].removeprefix("RUNDE#")), tag)
        # Gemerkt, damit ein von Hand abgehaktes To-do nicht wiederkommt
        table.update_item(
            Key={"PK": PK, "SK": offen["SK"]},
            UpdateExpression="SET todo = :t",
            ExpressionAttributeValues={":t": tag.isoformat()},
        )
    return offen


def bereit(runde, personen):
    return len(personen) > 1 and all(runde.get(f"fertig#{uid}") for uid, _ in personen)


def abgeschlossen(runde, personen):
    return {
        "nr": int(runde["SK"].removeprefix("RUNDE#")),
        "datum": runde["datum"],
        "personen": [{"name": n, "antworten": runde.get(f"antworten#{uid}")} for uid, n in personen],
        "gespraech": runde["gespraech"],
    }


def load(user_id, tag=None):
    tag = tag or heute()
    items = query_all(PK)
    personen = teilnehmer()
    runde = offene_runde(items, tag)
    frueher = [
        abgeschlossen(i, personen)
        for i in sorted(items, key=lambda i: i["SK"], reverse=True)
        if i["SK"].startswith("RUNDE#") and i.get("datum")
    ]
    ergebnis = {"wochen": wochen(items), "naechste": None, "runde": None, "frueher": frueher}
    if not runde:
        return {**ergebnis, "naechste": naechste(items).isoformat()}
    alle = bereit(runde, personen)
    ergebnis["runde"] = {
        "nr": int(runde["SK"].removeprefix("RUNDE#")),
        "bereit": alle,
        "personen": [
            {
                "name": name,
                "ich": uid == user_id,
                "fertig": bool(runde.get(f"fertig#{uid}")),
                "antworten": runde.get(f"antworten#{uid}") if alle or uid == user_id else None,
            }
            for uid, name in personen
        ],
        "gespraech": runde.get("gespraech") or gespraech_aus({}),
    }
    return ergebnis


def aendern(nr, felder, bedingung):
    """Setzt Felder der laufenden Runde und gibt sie zurück. Fehler als ValueError, wenn sie schon weiter ist."""
    if type(nr) is not int:
        raise ValueError("Welche Retro?")
    # Nicht #n und :v, die vergibt boto3 für die Bedingung
    namen = {f"#f{i}": k for i, k in enumerate(felder)}
    try:
        return table.update_item(
            Key={"PK": PK, "SK": f"RUNDE#{nr:04d}"},
            UpdateExpression="SET " + ", ".join(f"{n} = :f{n[2:]}" for n in namen),
            ExpressionAttributeNames=namen,
            ExpressionAttributeValues={f":f{i}": v for i, v in enumerate(felder.values())},
            ConditionExpression=Attr("start").exists() & Attr("datum").not_exists() & bedingung,
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise ValueError("Diese Retro ist schon weiter. Bitte neu laden.") from None
        raise


def save_antworten(user_id, body):
    """Speichert eigene Antworten. Gibt zurück, wer davon erfährt: (Nutzer-IDs, Titel), sonst None."""
    antworten = antworten_aus(body.get("antworten"))
    fertig = body.get("fertig") is True
    if fertig and not vollstaendig(antworten):
        raise ValueError("Es fehlt noch eine Antwort")
    personen = teilnehmer()
    # Sind beide fertig, steht alles fest
    noch_offen = Attr(f"fertig#{user_id}").ne(True)
    for uid, _ in personen:
        if uid != user_id:
            noch_offen |= Attr(f"fertig#{uid}").ne(True)
    runde = aendern(body.get("nr"), {f"antworten#{user_id}": antworten, f"fertig#{user_id}": fertig}, noch_offen)
    if bereit(runde, personen):
        return [uid for uid, _ in personen], "Eure Retro ist bereit"
    # Nur beim ersten Mal, nicht nach jeder Änderung an den eigenen Antworten
    if not fertig or runde.get(f"gemeldet#{user_id}"):
        return None
    aendern(body.get("nr"), {f"gemeldet#{user_id}": True}, Attr("start").exists())
    name = next((n for uid, n in personen if uid == user_id), "?")
    return [uid for uid, _ in personen if uid != user_id], f"{name} ist fertig mit der Retro"


def save_gespraech(body, tag=None):
    """Merkt sich, wie weit ihr seid. Mit `fertig` ist die Retro abgeschlossen, `datum` zählt für die nächste."""
    bedingung = Attr("start").exists()
    for uid, _ in teilnehmer():
        bedingung &= Attr(f"fertig#{uid}").eq(True)
    felder = {"gespraech": gespraech_aus(body.get("gespraech"))}
    if body.get("fertig") is True:
        felder["datum"] = (tag or heute()).isoformat()
    aendern(body.get("nr"), felder, bedingung)


def save_wochen(wert):
    if type(wert) is not int or not 1 <= wert <= 12:
        raise ValueError("Der Abstand muss zwischen 1 und 12 Wochen liegen")
    table.put_item(Item={"PK": PK, "SK": "EINSTELLUNG", "wochen": wert})


# ---------- Mitteilungen ----------


def nachricht(titel, url):
    return {"title": titel, "body": "", "url": url, "tag": "quarto-retro"}


def erinnerungen(profiles, url, tag=None):
    """Um 18 Uhr: am ersten Tag und dann alle drei Tage an alle, die noch nicht fertig sind. Je Nutzer-ID."""
    tag = tag or heute()
    personen = teilnehmer(profiles)
    if len(personen) < 2:
        return {}
    runde = offene_runde(query_all(PK), tag)
    tage = (tag - date.fromisoformat(runde["start"])).days if runde else -1
    if tage % ERINNERN_ALLE or tage < 0:
        return {}
    titel = "Deine Retro ist noch offen" if tage else "Zeit für eure Retro"
    return {uid: nachricht(titel, url) for uid, _ in personen if not runde.get(f"fertig#{uid}")}
