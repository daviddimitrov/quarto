import json
import os
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.config import Config

from ordering import renumber

# Feste Timeouts, damit ein hängender Aufruf nicht die ganze Lambda-Laufzeit frisst
AWS_CONFIG = Config(connect_timeout=5, read_timeout=10, retries={"max_attempts": 3, "mode": "standard"})
table = boto3.resource("dynamodb", config=AWS_CONFIG).Table(os.environ.get("TABLE_NAME", "quarto"))
NO_VALUE = 10**9  # wie NULLS LAST in Postgres
PLAN = "PLAN#"  # Plan für einen Tag, siehe morgen.py
AUSZEITEN = ("vacation", "travel")  # Urlaub und Verreist, im Profil je mit _from und _to


def query_all(pk):
    kwargs = {"KeyConditionExpression": Key("PK").eq(pk)}
    items = []
    while True:
        resp = table.query(**kwargs)
        items += resp["Items"]
        if "LastEvaluatedKey" not in resp:
            return items
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


def kontext(t):
    return t.get("kontext", "privat")


def interval_days(t):
    """Rhythmus in Tagen: Zahl wie angegeben, Wochentag 7, Monatsregeln 30."""
    regel = t.get("regel") or ""
    if regel.startswith("woche:"):
        return 7
    if regel.startswith("mon"):
        return 30
    try:
        days = int(t.get("rhythm") or 0)
    except (TypeError, ValueError):
        return None
    return days if days > 0 else None


def overdue_days(t, today_date):
    return (today_date - datetime.fromisoformat(t["due_date"]).date()).days


def is_starving(t, today_date):
    """Hängt zu lange fest: überfällig um den eigenen Rhythmus, höchstens 7 Tage."""
    days = interval_days(t)
    limit = min(days, 7) if days else 7
    return overdue_days(t, today_date) >= limit


def pausierbar(t, art):
    """Was eine Auszeit anhält: Urlaub die Arbeit, eine Reise „nur zu Hause“ und Planta-Pflanzen."""
    if t.get("evergreen"):
        return False
    if art == "vacation":
        return kontext(t) == "arbeit"
    return kontext(t) == "privat" and bool(t.get("zuhause") or t.get("planta_key"))


def pausiert(t, profile, tag):
    """Ruht die Aufgabe an diesem Tag (ISO)? Beide Tage der Auszeit gehören dazu."""
    return any(
        pausierbar(t, art)
        and bool(profile.get(f"{art}_from"))
        and profile[f"{art}_from"] <= tag <= profile[f"{art}_to"]
        for art in AUSZEITEN
    )


def verschoben(tasks, art, von, bis):
    """(Aufgabe, neue Fälligkeit) für alles Pausierte, was bis zum Ende der Auszeit fällig war.

    Intervalle rücken um genau die freien Tage, Wochentage auf den ersten passenden Tag
    danach. Monatsregeln bleiben, sie stehen danach höchstens einmal überfällig da.
    Deadlines einmaliger Aufgaben bleiben, sie sind echte Termine.
    """
    days = (date.fromisoformat(bis) - date.fromisoformat(von)).days + 1
    result = []
    for t in tasks:
        due = t.get("due_date")
        regel = t.get("regel") or ""
        if not pausierbar(t, art) or not due or due > bis:
            continue
        if t.get("long_term") or t.get("spontan") or regel.startswith("mon"):
            continue
        faellig = date.fromisoformat(due)
        wochen = (date.fromisoformat(bis) - faellig).days // 7 + 1
        step = wochen * 7 if regel.startswith("woche:") else days
        result.append((t, (faellig + timedelta(days=step)).isoformat()))
    return result


def auszeit_beenden(pk, tasks, art, von, bis):
    """Schiebt das Pausierte nach hinten und löscht die Auszeit aus dem Profil."""
    moved = verschoben(tasks, art, von, bis)
    for t, due in moved:
        t["due_date"] = due
        table.update_item(
            Key={"PK": pk, "SK": t["SK"]},
            UpdateExpression="SET due_date = :d",
            ExpressionAttributeValues={":d": due},
        )
    table.update_item(
        Key={"PK": pk, "SK": "PROFILE"},
        UpdateExpression=f"REMOVE {art}_from, {art}_to",
    )
    return len(moved)


def renumber_today(pk):
    fresh = [i for i in query_all(pk) if i["SK"].startswith("TASK#")]
    # Von Hand Gezogenes gilt nur für den Tag
    for t in fresh:
        if "nach" in t:
            table.update_item(Key={"PK": pk, "SK": t["SK"]}, UpdateExpression="REMOVE nach")
    on_today = [t for t in fresh if t.get("today") == 1 and not t.get("evergreen")]
    for t, order in renumber(on_today):
        if t.get("ordnung") != order:
            table.update_item(
                Key={"PK": pk, "SK": t["SK"]},
                UpdateExpression="SET ordnung = :o",
                ExpressionAttributeValues={":o": order},
            )


