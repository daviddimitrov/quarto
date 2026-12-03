import json

import pytest
from botocore.exceptions import ClientError

from auth import session

ORIGIN = "https://quarto.daviddimitrov.de"


def event(path, body=None, cookies=None, headers=None, method="POST"):
    h = {"x-quarto-auth": "1", "origin": ORIGIN} if headers is None else headers
    return {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "headers": h,
        "cookies": cookies or [],
        "body": json.dumps(body) if body is not None else None,
    }


class FakeCognito:
    def __init__(self, result=None, error=None):
        self.result = result or {"AccessToken": "a", "IdToken": "i", "ExpiresIn": 3600}
        self.error = error
        self.calls = []

    def initiate_auth(self, **kw):
        self.calls.append(("initiate", kw))
        if self.error:
            raise self.error
        return {"AuthenticationResult": self.result}

    def revoke_token(self, **kw):
        self.calls.append(("revoke", kw))
        if self.error:
            raise self.error


def denied(code="NotAuthorizedException"):
    return ClientError({"Error": {"Code": code, "Message": "x"}}, "InitiateAuth")


@pytest.fixture
def fake(monkeypatch):
    def install(**kw):
        f = FakeCognito(**kw)
        monkeypatch.setattr(session, "cognito", lambda: f)
        return f

    return install


def test_session_prueft_token_und_setzt_httponly_cookie(fake):
    f = fake()
    out = session.handler(event("/api/auth/session", {"refreshToken": "rt"}), None)
    assert out["statusCode"] == 204
    cookie = out["cookies"][0]
    assert cookie.startswith("quarto_rt=rt;")
    for part in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/api/auth"):
        assert part in cookie
    assert f.calls[0][1]["AuthParameters"] == {"REFRESH_TOKEN": "rt"}


def test_session_lehnt_ungueltige_tokens_ab(fake):
    fake(error=denied())
    assert session.handler(event("/api/auth/session", {"refreshToken": "alt"}), None)["statusCode"] == 401
    assert session.handler(event("/api/auth/session", {}), None)["statusCode"] == 400
    bad = event("/api/auth/session")
    bad["body"] = "kein json"
    assert session.handler(bad, None)["statusCode"] == 400


def test_refresh_mit_cookie_gibt_tokens(fake):
    fake()
    out = session.handler(event("/api/auth/refresh", cookies=["andere=1", "quarto_rt=rt"]), None)
    assert out["statusCode"] == 200
    assert json.loads(out["body"]) == {"AccessToken": "a", "IdToken": "i", "ExpiresIn": 3600}
    assert "cookies" not in out
    assert out["headers"]["Cache-Control"] == "no-store"


def test_refresh_mit_rotation_ersetzt_cookie(fake):
    fake(result={"AccessToken": "a", "IdToken": "i", "ExpiresIn": 3600, "RefreshToken": "neu"})
    out = session.handler(event("/api/auth/refresh", cookies=["quarto_rt=rt"]), None)
    assert out["cookies"][0].startswith("quarto_rt=neu;")


def test_refresh_ohne_oder_mit_widerrufenem_cookie(fake):
    fake(error=denied())
    assert session.handler(event("/api/auth/refresh"), None)["statusCode"] == 401
    out = session.handler(event("/api/auth/refresh", cookies=["quarto_rt=rt"]), None)
    assert out["statusCode"] == 401
    assert "Max-Age=0" in out["cookies"][0]


def test_andere_fehler_von_cognito_werden_nicht_verschluckt(fake):
    fake(error=denied("InternalErrorException"))
    with pytest.raises(ClientError):
        session.handler(event("/api/auth/refresh", cookies=["quarto_rt=rt"]), None)
    with pytest.raises(ClientError):
        session.handler(event("/api/auth/session", {"refreshToken": "rt"}), None)


def test_logout_widerruft_und_loescht_cookie(fake):
    f = fake()
    out = session.handler(event("/api/auth/logout", cookies=["quarto_rt=rt"]), None)
    assert out["statusCode"] == 204
    assert "Max-Age=0" in out["cookies"][0]
    assert f.calls == [("revoke", {"Token": "rt", "ClientId": session.CLIENT_ID})]


def test_logout_klappt_auch_ohne_cognito(fake):
    fake(error=denied("InternalErrorException"))
    assert session.handler(event("/api/auth/logout", cookies=["quarto_rt=rt"]), None)["statusCode"] == 204
    assert session.handler(event("/api/auth/logout"), None)["statusCode"] == 204


def test_fremde_seiten_und_falsche_routen(fake):
    fake()
    assert session.handler(event("/api/auth/refresh", headers={}), None)["statusCode"] == 403
    other = {"x-quarto-auth": "1", "origin": "https://boese.example"}
    assert session.handler(event("/api/auth/refresh", headers=other), None)["statusCode"] == 403
    assert (
        session.handler(event("/api/auth/refresh", headers={"X-Quarto-Auth": "1"}, cookies=["quarto_rt=r"]), None)[
            "statusCode"
        ]
        == 200
    )
    assert session.handler(event("/api/auth/refresh", method="GET"), None)["statusCode"] == 404
    assert session.handler(event("/api/auth/anders"), None)["statusCode"] == 404


def test_cognito_client_wird_einmal_angelegt():
    assert session.cognito() is session.cognito()
