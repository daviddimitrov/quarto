"""Refresh-Token im HttpOnly-Cookie statt im localStorage.

Läuft hinter CloudFront unter /api/auth/*, also auf derselben Domain wie die App. Das Cookie ist HttpOnly,
Secure, SameSite=Strict und gilt nur für /api/auth: Script auf der Seite kann es nicht lesen, und es geht
nur an diese drei Routen mit.

- POST /api/auth/session: nach dem Login gibt die App den Refresh-Token einmal ab, er landet im Cookie.
- POST /api/auth/refresh: neue Access- und ID-Tokens mit dem Cookie.
- POST /api/auth/logout: Token bei Cognito widerrufen und Cookie löschen.

Gegen fremde Seiten (CSRF): SameSite=Strict, dazu muss jede Anfrage den Header X-Quarto-Auth tragen, den ein
fremdes Formular nicht setzen kann, und ein mitgeschickter Origin muss die App sein.
"""

import functools
import json
import os

import boto3
from botocore.config import Config

COOKIE = "quarto_rt"
PATH = "/api/auth"
MAX_AGE = 365 * 24 * 3600
ORIGIN = os.environ.get("APP_ORIGIN", "https://quarto.daviddimitrov.de")
CLIENT_ID = os.environ.get("CLIENT_ID", "")


@functools.cache
def cognito():
    """Ein Client pro Lambda-Instanz."""
    return boto3.client(
        "cognito-idp",
        region_name=os.environ.get("COGNITO_REGION", "eu-central-1"),
        config=Config(connect_timeout=3, read_timeout=5, retries={"max_attempts": 2}),
    )


def set_cookie(token):
    return f"{COOKIE}={token}; Path={PATH}; Max-Age={MAX_AGE}; HttpOnly; Secure; SameSite=Strict"


def clear_cookie():
    return f"{COOKIE}=; Path={PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Strict"


def response(status, body=None, cookies=None):
    out = {"statusCode": status, "headers": {"Cache-Control": "no-store"}}
    if body is not None:
        out["headers"]["Content-Type"] = "application/json"
        out["body"] = json.dumps(body)
    if cookies:
        out["cookies"] = cookies
    return out


def cookie_token(event):
    for c in event.get("cookies") or []:
        name, _, value = c.partition("=")
        if name.strip() == COOKIE and value:
            return value.strip()
    return None


def allowed(event):
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if headers.get("x-quarto-auth") != "1":
        return False
    origin = headers.get("origin")
    return origin is None or origin == ORIGIN


def tokens_for(refresh_token):
    """Neue Tokens von Cognito. Wirft NotAuthorizedException, wenn der Refresh-Token nicht (mehr) gilt."""
    result = cognito().initiate_auth(
        AuthFlow="REFRESH_TOKEN_AUTH", ClientId=CLIENT_ID, AuthParameters={"REFRESH_TOKEN": refresh_token}
    )["AuthenticationResult"]
    return result


def rejected(err):
    return getattr(err, "response", {}).get("Error", {}).get("Code") in (
        "NotAuthorizedException",
        "InvalidParameterException",
    )


def session(event):
    try:
        token = (json.loads(event.get("body") or "{}") or {}).get("refreshToken")
    except (ValueError, AttributeError):
        token = None
    if not isinstance(token, str) or not token or len(token) > 3800:
        return response(400, {"message": "refreshToken fehlt"})
    try:
        result = tokens_for(token)
    except Exception as e:
        if rejected(e):
            return response(401, {"message": "Refresh-Token ungültig"}, [clear_cookie()])
        raise
    return response(204, cookies=[set_cookie(result.get("RefreshToken") or token)])


def refresh(event):
    token = cookie_token(event)
    if not token:
        return response(401, {"message": "Nicht angemeldet"})
    try:
        result = tokens_for(token)
    except Exception as e:
        if rejected(e):
            return response(401, {"message": "Abgemeldet"}, [clear_cookie()])
        raise
    # Bei Token-Rotation kommt ein neuer Refresh-Token mit, der ersetzt das Cookie
    cookies = [set_cookie(result["RefreshToken"])] if result.get("RefreshToken") else None
    body = {"AccessToken": result["AccessToken"], "IdToken": result["IdToken"], "ExpiresIn": result["ExpiresIn"]}
    return response(200, body, cookies)


def logout(event):
    token = cookie_token(event)
    if token:
        try:
            cognito().revoke_token(Token=token, ClientId=CLIENT_ID)
        except Exception as e:  # Abmelden klappt auch, wenn Cognito nicht erreichbar ist
            print(f"Widerruf fehlgeschlagen: {type(e).__name__}")
    return response(204, cookies=[clear_cookie()])


ROUTES = {"/api/auth/session": session, "/api/auth/refresh": refresh, "/api/auth/logout": logout}


def handler(event, context):
    method = event.get("requestContext", {}).get("http", {}).get("method")
    route = ROUTES.get(event.get("rawPath", ""))
    if method != "POST" or not route:
        return response(404, {"message": "Unbekannt"})
    if not allowed(event):
        return response(403, {"message": "Nicht erlaubt"})
    return route(event)
