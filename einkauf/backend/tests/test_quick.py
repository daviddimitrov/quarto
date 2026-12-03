import json
from decimal import Decimal

import pytest

from einkauf import api, quick
from test_api import call

KEY = "geheimer-schluessel"


class FakeTable:
    def __init__(self, hashes):
        self.items = [{"PK": f"USER#u{i}", "SK": "PROFILE", "quick_key_hash": h} for i, h in enumerate(hashes)]
        self.scans = 0

    def scan(self, **kwargs):
        self.scans += 1
        return {"Items": self.items}


@pytest.fixture
def keys():
    return quick.KeyCheck(FakeTable([quick.hash_key(KEY)]))


def siri(repo, keys, text, key=KEY, raw=None):
    event = {
        "rawPath": "/api/einkauf/quick",
        "requestContext": {"http": {"method": "POST"}},
        "headers": {"X-Quarto-Key": key} if key else {},
        "body": raw if raw is not None else json.dumps({"text": text}),
    }
    res = api.handler(event, repo=repo, keys=keys)
    assert res["headers"]["content-type"].startswith("text/plain")
    return res["statusCode"], res["body"]


def test_hash_wie_todo():
    # Gleicher Wert wie hashlib.sha256(b"abc").hexdigest() in todo/backend api.hash_key
    assert quick.hash_key("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"


def test_ohne_oder_mit_falschem_schluessel_403(repo, keys):
    assert siri(repo, keys, "Milch", key=None)[0] == 403
    assert siri(repo, keys, "Milch", key="falsch")[0] == 403
    assert call(repo, "GET", "/state")["list"] == []


def test_neuer_schluessel_gilt_sofort(keys):
    assert keys.valid(KEY)
    keys._table.items[0]["quick_key_hash"] = quick.hash_key("neu")
    assert not keys.valid(KEY)
    assert keys.valid("neu")


@pytest.mark.parametrize(
    ("part", "expected"),
    [
        ("Milch", ("Milch", None, "")),
        ("2 Liter Hafermilch", ("Hafermilch", Decimal(2), "l")),
        ("500g Mehl", ("Mehl", Decimal(500), "g")),
        ("zwei Packungen Butter", ("Butter", Decimal(2), "Packung")),
        ("1,5 kg Kartoffeln", ("Kartoffeln", Decimal("1.5"), "kg")),
        ("eine Gurke", ("Gurke", None, "")),
        ("3 Zitronen", ("Zitronen", Decimal(3), "")),
        ("2 mal Joghurt", ("Joghurt", Decimal(2), "")),
    ],
)
def test_artikel_verstehen(part, expected):
    assert quick.parse_item(part) == expected


def test_aufzaehlung_und_fuellwoerter():
    assert quick.split_items("Setz bitte Milch, Eier und 2 Liter Hafermilch auf die Einkaufsliste.") == [
        "Milch",
        "Eier",
        "2 Liter Hafermilch",
    ]


def test_legt_artikel_an_und_antwortet(repo, keys):
    status, text = siri(repo, keys, "Milch, Brot und 2 Liter Hafermilch")
    assert status == 200
    assert text == "Milch, Brot und Hafermilch stehen auf der Einkaufsliste."
    names = {g["name"]: (g["qty"], g["unit"]) for g in call(repo, "GET", "/state")["list"]}
    assert names == {"Milch": (None, ""), "Brot": (None, ""), "Hafermilch": (2, "l")}


def test_schreibweise_aus_dem_katalog_und_menge_addiert(repo, keys):
    call(repo, "POST", "/lines", {"name": "Haferflocken", "qty": 500, "unit": "g"})
    assert siri(repo, keys, "haferflocken")[1] == "Haferflocken steht auf der Einkaufsliste."
    names = [g["name"] for g in call(repo, "GET", "/state")["list"]]
    assert names == ["Haferflocken", "Haferflocken"]  # mit und ohne Einheit getrennt


def test_haushalt_wird_abgehakt_statt_doppelt(repo, keys):
    state = call(repo, "POST", "/staples", {"list": "haushalt", "name": "Spülmittel", "qty": 1, "unit": "Stück"})
    staple = state["staples"][0]
    assert siri(repo, keys, "Spülmittel")[1] == "Spülmittel steht auf der Einkaufsliste."
    state = call(repo, "GET", "/state")
    assert state["staples"][0]["open"] is True
    assert state["list"][0]["origins"] == ["Haushalt"]
    answer = siri(repo, keys, "spülmittel und Brot")[1]
    assert answer == "Brot steht auf der Einkaufsliste. Spülmittel stand schon drauf."
    assert staple["id"]


def test_liste_vorlesen(repo, keys):
    assert siri(repo, keys, "Was steht auf der Liste?")[1] == "Die Einkaufsliste ist leer."
    siri(repo, keys, "Milch und Brot")
    assert siri(repo, keys, "Was steht auf der Liste")[1] == "Auf der Liste: Brot und Milch."


def test_leer_oder_unsinn(repo, keys):
    assert siri(repo, keys, "   ")[0] == 400
    assert siri(repo, keys, None, raw="Milch")[1] == "Milch steht auf der Einkaufsliste."
    assert siri(repo, keys, "und, und")[1] == "Ich habe nichts verstanden."
    assert siri(repo, keys, "x" * 100)[0] == 400
