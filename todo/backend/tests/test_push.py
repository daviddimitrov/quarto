import json
import urllib.error
from datetime import date, datetime

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

import dates
import push
import retro
from conftest import USER, add_task

REAL_SEND = push.send


def keypair():
    private = ec.generate_private_key(ec.SECP256R1())
    fmt = serialization.PublicFormat.UncompressedPoint
    public = private.public_key().public_bytes(serialization.Encoding.X962, fmt)
    raw_private = private.private_numbers().private_value.to_bytes(32, "big")
    return push.b64u(raw_private), push.b64u(public)


@pytest.fixture
def vapid(monkeypatch):
    private, public = keypair()
    monkeypatch.setattr(push, "vapid_keys", lambda: {"privateKey": private, "publicKey": public})
    return public


def test_base64url_rundreise():
    assert push.unb64u(push.b64u(b"\x00\xffquarto")) == b"\x00\xffquarto"


def test_verschluesseln_liefert_aes128gcm_kopf():
    _, client_public = keypair()
    body = push.encrypt(client_public, push.b64u(b"0123456789abcdef"), b"hallo")
    assert len(body) > 16 + 4 + 1 + 65
    assert body[16:20] == (4096).to_bytes(4, "big")


def test_vapid_header(vapid):
    header = push.vapid_header("https://web.push.apple.com/abc")
    assert header.startswith("vapid t=")
    assert header.endswith(f"k={vapid}")


class FakeResponse:
    status = 201

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_send_erfolg_fehler_und_nur_https(vapid, monkeypatch):
    _, client_public = keypair()
    sub = {"endpoint": "https://push.example/x", "keys": {"p256dh": client_public, "auth": push.b64u(b"a" * 16)}}
    monkeypatch.setattr(push.urllib.request, "urlopen", lambda req, timeout: FakeResponse())
    assert REAL_SEND(sub, {"title": "t"}, "high") == 201

    def gone(req, timeout):
        raise urllib.error.HTTPError(req.full_url, 410, "Gone", {}, None)

    monkeypatch.setattr(push.urllib.request, "urlopen", gone)
    assert REAL_SEND(sub, {"title": "t"}) == 410
    with pytest.raises(ValueError, match="https"):
        REAL_SEND({**sub, "endpoint": "file:///etc/passwd"}, {})


def test_abo_speichern_und_abgelaufene_loeschen(profile, db, monkeypatch):
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    push.save_subscription(USER, {"endpoint": "https://b", "keys": {"p256dh": "k", "auth": "a"}})
    monkeypatch.setattr(push, "send", lambda sub, msg, urgency: 410 if sub["endpoint"] == "https://a" else 201)
    assert push.send_to_user(USER, {"title": "x"}) == 1
    remaining = [i["endpoint"] for i in push.query_all(f"USER#{USER}") if i["SK"].startswith("PUSH#")]
    assert remaining == ["https://b"]


def test_nachrichten(profile, db, monkeypatch):
    monkeypatch.setattr(push, "datetime", Saturday730)
    today = "2026-11-28"
    items = [
        add_task(db, "a", name="Ofen", priority=1, today=1, duration=10),
        add_task(db, "d", name="Steuer", long_term=True, deadline=today),
        add_task(db, "v", name="Brief", long_term=True, deadline="2026-11-01"),
        add_task(db, "w", name="Bericht", today=1, kontext="arbeit"),
    ]
    morning = push.morning_message(items, today)
    assert (morning["title"], morning["body"]) == ("3 wichtige To-dos", "")
    assert morning["url"].endswith("#/todo")
    assert push.evening_message(items)["title"] == "Noch 1 To-do · 10 min"
    assert push.evening_message([]) is None
    assert push.morning_message([], today) is None
    assert push.open_today_count(items) == 1


def test_morgens_um():
    assert push.morgens_um({}) == "07:30"
    alt = [{"time": "19:00", "kind": "offen"}, {"time": "08:15", "kind": "morgen"}]
    assert push.morgens_um({"notifications": alt}) == "08:15"
    assert push.morgens_um({"notifications": alt, "morgens_um": "06:00"}) == "06:00"


class Saturday730(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 11, 28, 7, 35, tzinfo=tz)


def test_lambda_handler_schickt_zur_eingestellten_zeit(profile, db, no_network, monkeypatch):
    monkeypatch.setattr(push, "datetime", Saturday730)
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    add_task(db, "a", name="Ofen", priority=1, today=1)
    out = push.lambda_handler({}, None)
    assert json.dumps(out)
    assert no_network
    assert no_network[-1]["title"] == "1 wichtiges To-do"


