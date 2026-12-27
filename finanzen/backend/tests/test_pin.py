import json
import time

import pytest

from haushalt import api


@pytest.fixture
def call(repo):
    def run(method, path, body=None, auth_time=1000):
        event = {
            "rawPath": f"/api/finanzen{path}",
            "requestContext": {
                "http": {"method": method},
                "authorizer": {"jwt": {"claims": {"username": "david", "auth_time": str(auth_time)}}},
            },
            "body": json.dumps(body) if body is not None else None,
        }
        res = api.handler(event, repo=repo)
        return res["statusCode"], json.loads(res["body"])

    return run


def test_set_and_check(call, repo):
    assert call("GET", "/pin") == (200, {"status": "neu"})
    assert call("PUT", "/pin", {"pin": "1234"}) == (200, {"ok": True, "status": "an"})
    assert call("GET", "/pin") == (200, {"status": "an"})
    assert call("POST", "/pin/check", {"pin": "1234"}) == (200, {"ok": True, "status": "an"})
    assert "1234" not in json.dumps(repo.get("PIN#david"), default=str)
    assert "hash" not in json.dumps(call("GET", "/state")[1])


@pytest.mark.parametrize("pin", ["123", "12345", "12a4", "1234\n", "١٢٣٤", 1234, ""])
def test_rejects_other_than_four_digits(call, pin):
    assert call("PUT", "/pin", {"pin": pin})[0] == 400
    assert call("GET", "/pin")[1]["status"] == "neu"


def test_correct_pin_resets_tries(call):
    call("PUT", "/pin", {"pin": "1234"})
    assert call("POST", "/pin/check", {"pin": "0000"})[1] == {"ok": False, "status": "an", "left": 4}
    call("POST", "/pin/check", {"pin": "1234"})
    assert call("POST", "/pin/check", {"pin": "0000"})[1]["left"] == 4


def test_five_wrong_need_new_login(call):
    call("PUT", "/pin", {"pin": "1234"})
    for left in (4, 3, 2, 1):
        assert call("POST", "/pin/check", {"pin": "0000"})[1]["left"] == left
    assert call("POST", "/pin/check", {"pin": "0000"})[1] == {"ok": False, "status": "anmelden"}
    # Die richtige PIN hilft nicht mehr, und ohne neue Anmeldung gibt es keine neue
    assert call("POST", "/pin/check", {"pin": "1234"})[1] == {"ok": False, "status": "anmelden"}
    assert call("PUT", "/pin", {"pin": "5678"})[0] == 403
    assert call("PUT", "/pin", {"pin": None})[0] == 403

    later = int(time.time()) + 60
    assert call("GET", "/pin", auth_time=later)[1] == {"status": "neu"}
    assert call("PUT", "/pin", {"pin": "5678"}, auth_time=later)[0] == 200
    assert call("POST", "/pin/check", {"pin": "5678"})[1]["ok"] is True


def test_forgot_needs_new_login(call):
    call("PUT", "/pin", {"pin": "1234"})
    assert call("POST", "/pin/forgot")[1] == {"status": "anmelden"}
    assert call("GET", "/pin")[1] == {"status": "anmelden"}
    assert call("GET", "/pin", auth_time=int(time.time()) + 60)[1] == {"status": "neu"}


def test_change_and_turn_off_need_old_pin(call):
    call("PUT", "/pin", {"pin": "1234"})
    assert call("PUT", "/pin", {"pin": "5678"})[0] == 400
    assert call("PUT", "/pin", {"pin": "5678", "old": "0000"})[1] == {"ok": False, "status": "an", "left": 4}
    assert call("PUT", "/pin", {"pin": None, "old": "0000"})[1]["left"] == 3
    assert call("PUT", "/pin", {"pin": "5678", "old": "1234"})[1]["ok"] is True
    assert call("PUT", "/pin", {"pin": None, "old": "5678"})[1] == {"ok": True, "status": "aus"}
    assert call("GET", "/pin")[1] == {"status": "aus"}
    assert call("POST", "/pin/check", {"pin": "0000"})[1]["ok"] is True
