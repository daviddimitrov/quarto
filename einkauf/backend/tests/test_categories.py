import pytest

from einkauf import categories, logic
from test_api import call, group


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("Äpfel", "obst-gemuese"),
        ("Möhren", "obst-gemuese"),
        ("Moehren", "obst-gemuese"),
        ("Eisbergsalat", "obst-gemuese"),
        ("Preiselbeeren", "obst-gemuese"),
        ("Brötchen", "brot"),
        ("Vollkornbrot", "brot"),
        ("Eier", "kuehlregal"),
        ("Quark", "kuehlregal"),
        ("Créme fraîche", "kuehlregal"),
        ("Hähnchenbrust", "fleisch-fisch"),
        ("Rumpsteak", "fleisch-fisch"),
        ("Tomatenmark", "vorrat"),
        ("Basmatireis", "vorrat"),
        ("Kokosmilch", "vorrat"),
        ("Thunfisch", "vorrat"),
        ("Olivenöl", "backen-gewuerze"),
        ("Salz", "backen-gewuerze"),
        ("Butterkekse", "fruehstueck-suesses"),
        ("Haferflocken", "fruehstueck-suesses"),
        ("Bier", "getraenke"),
        ("Gin", "getraenke"),
        ("Zahnpasta", "drogerie"),
        ("Spülmaschinentabs", "haushalt"),
        ("Eis", "tiefkuehl"),
        ("TK Erbsen", "tiefkuehl"),
        ("Geschenkband", "sonstiges"),
    ],
)
def test_guess(name, expected):
    assert categories.guess(name) == expected


def test_every_rule_points_to_a_known_category():
    assert {c for _, _, c in categories.RULES} <= set(categories.KEYS)
    assert categories.KEYS[-1] == categories.FALLBACK


def test_override_id_is_stable_hex():
    first = categories.override_id("milch")
    assert first == categories.override_id("milch")
    assert first != categories.override_id("quark")
    assert len(first) == 32


def test_list_sorted_like_the_store(repo):
    for name in ["Zahnpasta", "Bier", "Äpfel", "Quark", "Brot", "Bananen", "Geschenkband"]:
        state = call(repo, "POST", "/lines", {"name": name})
    expected = ["Äpfel", "Bananen", "Brot", "Quark", "Bier", "Zahnpasta", "Geschenkband"]
    assert [g["name"] for g in state["list"]] == expected
    assert group(state, "Brot")["category"] == "brot"
    assert [c["key"] for c in state["categories"]] == categories.KEYS
    assert state["categories"][0] == {"key": "obst-gemuese", "label": "Obst & Gemüse"}


def test_done_lines_stay_at_the_bottom(repo):
    call(repo, "POST", "/lines", {"name": "Äpfel"})
    state = call(repo, "POST", "/lines", {"name": "Zahnpasta"})
    state = call(repo, "PATCH", "/lines", {"ids": group(state, "Äpfel")["ids"], "done": True})
    assert [(g["name"], g["done"]) for g in state["list"]] == [("Zahnpasta", False), ("Äpfel", True)]


def test_change_category_everywhere(repo):
    call(repo, "POST", "/lines", {"name": "Geschenkband"})
    state = call(repo, "PUT", "/categories", {"name": "geschenkband ", "category": "haushalt"})
    assert group(state, "Geschenkband")["category"] == "haushalt"
    assert next(s for s in state["suggestions"] if s["name"] == "Geschenkband")["category"] == "haushalt"
    # Back to the guess: nothing is stored any more
    state = call(repo, "PUT", "/categories", {"name": "Geschenkband", "category": "sonstiges"})
    assert group(state, "Geschenkband")["category"] == "sonstiges"
    assert repo.state()["categories"] == []


def test_change_category_rejects_unknown(repo):
    call(repo, "PUT", "/categories", {"name": "Milch", "category": "garten"}, status=400)
    call(repo, "PUT", "/categories", {"category": "haushalt"}, status=400)


def test_category_map_ignores_unknown_keys():
    state = {"categories": [{"name": "Milch", "category": "weg"}, {"name": "Band", "category": "haushalt"}]}
    assert logic.category_map(state) == {"band": "haushalt"}
