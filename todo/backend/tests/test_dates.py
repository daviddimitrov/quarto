import json
from datetime import date, datetime

import pytest

import dates
import push
from conftest import USER, call

BASE = "/user/{userId}/dates"
URL = "https://app/#/freizeit/dates"


@pytest.fixture
def am(monkeypatch):
    def set_day(iso):
        monkeypatch.setattr(dates, "heute", lambda: date.fromisoformat(iso))

    return set_day


def put(punkt, erledigt, monat="2027-02"):
    return call(f"PUT {BASE}/punkte/{{punkt}}", {"erledigt": erledigt, "monat": monat}, path={"punkt": punkt})


def test_abhaken_zuruecknehmen_und_monatswechsel(profile, am):
    am("2027-02-05")
    s = call(f"GET {BASE}")[1]
    assert (s["dran"], any(s["punkte"].values())) == ("Judith", False)
    assert put("paar", True)[1]["punkte"]["paar"] is True
    assert [n["SK"] for n in push.query_all(push.NEWS)] == ["date#2027-02-paar"]
    assert put("paar", False)[1]["punkte"]["paar"] is False
    assert push.query_all(push.NEWS) == []
    put("david_1", True)
    assert put("PK", True)[0] == 400
    assert put("paar", "ja")[0] == 400
    am("2027-03-01")
    # Die Seite stand noch auf Februar
    assert put("paar", True)[0] == 400
    s = call(f"GET {BASE}")[1]
    assert (s["dran"], any(s["punkte"].values())) == ("David", False)


def test_umstieg_vom_bot(profile, am):
    am("2026-12-27")
    s = dates.load()
    assert (s["dran"], all(s["punkte"].values()), dates.nachrichten(URL)) == ("Judith", True, [])
    # Auch der schon geplante Monat lässt sich wieder öffnen
    assert put("paar", False, "2026-12")[1]["punkte"] == {k: k != "paar" for k in dates.PUNKTE}
    am("2027-01-01")
    s = dates.load()
    assert (s["dran"], any(s["punkte"].values())) == ("David", False)
    m = dates.nachrichten(URL)[0]
    assert m["title"] == "Noch 5 Dates · 30 Tage"
    assert m["body"] == "Im Januar ist noch nichts geplant\nDavid ist mit der Idee dran"
    am("2027-01-27")
    for punkt in dates.PUNKTE:
        put(punkt, punkt != "david_2", "2027-01")
    m = dates.nachrichten(URL)[0]
    assert (m["title"], m["body"]) == ("Nur noch 4 Tage · 1 Date", "David Solo 2")


@pytest.mark.parametrize(
    ("tag", "title"),
    [
        ("2027-02-01", "Noch 4 Dates · 27 Tage"),
        ("2027-02-20", "Noch 4 Dates · 8 Tage"),
        ("2027-02-23", "Nur noch 5 Tage · 4 Dates"),
        ("2027-02-27", "Nur noch 1 Tag · 4 Dates"),
        ("2027-02-28", "Nur noch heute · 4 Dates"),
        ("2027-02-02", None),
        ("2027-02-22", None),
    ],
)
def test_erinnerungstage(profile, am, tag, title):
    am(tag)
    put("david_1", True)
    messages = dates.nachrichten(URL)
    assert [m["title"] for m in messages] == ([title] if title else [])
    if title:
        names = "Paar-Date, David Solo 2, Judith Solo 1, Judith Solo 2"
        assert messages[0]["body"] == f"{names}\nJudith ist mit der Idee dran"


def test_events_und_gutscheine(profile, am):
    am("2027-02-02")
    post, one = f"POST {BASE}/events", f"{BASE}/events/{{eventId}}"
    g = call(post, {"art": "gutschein", "name": " Massage  für zwei ", "datum": "2027-02-09"})[1]
    want = {"art": "gutschein", "name": "Massage für zwei", "datum": "2027-02-09", "notiz": "", "eingeloest": False}
    assert g == {"id": g["id"], **want}
    call(post, {"art": "gutschein", "name": "Kino"})
    call(post, {"art": "event", "name": "Lesung", "datum": "2027-02-03", "notiz": "20 Uhr"})
    for bad in ({"name": " "}, {"datum": "31.2."}, {"art": "x"}, {"art": "event", "datum": ""}):
        assert call(post, {**want, **bad})[0] == 400
    assert [x["name"] for x in call(f"GET {BASE}")[1]["events"]] == ["Lesung", "Massage für zwei", "Kino"]
    assert [(m["title"], m["body"]) for m in dates.nachrichten(URL)] == [
        ("Morgen: Lesung", "3. Februar · 20 Uhr"),
        ("Gutschein: noch 7 Tage", "Massage für zwei, bis 9. Februar"),
    ]
    assert dates.nachrichten(URL, date(2027, 2, 3)) == []
    path = {"eventId": g["id"]}
    assert call(f"PUT {one}", {**g, "eingeloest": True}, path=path)[1]["eingeloest"] is True
    assert len(dates.nachrichten(URL)) == 1
    assert call(f"DELETE {one}", path=path)[0] == 200
    assert call(f"PUT {one}", g, path=path)[0] == 404


def test_mitteilung_um_18_uhr_an_beide(profile, db, am, no_network, monkeypatch):
    am("2027-02-01")
    monkeypatch.setenv("ROLLEN", json.dumps({"rollen": {"familie": {"bereiche": ["dates"]}, "gast": {"bereiche": []}}}))
    for uid, name, rolle in (("j", "Judith", "familie"), ("g", "Gast", "gast")):
        db.put_item(Item={"PK": f"USER#{uid}", "SK": "PROFILE", "name": name, "rolle": rolle})
    for uid in (USER, "j", "g"):
        push.save_subscription(uid, {"endpoint": f"https://{uid}", "keys": {"p256dh": "k", "auth": "a"}})

    def um(hour):
        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2027, 2, 1, hour, 3, tzinfo=tz)

        monkeypatch.setattr(push, "datetime", Clock)
        push.lambda_handler({}, None)

    um(17)
    assert no_network == []
    um(18)
    assert [m["title"] for m in no_network] == ["Noch 5 Dates · 27 Tage"] * 2
    assert no_network[0]["url"].endswith("#/freizeit/dates")


def test_sammelnachricht_mit_dates():
    news = [{"SK": "date#1", "kind": "date", "name": "Paar-Date", "at": 1}]
    message = push.news_message("Judith", news)
    assert (message["title"], message["body"]) == ("Judith: Date geplant", "Paar-Date")
    assert message["url"].endswith("#/freizeit/dates")
    meal = {"SK": "meal#1", "kind": "meal", "name": "Curry", "at": 1}
    assert push.news_message("Judith", [*news, meal])["url"].endswith("#/einkauf/dinner")