def tomorrow_budget(profile, tasks):
    """Budget des nächsten Tages: offen gebliebene private Minuten von heute wandern mit, gedeckelt."""
    open_minutes = sum(
        int(t.get("duration") or 0)
        for t in tasks
        if kontext(t) == "privat" and t.get("today") == 1 and not t.get("spontan") and not t.get("long_term")
    )
    return min(int(profile.get("max_duration", 30)), int(profile.get("default_duration", 15)) + open_minutes)


def choose(tasks, day, budget):
    """Was an diesem Tag auf Heute kommt: (Schlüssel, private Minuten, Arbeit, Deadlines)."""
    today_iso = day.isoformat()

    def is_due(t):
        return (
            not t.get("spontan")
            and not t.get("long_term")
            and not t.get("evergreen")
            and t.get("due_date")
            and t["due_date"] <= today_iso
        )

    # Privat: nach Priorität, Fälligkeit und Rhythmus bis zum Zeitbudget
    private = [t for t in tasks if kontext(t) == "privat" and is_due(t)]
    private.sort(
        key=lambda t: (
            int(t.get("priority") or NO_VALUE),
            t["due_date"],
            int(t.get("rhythm") or NO_VALUE) if str(t.get("rhythm") or "").isdigit() else NO_VALUE,
        )
    )
    chosen, total = set(), 0

    # Erst was zu lange festhängt, am stärksten überfällige zuerst. Die erste
    # davon kommt immer rein, damit große Aufgaben nicht ewig hinten runterfallen
    starving = [t for t in private if is_starving(t, day)]
    starving.sort(key=lambda t: -overdue_days(t, day) / (interval_days(t) or 7))
    for t in starving:
        d = int(t.get("duration") or 0)
        if not chosen or d == 0 or total + d <= budget:
            total += d
            chosen.add(t["SK"])

    # Dann der Rest nach Priorität, kleine Aufgaben füllen übrige Minuten auf
    for t in private:
        d = int(t.get("duration") or 0)
        # Dauer 0 und ASAP (Priorität 1) kommen immer mit, auch wenn das Budget schon voll ist
        asap = int(t.get("priority") or 0) == 1
        if t["SK"] not in chosen and (d == 0 or asap or total + d <= budget):
            total += d
            chosen.add(t["SK"])

    # Arbeit: an Werktagen alles Fällige, ohne Budget
    work = [t for t in tasks if kontext(t) == "arbeit" and is_due(t)] if day.weekday() < 5 else []
    chosen.update(t["SK"] for t in work)

    # Einmalige Aufgaben erst am Tag der Deadline (oder danach) auf heute holen, ohne Budget.
    # Arbeit nur an Werktagen, freitags auch, was am Wochenende fällig wäre.
    weekend_end = (day + timedelta(days=2)).isoformat() if day.weekday() == 4 else today_iso
    deadline_tasks = [
        t
        for t in tasks
        if t.get("long_term")
        and t.get("deadline")
        and (
            (kontext(t) == "privat" and t["deadline"] <= today_iso)
            or (kontext(t) == "arbeit" and day.weekday() < 5 and t["deadline"] <= weekend_end)
        )
    ]
    chosen.update(t["SK"] for t in deadline_tasks)
    return chosen, total, work, deadline_tasks


def kennung(t):
    """Termin beim Planen. Ändert er sich danach (erledigt, verschoben), gilt der Plan für die Aufgabe nicht mehr."""
    return t.get("deadline" if t.get("long_term") else "due_date") or ""


def im_plan(plan, t):
    """Entscheidet der Plan über diese Aufgabe? Nicht bei später Angelegtem, Erledigtem oder Verschobenem."""
    return plan is not None and plan["stand"].get(t["id"]) == kennung(t)


def auswahl(plan, tasks, day, budget):
    """Wie choose, mit Plan aus morgen.py und Spontanem: das bleibt bis erledigt, Verschobenes kommt am Zieltag."""
    tasks = [t for t in tasks if not t.get("inaktiv")]
    frei = [t for t in tasks if not im_plan(plan, t)]
    chosen, total, work, deadline_tasks = choose(frei, day, budget)
    chosen.update(t["SK"] for t in tasks if im_plan(plan, t) and t["id"] in plan["drin"])
    chosen.update(
        t["SK"]
        for t in frei
        if t.get("spontan")
        and (
            t.get("today") == 1 or (t["due_date"] <= day.isoformat() if t.get("due_date") else bool(t.get("deadline")))
        )
        and (kontext(t) == "privat" or day.weekday() < 5)
    )
    return chosen, total, work, deadline_tasks


