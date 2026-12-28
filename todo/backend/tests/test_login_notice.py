from datetime import datetime
from types import SimpleNamespace

import login_notice
import push
from conftest import USER


def add_subscription(db, device):
    db.put_item(
        Item={
            "PK": f"USER#{USER}",
            "SK": f"PUSH#{device}",
            "endpoint": f"https://push.example/{device}",
            "keys": {"p256dh": "x", "auth": "y"},
        }
    )


def test_trigger_stoesst_nur_an_und_gibt_event_zurueck(monkeypatch):
    calls = []
    monkeypatch.setattr(login_notice, "lambda_client", lambda: SimpleNamespace(invoke=lambda **kw: calls.append(kw)))
    event = {"triggerSource": "PostAuthentication_Authentication", "userName": "David", "response": {}}
    context = SimpleNamespace(invoked_function_arn="arn:aws:lambda:eu-central-1:1:function:quarto-login-notice")

    assert login_notice.lambda_handler(event, context) is event
    assert calls[0]["InvocationType"] == "Event"
    assert calls[0]["FunctionName"] == context.invoked_function_arn
    assert b'"notify": "David"' in calls[0]["Payload"]


def test_trigger_laesst_login_nie_scheitern(monkeypatch):
    def broken():
        raise RuntimeError("kein Lambda")

    monkeypatch.setattr(login_notice, "lambda_client", broken)
    event = {"userName": "David"}
    assert login_notice.lambda_handler(event, SimpleNamespace(invoked_function_arn="arn")) is event


def test_schickt_an_alle_geraete(profile, db, no_network):
    add_subscription(db, "iphone")
    add_subscription(db, "mac")

    out = login_notice.lambda_handler({"notify": "david"}, None)

    assert out == {"ok": True}
    assert len(no_network) == 2
    assert no_network[0]["title"].startswith("Neue Anmeldung um ")
    assert no_network[0]["tag"] == "quarto-login"


def test_unbekannter_name_und_fehler_bleiben_still(profile, db, no_network, monkeypatch):
    assert login_notice.lambda_handler({"notify": "fremd"}, None) == {"ok": True}
    assert no_network == []

    def boom(*a, **k):
        raise RuntimeError("Push-Dienst weg")

    monkeypatch.setattr(push, "send_to_user", boom)
    add_subscription(db, "iphone")
    assert login_notice.lambda_handler({"notify": "david"}, None) == {"ok": True}


def test_nachricht_nennt_uhrzeit():
    message = login_notice.login_message(datetime(2026, 12, 3, 21, 14))
    assert message["title"] == "Neue Anmeldung um 21:14"