def test_lambda_handler_im_urlaub_nur_ohne_arbeit(profile, db, no_network, monkeypatch):
    monkeypatch.setattr(push, "datetime", Saturday730)
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "PROFILE"},
        UpdateExpression="SET vacation_from = :f, vacation_to = :t",
        ExpressionAttributeValues={":f": "2026-11-27", ":t": "2026-11-30"},
    )
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    add_task(db, "a", name="Folien", priority=1, today=1, kontext="arbeit")
    push.lambda_handler({}, None)
    assert not no_network
    add_task(db, "b", name="Ofen", priority=1, today=1)
    push.lambda_handler({}, None)
    assert no_network[-1]["title"] == "1 wichtiges To-do"


class Monday(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 11, 30, 8, 0, tzinfo=tz)


def test_icon_zahl_mit_arbeit_nur_werktags(profile, db, monkeypatch):
    items = [add_task(db, "p", today=1), add_task(db, "a", today=1, kontext="arbeit")]
    monkeypatch.setattr(push, "datetime", Saturday730)
    assert push.open_today_count(items) == 1
    monkeypatch.setattr(push, "datetime", Monday)
    assert push.open_today_count(items) == 2


def budget_event(subject="AWS Budgets: quarto-monat has exceeded your alert threshold"):
    return {"Records": [{"Sns": {"Subject": subject, "Message": "Budget Name: quarto-monat\nBudgeted Amount: $2.00"}}]}


def test_kostenwarnung_geht_an_nutzer_mit_finanzzugang(profile, db, no_network, monkeypatch):
    db.put_item(Item={"PK": "USER#u1", "SK": "PUSH#abc", "endpoint": "https://push.example/abc"})
    db.put_item(Item={"PK": "USER#u2", "SK": "PROFILE", "name": "Judith"})
    db.put_item(Item={"PK": "USER#u2", "SK": "PUSH#def", "endpoint": "https://push.example/def"})
    monkeypatch.setenv("ALERT_USERS", " DAVID ")
    assert push.alert_handler(budget_event(), None) == {"u1": 1}
    assert len(no_network) == 1
    assert no_network[0]["title"] == "AWS-Kosten zu hoch"
    assert no_network[0]["tag"] == "quarto-kosten"


def test_kostenwarnung_ohne_empfaenger_schickt_nichts(profile, db, no_network, monkeypatch):
    monkeypatch.delenv("ALERT_USERS", raising=False)
    assert push.alert_handler(budget_event(), None) == {}
    assert no_network == []


class Monday1400(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 11, 30, 14, 0, tzinfo=tz)


class Monday1800(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 11, 30, 18, 0, tzinfo=tz)


class Saturday0100(datetime):
    @classmethod
    def now(cls, tz=None):
        return cls(2026, 11, 28, 1, 0, tzinfo=tz)


def test_bis_zwei_uhr_zaehlt_der_vortag(profile, db, monkeypatch):
    """Samstag 1 Uhr ist noch Freitag: Arbeit zählt mit, Abend-To-dos warten nicht."""
    items = [
        add_task(db, "w", name="Bericht", today=1, kontext="arbeit"),
        add_task(db, "a", name="Küche", today=1, tageszeit="abends"),
    ]
    monkeypatch.setattr(push, "datetime", Saturday0100)
    assert push.open_today_count(items) == 2


def test_abend_todos_zaehlen_erst_ab_abend(profile, db, monkeypatch):
    items = [
        add_task(db, "t", name="Wäsche", today=1, duration=10),
        add_task(db, "a", name="Küche", today=1, duration=5, tageszeit="abends"),
        add_task(db, "x", name="Ofen", today=1, priority=1, tageszeit="abends"),
    ]
    monkeypatch.setattr(push, "datetime", Monday1400)
    assert push.open_today_count(items) == 1
    assert push.morning_message(items, "2026-11-30") is None
    monkeypatch.setattr(push, "datetime", Monday1800)
    assert push.open_today_count(items) == 3
    assert push.evening_message(items)["title"] == "Noch 3 To-dos · 15 min"
    assert push.morning_message(items, "2026-11-30")["title"] == "1 wichtiges To-do"
    # Eigene Uhrzeit aus dem Profil
    monkeypatch.setattr(push, "datetime", Monday1400)
    assert push.open_today_count([*items, {"SK": "PROFILE", "abend_ab": "13:00"}]) == 3


