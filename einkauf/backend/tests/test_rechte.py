"""Rollen im Einkauf: Familie darf Einkaufsliste und Family Dinner, nicht Haushalt und Lebensmittel."""

import json
import pathlib

import pytest

from einkauf import api, rechte

ROLLEN = (pathlib.Path(__file__).parents[3] / "rollen.json").read_text()


@pytest.fixture(autouse=True)
def rollen(monkeypatch):
    monkeypatch.setenv("ROLLEN", ROLLEN)


def call(repo, method, path, body=None, groups="[familie]"):
    claims = {"username": "judith"}
    if groups:
        claims["cognito:groups"] = groups
    event = {
        "rawPath": "/api/einkauf" + path,
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "body": json.dumps(body) if body is not None else None,
    }
    res = api.handler(event, repo=repo)
    return res["statusCode"], json.loads(res["body"])


def test_gruppen_und_bereiche():
    assert rechte.gruppen({"cognito:groups": "[familie andere]"}) == ["familie", "andere"]
    assert rechte.gruppen({"cognito:groups": ["familie"]}) == ["familie"]
    assert rechte.bereiche({}) == rechte.ALLE
    assert rechte.bereiche({"cognito:groups": "[gast]"}) == frozenset()


def test_hauptkonto_sieht_alles(repo):
    call(repo, "POST", "/staples", {"name": "Spülmittel", "list": "haushalt"}, groups=None)
    status, state = call(repo, "GET", "/state", groups=None)
    assert status == 200
    assert [s["name"] for s in state["staples"]] == ["Spülmittel"]


def test_familie_ohne_vorrat(repo):
    call(repo, "POST", "/staples", {"name": "Spülmittel", "list": "haushalt"}, groups=None)
    status, state = call(repo, "GET", "/state")
    assert status == 200
    assert state["staples"] == []
    assert call(repo, "POST", "/staples", {"name": "Salz", "list": "lebensmittel"})[0] == 403
    staple_id = call(repo, "GET", "/state", groups=None)[1]["staples"][0]["id"]
    assert call(repo, "POST", f"/staples/{staple_id}/toggle", {})[0] == 403
    assert call(repo, "PUT", f"/staples/{staple_id}", {"name": "x", "list": "haushalt"})[0] == 403
    assert call(repo, "DELETE", f"/staples/{staple_id}")[0] == 403


def test_familie_darf_liste_und_dinner(repo):
    status, state = call(repo, "POST", "/lines", {"name": "Brot", "unit": ""})
    assert status == 200
    assert state["list"]
    recipe = {"name": "Lasagne", "ingredients": [{"name": "Quark", "qty": 200, "unit": "g"}]}
    status, state = call(repo, "POST", "/recipes", recipe)
    assert status == 200
    assert [r["name"] for r in state["recipes"]] == ["Lasagne"]
    status, state = call(repo, "POST", "/meals", {"recipe": state["recipes"][0]["id"]})
    assert status == 200
    quark = next(g for g in state["list"] if g["name"] == "Quark")
    status, state = call(repo, "POST", "/lines/adjust", {"ids": quark["ids"], "qty": 100, "unit": "g"})
    assert status == 200
    assert next(g for g in state["list"] if g["name"] == "Quark")["qty"] == 100
    assert call(repo, "POST", "/finish")[0] == 200


def test_unbekannte_rolle_gesperrt(repo):
    assert call(repo, "GET", "/state", groups="[gast]")[0] == 403
    assert call(repo, "POST", "/lines", {"name": "Brot"}, groups="[gast]")[0] == 403
    assert call(repo, "POST", "/lines/adjust", {"ids": ["a" * 32], "qty": 1}, groups="[gast]")[0] == 403


def test_nur_dinner_sieht_keine_liste(repo, monkeypatch):
    monkeypatch.setenv("ROLLEN", json.dumps({"rollen": {"koch": {"bereiche": ["dinner"]}}}))
    call(repo, "POST", "/lines", {"name": "Brot", "unit": ""}, groups=None)
    status, state = call(repo, "GET", "/state", groups="[koch]")
    assert status == 200
    assert state["list"] == []