def collect_for_user(user_id, nightly):
    pk = f"USER#{user_id}"
    items = query_all(pk)
    profile = next((i for i in items if i["SK"] == "PROFILE"), None)
    if profile is None:
        return None
    # Gleiche Tagesgrenze wie api.today(): bis 2 Uhr gilt noch der Vortag
    now = datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)
    today = now.date().isoformat()
    tasks = [i for i in items if i["SK"].startswith("TASK#")]

    # Auszeit: Währenddessen ruht das Pausierte, danach rücken seine Fälligkeiten
    shifted = 0
    for art in AUSZEITEN:
        von, bis = profile.get(f"{art}_from"), profile.get(f"{art}_to")
        if nightly and von and bis and today > bis:
            shifted += auszeit_beenden(pk, tasks, art, von, bis)

    base = int(profile.get("default_duration", 15))
    maximum = int(profile.get("max_duration", 30))
    if nightly:
        alt = (now.date() - timedelta(days=120)).isoformat()
        # Erledigt-Einträge von gestern und älter braucht niemand mehr.
        # ARBEIT#: Reste des zurückgebauten Deloitte-Connectors (Dez. 2026), werden einmal mit aufgeräumt.
        for old in (
            i
            for i in items
            if (i["SK"].startswith(("DONE#", PLAN)) and i["SK"][5:15] < today)
            or i["SK"].startswith("ARBEIT#")
            # Bestellungen braucht nach der längsten üblichen Rückgabefrist niemand mehr
            or (i["SK"].startswith("BESTELLUNG#") and i["bestellt"] < alt)
        ):
            table.delete_item(Key={"PK": pk, "SK": old["SK"]})
        # Kopie eines Evergreens nach „Nicht heute“: ohne Termin käme sie nie zurück, der Evergreen selbst bleibt.
        # Mit Deadline (bestellungen.py) kommt sie am nächsten Tag wieder, siehe auswahl.
        reste = [
            t
            for t in tasks
            if t.get("spontan") and t.get("today") != 1 and not t.get("due_date") and not t.get("deadline")
        ]
        for t in reste:
            table.delete_item(Key={"PK": pk, "SK": t["SK"]})
        tasks = [t for t in tasks if t not in reste]
        budget = tomorrow_budget(profile, [t for t in tasks if not pausiert(t, profile, today)])
        table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression="SET budget = :b",
            ExpressionAttributeValues={":b": budget},
        )
    else:
        budget = min(maximum, max(base, int(profile.get("budget", base))))

    plan = next((i for i in items if i["SK"] == PLAN + today), None)
    aktiv = [t for t in tasks if not pausiert(t, profile, today)]
    chosen, total, work, deadline_tasks = auswahl(plan, aktiv, now.date(), budget)

    for t in tasks:
        # Pflanzenaufgaben aus Planta stehen immer auf heute, darum kümmert sich planta.py
        if t.get("spontan") or t.get("evergreen") or t.get("planta_key"):
            continue
        new = 1 if t["SK"] in chosen else 0
        if int(t.get("today", 0)) != new:
            table.update_item(
                Key={"PK": pk, "SK": t["SK"]},
                UpdateExpression="SET today = :v",
                ExpressionAttributeValues={":v": new},
            )
    # Per Morgen / Nächste Woche verschobene Evergreen-Kopien kommen am Zieltag zurück,
    # Arbeit nur werktags. Erledigte Unteraufgaben bleiben abgehakt.
    for t in aktiv:
        if not t.get("spontan"):
            continue
        if t["SK"] in chosen and t.get("today") != 1:
            table.update_item(
                Key={"PK": pk, "SK": t["SK"]},
                UpdateExpression="SET today = :v REMOVE due_date",
                ExpressionAttributeValues={":v": 1},
            )
        elif t["SK"] not in chosen and t.get("today") == 1 and im_plan(plan, t):
            # Aus dem Plan genommen: kommt am Tag danach wieder
            table.update_item(
                Key={"PK": pk, "SK": t["SK"]},
                UpdateExpression="SET today = :v, due_date = :d",
                ExpressionAttributeValues={":v": 0, ":d": (now.date() + timedelta(days=1)).isoformat()},
            )
    # Morgens Standardreihenfolge: Evergreens oben, Serien in der Mitte, Einmaliges unten
    if nightly:
        renumber_today(pk)
    return {
        "selected": sum(1 for t in tasks if t["SK"] in chosen and not t.get("spontan")),
        "minutes": total,
        "budget": budget,
        "arbeit": len(work),
        "deadline": len(deadline_tasks),
        "pausiert": len(tasks) - len(aktiv),
        "verschoben": shifted,
    }


def response(status, body):
    return {
        "statusCode": status,
        "headers": {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
        "body": json.dumps(body),
    }


def lambda_handler(event, context):
    user_id = (event.get("pathParameters") or {}).get("userId")
    if user_id:
        result = collect_for_user(user_id, nightly=False)
        if result is None:
            return response(404, {"message": "User not found"})
        return response(202, result)

    profiles = table.scan(FilterExpression=Attr("SK").eq("PROFILE"))["Items"]
    results = {}
    for p in profiles:
        uid = p["PK"].removeprefix("USER#")
        results[uid] = collect_for_user(uid, nightly=True)
    # Danach die fälligen Pflanzen aus Planta, ohne Budget auf heute
    # Erst hier, weil planta selbst collect_today importiert
    import planta  # noqa: PLC0415

    results["planta"] = planta.sync_all()
    import geschenke  # noqa: PLC0415

    day = (datetime.now(ZoneInfo("Europe/Berlin")) - timedelta(hours=2)).date()
    results["geschenke"] = geschenke.create_todos(day)
    print(json.dumps(results, default=str))
    return results
