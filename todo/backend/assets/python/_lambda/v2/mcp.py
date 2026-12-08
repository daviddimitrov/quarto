"""MCP-Server für die Arbeits-To-dos, als eigener Connector in claude.ai (Projekt „Deloitte“).

Nur Aufgaben mit Kontext Arbeit, alles andere bleibt unsichtbar. Anmeldung per OAuth über den Quarto-Pool:
claude.ai kennt den App-Client „Claude“ (Client-ID im Connector-Dialog) und meldet sich über die Cognito-Login-Seite
an, mit Passwort und Code. Die OAuth-Endpunkte hier reichen nur an Cognito weiter: Cognito selbst veröffentlicht
keine RFC-8414-Metadaten mit PKCE-Angabe und kennt den Parameter `resource` nicht.
Zustandslos (Streamable HTTP ohne SSE): Jede Anfrage bekommt genau eine JSON-Antwort.
Einstieg der ApiFn ist `lambda_handler` hier: Connector-Routen bleiben hier, alles andere geht an api.py.
"""

import base64
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from functools import cache

import boto3
from botocore.config import Config
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

import api
import rechte
from collect_today import query_all

REGION = os.environ.get("AWS_REGION", "eu-central-1")
VERSIONS = {"2025-03-26", "2025-06-18", "2025-11-25"}


def issuer():
    return f"https://cognito-idp.{REGION}.amazonaws.com/{os.environ.get('USER_POOL_ID', '')}"


@cache
def root():
    """Eigene Adresse aus SSM statt aus der Anfrage, sie landet in Headern und Metadaten. Schreibt der Stack selbst."""
    ssm = boto3.client("ssm", region_name=REGION, config=Config(connect_timeout=3, read_timeout=5))
    host = ssm.get_parameter(Name="/quarto/todo/api-host")["Parameter"]["Value"]
    return "https://" + host


def b64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# shortcut: Schlüssel einmal pro Lambda-Instanz, dreht Cognito sie, hilft ein Kaltstart; bei Bedarf kid-Miss neu laden
@cache
def jwks():
    with urllib.request.urlopen(issuer() + "/.well-known/jwks.json", timeout=5) as r:  # noqa: S310 - feste https-URL
        return {k["kid"]: k for k in json.load(r)["keys"]}


def claims(token):
    """Access-Token des Claude-Clients prüfen: Signatur, Aussteller, Client, Ablauf. Sonst None."""
    try:
        head, body, sig = token.split(".")
        h, c = json.loads(b64(head)), json.loads(b64(body))
        k = jwks().get(h.get("kid"))
        if h.get("alg") != "RS256" or k is None:
            return None
        pub = rsa.RSAPublicNumbers(int.from_bytes(b64(k["e"])), int.from_bytes(b64(k["n"]))).public_key()
        pub.verify(b64(sig), f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())
    except Exception:
        return None
    ok = (
        c.get("iss") == issuer()
        and c.get("token_use") == "access"
        and c.get("client_id") == os.environ.get("CLAUDE_CLIENT_ID")
        and c.get("exp", 0) > time.time()
    )
    return c if ok else None


def reply(status, payload=None, headers=None):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json", **(headers or {})},
        "body": "" if payload is None else json.dumps(payload, default=api.to_json, ensure_ascii=False),
    }


