import base64
import io
import json
import time

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

import api
import collect_today
import deloitte
import mcp
from conftest import USER, add_task

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
HOST = "abc.execute-api.eu-central-1.amazonaws.com"


def enc(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def jwt(**over):
    claims = {
        "iss": mcp.issuer(),
        "token_use": "access",
        "client_id": "claude",
        "exp": time.time() + 60,
        "username": "david",
        **over,
    }
    head = enc(json.dumps({"alg": "RS256", "kid": "k1"}).encode())
    body = enc(json.dumps(claims).encode())
    sig = KEY.sign(f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{head}.{body}.{enc(sig)}"


@pytest.fixture(autouse=True)
def keys(monkeypatch):
    monkeypatch.setenv("CLAUDE_CLIENT_ID", "claude")
    monkeypatch.setenv("LOGIN_URL", "https://login.example")
    n = KEY.public_key().public_numbers()
    jwk = {"kid": "k1", "n": enc(n.n.to_bytes(256)), "e": enc(n.e.to_bytes(3))}
    monkeypatch.setattr(mcp, "jwks", lambda: {"k1": jwk})
    monkeypatch.setattr(mcp, "root", lambda: f"https://{HOST}")


def req(route, body=None, token=None, **extra):
    event = {
        "routeKey": route,
        "requestContext": {"domainName": HOST},
        "headers": {"Authorization": f"Bearer {token}"} if token else {},
        "body": json.dumps(body) if body is not None else None,
        **extra,
    }
    return mcp.lambda_handler(event, None)


def tool(werkzeug, token=None, **args):
    msg = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": werkzeug, "arguments": args}}
    resp = req("POST /mcp", msg, token or jwt())
    result = json.loads(resp["body"])["result"]
    return result["isError"], json.loads(result["content"][0]["text"])


def test_ohne_token_401_mit_metadaten(profile):
    resp = req("POST /mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert resp["statusCode"] == 401
    assert f"https://{HOST}/.well-known/oauth-protected-resource" in resp["headers"]["WWW-Authenticate"]


@pytest.mark.parametrize(
    "token",
    [
        jwt(client_id="web"),
        jwt(token_use="id"),
        jwt(exp=time.time() - 1),
        jwt(iss="https://evil"),
        jwt()[:-4] + "AAAA",
        "kaputt",
    ],
)
def test_falsche_tokens(profile, token):
    assert req("POST /mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token)["statusCode"] == 401


def test_rolle_ohne_todo_gesperrt(profile):
    token = jwt(**{"cognito:groups": ["familie"]})
    assert req("POST /mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token)["statusCode"] == 403


def test_metadaten_und_weiterleitung():
    pr = json.loads(req("GET /.well-known/oauth-protected-resource")["body"])
    assert pr == {"resource": f"https://{HOST}/mcp", "authorization_servers": [f"https://{HOST}"]}
    meta = json.loads(req("GET /.well-known/oauth-authorization-server")["body"])
    assert meta["code_challenge_methods_supported"] == ["S256"]
    q = {"client_id": "claude", "resource": f"https://{HOST}/mcp", "code_challenge": "x", "scope": "irgendwas"}
    loc = req("GET /oauth/authorize", queryStringParameters=q)["headers"]["Location"]
    assert loc.startswith("https://login.example/oauth2/authorize?")
    assert "resource" not in loc
    assert "scope=openid" in loc


def test_initialize_und_liste(profile):
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}
    body = json.loads(req("POST /mcp", init, jwt())["body"])
    assert body["result"]["protocolVersion"] == "2025-06-18"
    assert req("POST /mcp", {"jsonrpc": "2.0", "method": "notifications/initialized"}, jwt())["statusCode"] == 202
    names = [
        t["name"]
        for t in json.loads(req("POST /mcp", {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, jwt())["body"])[
            "result"
        ]["tools"]
    ]
    assert "arbeit_anlegen" in names


def test_nur_arbeit_sichtbar_und_aenderbar(profile, db):
    add_task(db, "p", name="Bad putzen", kontext="privat")
    add_task(db, "a", name="Staffit", kontext="arbeit", rhythm=7, due_date="2026-12-01")
    assert [t["name"] for t in tool("arbeit_liste")[1]] == ["Staffit"]
    assert tool("arbeit_erledigen", id="p")[0] is True
    assert tool("arbeit_loeschen", id="p")[0] is True
    assert api.get_item(USER, "p") is not None


def test_anlegen_aendern_erledigen(profile):
    err, t = tool("arbeit_anlegen", name="Deck bauen", deadline="2026-12-20", unteraufgaben=["Folie 1"])
    assert not err
    assert t["einmalig"] is True
    assert t["deadline"] == "2026-12-20"
    err, t = tool("arbeit_aendern", id=t["id"], rhythmus="mo", notiz="jede Woche")
    assert (err, t["einmalig"], t["rhythmus"], t["notiz"]) == (False, False, "mo", "jede Woche")
    assert tool("arbeit_aendern", id=t["id"], rhythmus="quatsch")[0] is True
    assert tool("arbeit_erledigen", id=t["id"])[0] is False
    log = tool("arbeit_aenderungen_seit", seit="2000-01-01")[1]["aenderungen"]
    assert [a["art"] for a in log] == ["neu", "geändert", "erledigt"]
    assert {a["quelle"] for a in log} == {"mcp"}


def test_deloitte_meldet_nur_neues_aus_quarto(profile, db, monkeypatch):
    monkeypatch.setenv("HAUSHALT_USER", "david")
    monkeypatch.setenv("DELOITTE_FIRE_URL", "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire")
    monkeypatch.setenv("DELOITTE_FIRE_TOKEN", "t")
    sent = []
    monkeypatch.setattr(deloitte, "fire", lambda url, token, text: sent.append(text))
    add_task(db, "a", name="Staffit", kontext="arbeit")
    add_task(db, "b", name="Über Connector", kontext="arbeit")
    add_task(db, "p", name="Privat", kontext="privat")
    api.set_done({"userId": USER, "taskId": "a"}, {})
    api.set_done({"userId": USER, "taskId": "b", "quelle": "mcp"}, {})
    api.create_task({}, {"user_id": USER, "name": "Neu in Quarto", "kontext": "arbeit", "longTerm": True})
    api.update_task({"userId": USER, "taskId": "p"}, {"name": "Privat 2"})
    api.update_task({"userId": USER, "taskId": "b"}, {"ordnung": 5})  # Umsortieren zählt nicht
    assert deloitte.handler({}, None) == 2
    assert "erledigt: Staffit" in sent[0]
    assert "neu: Neu in Quarto" in sent[0]
    assert "Über Connector" not in sent[0]
    assert "Privat" not in sent[0]
    assert deloitte.handler({}, None) is None
    api.update_task({"userId": USER, "taskId": "p"}, {"kontext": "arbeit"})
    api.delete_task({"userId": USER, "taskId": "p"}, {})
    assert deloitte.handler({}, None) == 2
    assert "neu: Privat 2" in sent[1]
    assert "gelöscht: Privat 2" in sent[1]


def test_deloitte_ohne_zugang_tut_nichts(profile, monkeypatch):
    monkeypatch.setenv("HAUSHALT_USER", "david")
    monkeypatch.delenv("DELOITTE_FIRE_URL", raising=False)
    assert tool("deloitte_status")[1]["status"] == "noch kein Lauf mit Änderungen"
    assert deloitte.handler({}, None) is None
    assert "aus: url=False" in tool("deloitte_status")[1]["status"]


def test_fire_nur_anthropic():
    with pytest.raises(ValueError, match=r"api\.anthropic\.com"):
        deloitte.fire("https://evil.example", "t", "x")


def test_arbeit_erledigt_bleibt_30_tage(profile, db):
    db.put_item(
        Item={"PK": f"USER#{USER}", "SK": "DONE#2000-01-01#x", "kontext": "arbeit", "task_id": "x", "name": "alt"}
    )
    recent = (collect_today.datetime.now() - collect_today.timedelta(days=3)).date().isoformat()
    db.put_item(Item={"PK": f"USER#{USER}", "SK": f"DONE#{recent}#a", "kontext": "arbeit", "task_id": "a", "name": "a"})
    db.put_item(Item={"PK": f"USER#{USER}", "SK": f"DONE#{recent}#p", "kontext": "privat", "task_id": "p", "name": "p"})
    db.put_item(Item={"PK": f"USER#{USER}", "SK": "ARBEIT#2000-01-01T00:00#x", "task_id": "x", "name": "alt"})
    collect_today.collect_for_user(USER, nightly=True)
    left = {i["SK"] for i in collect_today.query_all(f"USER#{USER}") if i["SK"].startswith("DONE#")}
    assert left == {f"DONE#{recent}#a"}


class Antwort:
    status = 200

    def __init__(self, body=b"{}"):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_token_ohne_resource_an_cognito(monkeypatch):
    seen = []
    monkeypatch.setattr(mcp.urllib.request, "urlopen", lambda r, timeout: seen.append(r) or Antwort(b'{"a":1}'))
    body = base64.b64encode(b"grant_type=authorization_code&code=c&resource=https%3A%2F%2Fx").decode()
    resp = mcp.handle(
        {"routeKey": "POST /oauth/token", "requestContext": {"domainName": HOST}, "body": body, "isBase64Encoded": True}
    )
    assert resp["body"] == '{"a":1}'
    assert seen[-1].full_url == "https://login.example/oauth2/token"
    assert b"resource" not in seen[-1].data


def test_token_fehler_von_cognito_durchreichen(monkeypatch):
    def fail(r, timeout):
        raise mcp.urllib.error.HTTPError(r.full_url, 400, "bad", {}, io.BytesIO(b'{"error":"invalid_grant"}'))

    monkeypatch.setattr(mcp.urllib.request, "urlopen", fail)
    resp = mcp.handle(
        {"routeKey": "POST /oauth/token", "requestContext": {"domainName": HOST}, "body": "grant_type=refresh_token"}
    )
    assert (resp["statusCode"], resp["body"]) == (400, '{"error":"invalid_grant"}')


def test_fire_schickt_text(monkeypatch):
    seen = []
    monkeypatch.setattr(deloitte.urllib.request, "urlopen", lambda r, timeout: seen.append(r) or Antwort())
    assert deloitte.fire("https://api.anthropic.com/v1/claude_code/routines/trig_1/fire", "t", "hallo") == 200
    assert json.loads(seen[0].data) == {"text": "hallo"}
    assert seen[0].get_header("Authorization") == "Bearer t"


def test_unbekannte_methode_und_kaputtes_json(profile):
    body = json.loads(req("POST /mcp", {"jsonrpc": "2.0", "id": 1, "method": "gibtsnicht"}, jwt())["body"])
    assert body["error"]["code"] == -32601
    event = {
        "routeKey": "POST /mcp",
        "requestContext": {"domainName": HOST},
        "headers": {"authorization": f"Bearer {jwt()}"},
        "body": "{",
    }
    assert mcp.lambda_handler(event, None)["statusCode"] == 400
    assert tool("gibtsnicht", id="x")[0] is True


def test_root_aus_ssm(monkeypatch):
    monkeypatch.undo()
    mcp.root.cache_clear()
    mcp.boto3.client("ssm", region_name="eu-central-1").put_parameter(
        Name="/quarto/todo/api-host", Value=HOST, Type="String", Overwrite=True
    )
    assert mcp.root() == f"https://{HOST}"


def test_deloitte_fehler_als_push(profile, db, monkeypatch):
    monkeypatch.setenv("HAUSHALT_USER", "david")
    monkeypatch.setenv("DELOITTE_FIRE_URL", " https://api.anthropic.com/v1/claude_code/routines/trig_1/fire\n")
    monkeypatch.setenv("DELOITTE_FIRE_TOKEN", "Bearer t ")
    seen, pushed = [], []

    def fail(url, token, text):
        seen.append((url, token))
        raise deloitte.urllib.error.HTTPError(url, 401, "Unauthorized", {}, io.BytesIO(b"token invalid"))

    monkeypatch.setattr(deloitte, "fire", fail)
    monkeypatch.setattr(deloitte.push, "send_to_user", lambda uid, msg, urgency: pushed.append(msg))
    add_task(db, "a", name="Staffit", kontext="arbeit")
    api.set_done({"userId": USER, "taskId": "a"}, {})
    with pytest.raises(deloitte.urllib.error.HTTPError):
        deloitte.handler({}, None)
    assert seen == [("https://api.anthropic.com/v1/claude_code/routines/trig_1/fire", "t")]
    assert "token invalid" in pushed[0]["body"]
    assert "deloitte_bis" not in api.get_profile(USER)
    with pytest.raises(deloitte.urllib.error.HTTPError):
        deloitte.handler({}, None)
    assert len(pushed) == 1  # derselbe Fehler meldet sich nicht jede Stunde neu
    assert "fehler" in tool("deloitte_status")[1]["status"]
    assert "token invalid" in tool("arbeit_aenderungen_seit", seit="2000-01-01")[1]["anstoss"]