def dates_und_retro_am_montag(monkeypatch):
    """Beide melden sich auch um 18 Uhr und haben ihre eigene Uhr, sonst hängt der Test am echten Datum."""
    for modul in (dates, retro):
        monkeypatch.setattr(modul, "heute", lambda: date(2026, 11, 30))


def test_lambda_handler_abendmitteilung(profile, db, no_network, monkeypatch):
    monkeypatch.setattr(push, "datetime", Monday1800)
    dates_und_retro_am_montag(monkeypatch)
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    push.lambda_handler({}, None)
    assert not no_network
    add_task(db, "a", name="Küche", today=1, tageszeit="abends")
    push.lambda_handler({}, None)
    assert no_network[-1]["title"] == "Noch 1 To-do"
    assert no_network[-1]["badge"] == 1


def test_arbeit_morgens_nur_werktags_abends_nie(profile, db, monkeypatch):
    items = [add_task(db, "a", name="Folien", priority=1, today=1, kontext="arbeit")]
    monkeypatch.setattr(push, "datetime", Monday)
    assert push.morning_message(items, "2026-11-30")["title"] == "1 wichtiges To-do"
    assert push.evening_message(items) is None
    monkeypatch.setattr(push, "datetime", Saturday730)
    assert push.morning_message(items, "2026-11-28") is None


def test_todo_abgeschaltet(profile, db, no_network, monkeypatch):
    monkeypatch.setattr(push, "datetime", Monday1800)
    dates_und_retro_am_montag(monkeypatch)
    db.update_item(
        Key={"PK": profile["PK"], "SK": "PROFILE"},
        UpdateExpression="SET push_todo = :f",
        ExpressionAttributeValues={":f": False},
    )
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    add_task(db, "a", name="Küche", today=1)
    assert push.lambda_handler({}, None) == {}
    assert not no_network


def test_sammelnachricht_nur_eine_art():
    news = [{"SK": f"meal#{n}", "kind": "meal", "name": n, "at": 1} for n in ("Lasagne", "Curry")]
    assert push.news_message("Judith", news)["title"] == "Judith: 2 Essen geplant"
    assert push.news_message("Judith", news[:1])["title"] == "Judith: Essen geplant"


def test_sammelnachricht_an_den_anderen(profile, db, no_network, monkeypatch):
    db.put_item(Item={"PK": "USER#j", "SK": "PROFILE", "name": "Judith", "rolle": "familie"})
    monkeypatch.setenv("ROLLEN", json.dumps({"rollen": {"familie": {"bereiche": ["kino", "dinner"]}}}))
    for uid in (USER, "j"):
        push.save_subscription(uid, {"endpoint": f"https://{uid}", "keys": {"p256dh": "k", "auth": "a"}})
    push.add_news("judith", "meal", "1", "Lasagne")
    push.add_news("judith", "meal", "2", "Curry")
    push.add_news("judith", "meal", "3", "Weg")
    push.add_news("judith", "media", "movie-7", "Dune")
    push.remove_news("meal", "3")
    profiles = [p for p in db.scan()["Items"] if p["SK"] == "PROFILE"]

    # Noch keine 30 Minuten: nichts
    assert push.send_news(profiles) == {}
    assert not no_network

    later = push.time.time() + 31 * 60
    monkeypatch.setattr(push.time, "time", lambda: later)
    assert list(push.send_news(profiles)) == [USER]
    assert [(m["title"], m["body"], m["tag"], m["url"].split("#")[1]) for m in no_network] == [
        ("Judith: 2 Essen geplant", "", "quarto-partner-einkauf", "/einkauf/dinner"),
        ("Judith: Neu in Kino & TV", "", "quarto-partner-freizeit", "/freizeit/kino"),
    ]
    assert push.query_all(push.NEWS) == []


def test_sammelnachricht_abgeschaltet(profile, db, no_network, monkeypatch):
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "PROFILE"},
        UpdateExpression="SET push_freizeit = :f",
        ExpressionAttributeValues={":f": False},
    )
    push.save_subscription(USER, {"endpoint": "https://a", "keys": {"p256dh": "k", "auth": "a"}})
    push.add_news("judith", "media", "movie-7", "Dune")
    later = push.time.time() + 31 * 60
    monkeypatch.setattr(push.time, "time", lambda: later)
    push.add_news("judith", "cooked", "4", "Curry")
    push.send_news([p for p in db.scan()["Items"] if p["SK"] == "PROFILE"])
    assert [m["title"] for m in no_network] == ["Judith: Essen gekocht"]