def form(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    return dict(urllib.parse.parse_qsl(raw))


def token(event):
    data = form(event)
    data.pop("resource", None)
    req = urllib.request.Request(  # noqa: S310 - feste https-URL aus dem Stack
        os.environ.get("LOGIN_URL", "") + "/oauth2/token",
        data=urllib.parse.urlencode(data).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as r:  # noqa: S310 - feste https-URL aus dem Stack
            return {"statusCode": r.status, "headers": {"Content-Type": "application/json"}, "body": r.read().decode()}
    except urllib.error.HTTPError as e:
        return {"statusCode": e.code, "headers": {"Content-Type": "application/json"}, "body": e.read().decode()}


# ---------- Werkzeuge ----------


def arbeit(uid):
    return [t for t in query_all(f"USER#{uid}") if t["SK"].startswith("TASK#") and t.get("kontext") == "arbeit"]


def view(t):
    return {
        "id": t["id"],
        "name": t["name"],
        "einmalig": bool(t.get("long_term")),
        "faellig": t.get("due_date"),
        "rhythmus": api.rhythm_label(t),
        "deadline": t.get("deadline"),
        "heute": t.get("today") == 1,
        "notiz": t.get("notiz"),
        "unteraufgaben": [{"name": s["name"], "erledigt": bool(s.get("done"))} for s in t.get("subtasks") or []],
    }


# Felder des Werkzeugs -> Felder von api.parse
FELDER = {
    "name": "name",
    "notiz": "notiz",
    "deadline": "deadline",
    "faellig": "dueDate",
    "rhythmus": "rhythm",
    "unteraufgaben": "subtasks",
}
DATUM = {"type": "string", "description": "YYYY-MM-DD"}
EIGENSCHAFTEN = {
    "name": {"type": "string"},
    "notiz": {"type": "string"},
    "deadline": {**DATUM, "description": "Nur einmalige: Deadline YYYY-MM-DD"},
    "rhythmus": {
        "type": "string",
        "description": "Macht das To-do wiederkehrend: Tage ('7'), Wochentag ('mo'..'so'), Monatstag ('15.') "
        "oder Monatsende ('eom'). Ohne Rhythmus ist es einmalig.",
    },
    "faellig": {**DATUM, "description": "Nur wiederkehrende: nächste Fälligkeit, Standard heute"},
    "heute": {"type": "boolean", "description": "Auf die Heute-Liste holen"},
    "unteraufgaben": {"type": "array", "items": {"type": "string"}},
}
ID = {"id": {"type": "string"}}


def tool(name, description, props=None, required=()):
    return {
        "name": name,
        "description": description,
        "inputSchema": {"type": "object", "properties": props or {}, "required": list(required)},
    }


TOOLS = [
    tool("arbeit_liste", "Alle offenen Arbeits-To-dos aus Quarto."),
    tool("arbeit_anlegen", "Neues Arbeits-To-do anlegen.", EIGENSCHAFTEN, ["name"]),
    tool("arbeit_aendern", "Arbeits-To-do ändern. Nur übergebene Felder ändern sich.", {**ID, **EIGENSCHAFTEN}, ["id"]),
    tool(
        "arbeit_erledigen",
        "Arbeits-To-do abhaken. Einmalige verschwinden, wiederkehrende rücken zur nächsten Fälligkeit.",
        ID,
        ["id"],
    ),
    tool("arbeit_loeschen", "Arbeits-To-do löschen (nicht erledigt, nur weg).", ID, ["id"]),
    tool("deloitte_status", "Letztes Ergebnis des stündlichen Anstoßes aus Quarto (Zeit und Erfolg oder Fehler)."),
    tool(
        "arbeit_aenderungen_seit",
        "Was sich an Arbeits-To-dos seit einem Zeitpunkt getan hat (höchstens 30 Tage zurück): art neu, geändert, "
        "erledigt oder gelöscht. quelle 'mcp' heißt: über diesen Connector, sonst direkt in Quarto.",
        {"seit": {"type": "string", "description": "ISO-Zeitpunkt, z. B. 2026-12-08T09:00"}},
        ["seit"],
    ),
]


def aenderungen(uid, seit, ohne_quelle=None):
    """Neu, geändert, gelöscht (ARBEIT#) und erledigt (DONE#) seit `seit`, älteste zuerst."""
    out = []
    for i in query_all(f"USER#{uid}"):
        if i["SK"].startswith("ARBEIT#"):
            art, zeit = i["art"], i["zeit"]
        elif i["SK"].startswith("DONE#") and i.get("kontext") == "arbeit":
            art, zeit = "erledigt", i.get("done_at", "")
        else:
            continue
        quelle = i.get("quelle", "quarto")
        if zeit > seit and quelle != ohne_quelle:
            out.append({"art": art, "id": i["task_id"], "name": i["name"], "zeit": zeit, "quelle": quelle})
    return sorted(out, key=lambda a: a["zeit"])


def fields(args):
    body = {FELDER[k]: v for k, v in args.items() if k in FELDER}
    if "heute" in args:
        body["today"] = 1 if args["heute"] else 0
    if body.get("rhythm"):
        body["longTerm"] = False
        body.setdefault("dueDate", api.today().isoformat())
    return body


def run(uid, name, args):
    """Führt ein Werkzeug aus, liefert (Fehler?, Daten)."""
    if name == "arbeit_liste":
        return False, [view(t) for t in arbeit(uid)]
    if name == "arbeit_anlegen":
        body = {"longTerm": True, **fields(args), "user_id": uid, "kontext": "arbeit"}
        status, data = api.create_task({"quelle": "mcp"}, body)
        return status >= 300, view(api.get_item(uid, data["task"]["id"])) if status < 300 else data
    if name == "deloitte_status":
        return False, {"status": (api.get_profile(uid) or {}).get("deloitte_status", "noch kein Lauf mit Änderungen")}
    if name == "arbeit_aenderungen_seit":
        # Mit Status des stündlichen Anstoßes: Clients mit älterer Werkzeugliste kennen deloitte_status nicht
        anstoss = (api.get_profile(uid) or {}).get("deloitte_status")
        return False, {"aenderungen": aenderungen(uid, str(args.get("seit", ""))), "anstoss": anstoss}
    task_id = str(args.get("id", ""))
    item = api.get_item(uid, task_id)
    if item is None or item.get("kontext") != "arbeit":
        return True, {"message": "Kein Arbeits-To-do mit dieser id"}
    p = {"userId": uid, "taskId": task_id, "quelle": "mcp"}
    if name == "arbeit_aendern":
        status, data = api.update_task(p, fields(args))
        return status >= 300, view(api.get_item(uid, task_id))
    if name == "arbeit_erledigen":
        status, data = api.set_done(p, {})
    elif name == "arbeit_loeschen":
        status, data = api.delete_task(p, {})
    else:
        return True, {"message": f"Unbekanntes Werkzeug {name}"}
    return status >= 300, data


def rpc(uid, msg):
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        wanted = params.get("protocolVersion")
        return {
            "protocolVersion": wanted if wanted in VERSIONS else "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "quarto-arbeit", "version": "1"},
            "instructions": "Arbeits-To-dos in Davids App Quarto. Erst arbeit_liste lesen, dann gezielt ändern.",
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        try:
            error, data = run(uid, params.get("name"), params.get("arguments") or {})
        except ValueError as e:
            error, data = True, {"message": str(e)}
        text = json.dumps(data, default=api.to_json, ensure_ascii=False)
        return {"content": [{"type": "text", "text": text}], "isError": error}
    return None


def handle(event):
    route = event["routeKey"]
    root_url = root()
    if route == "GET /.well-known/oauth-protected-resource":
        return reply(200, {"resource": root_url + "/mcp", "authorization_servers": [root_url]})
    if route == "GET /.well-known/oauth-authorization-server":
        return reply(
            200,
            {
                "issuer": root_url,
                "authorization_endpoint": root_url + "/oauth/authorize",
                "token_endpoint": root_url + "/oauth/token",
                "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none"],
                "scopes_supported": ["openid"],
            },
        )
    if route == "GET /oauth/authorize":
        # Cognito prüft redirect_uri gegen die Callback-URL des Claude-Clients, hier geht nur dorthin weiter
        q = {k: v for k, v in (event.get("queryStringParameters") or {}).items() if k != "resource"}
        login = os.environ.get("LOGIN_URL", "") + "/oauth2/authorize?"
        return {"statusCode": 302, "headers": {"Location": login + urllib.parse.urlencode({**q, "scope": "openid"})}}
    if route == "POST /oauth/token":
        return token(event)

    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    c = claims(headers.get("authorization", "").removeprefix("Bearer ").strip())
    if c is None:
        scheme = "Bearer"  # getrennt, sonst hält der Secret-Scanner den Header für ein Token
        meta = f'{scheme} resource_metadata="{root_url}/.well-known/oauth-protected-resource"'
        return reply(401, {"message": "Unauthorized"}, {"WWW-Authenticate": meta})
    uid = api.user_id_for(c.get("username"))
    if uid is None or not rechte.darf(rechte.bereiche(c), "todo"):
        return reply(403, {"message": "Forbidden"})
    try:
        msg = json.loads(event.get("body") or "{}")
    except ValueError:
        return reply(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
    if not isinstance(msg, dict) or "id" not in msg:
        return reply(202)  # Benachrichtigung wie notifications/initialized, keine Antwort
    result = rpc(uid, msg)
    if result is None:
        return reply(200, {"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "Method not found"}})
    return reply(200, {"jsonrpc": "2.0", "id": msg["id"], "result": result})


# Ohne JWT-Authorizer: Der Server prüft das Token selbst und muss bei 401 auf die OAuth-Metadaten verweisen
ROUTES = {
    "POST /mcp",
    "GET /.well-known/oauth-protected-resource",
    "GET /.well-known/oauth-authorization-server",
    "GET /oauth/authorize",
    "POST /oauth/token",
}


def lambda_handler(event, context):
    if event.get("routeKey") in ROUTES:
        return handle(event)
    return api.lambda_handler(event, context)
