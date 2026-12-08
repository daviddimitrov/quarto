import json

import boto3
import pytest

from conftest import FakeLambda
from einkauf import categories, ki, logic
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
        ("Kräuterquark", "kuehlregal"),
        ("Kräuterbutter", "kuehlregal"),
        ("Erdbeerjoghurt", "kuehlregal"),
        ("Kartoffeln", "obst-gemuese"),
        ("Gemüsebrühe", "vorrat"),
        ("Tomatensauce", "vorrat"),
        ("Paniermehl", "vorrat"),
        ("Erdbeermarmelade", "fruehstueck-suesses"),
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


def test_assistant_files_new_names_once(repo, assistant):
    assistant.answer = {"Geschenkband": "haushalt", "Hafermilch": "kuehlregal"}
    call(repo, "POST", "/lines", {"name": "Geschenkband"})
    state = call(repo, "POST", "/lines", {"name": "Hafermilch"})
    assert group(state, "Geschenkband")["category"] == "haushalt"
    assert group(state, "Hafermilch")["category"] == "kuehlregal"
    assert next(s for s in state["suggestions"] if s["name"] == "Geschenkband")["category"] == "haushalt"
    # Jeder Name kostet nur einmal, auch bei anderer Schreibweise
    call(repo, "POST", "/lines", {"name": "geschenkband"})
    assert assistant.calls == [["Geschenkband"], ["Hafermilch"]]
    stored = {c["name"]: (c["category"], c["source"]) for c in repo.state()["categories"]}
    assert stored == {"Geschenkband": ("haushalt", "ki"), "Hafermilch": ("kuehlregal", "ki")}


def test_names_left_out_by_the_assistant_get_the_guess(repo, assistant):
    assistant.answer = {"Äpfel": "obst-gemuese"}
    call(repo, "POST", "/recipes", {"name": "Kuchen", "ingredients": [{"name": "Äpfel"}, {"name": "Mehl"}]})
    call(repo, "GET", "/state")
    stored = {c["name"]: (c["category"], c["source"]) for c in repo.state()["categories"]}
    assert stored == {"Äpfel": ("obst-gemuese", "ki"), "Mehl": ("backen-gewuerze", "schaetzung")}


def test_without_assistant_the_guess_applies_and_nothing_is_stored(repo, assistant):
    state = call(repo, "POST", "/lines", {"name": "Zahnpasta"})
    assert group(state, "Zahnpasta")["category"] == "drogerie"
    assert repo.state()["categories"] == []
    # Danach pausiert die Nachfrage, statt bei jedem Aufruf zu warten
    call(repo, "POST", "/lines", {"name": "Bier"})
    assert assistant.calls == [["Zahnpasta"]]


def test_classifier_handles_errors_and_pauses():
    now = [0.0]
    broken = ki.Classifier(FakeLambda(error=True), clock=lambda: now[0])
    assert broken.classify(["Milch"]) is None
    assert broken.client.calls == [["Milch"]]
    assert broken.classify(["Milch"]) is None
    assert broken.client.calls == [["Milch"]]
    now[0] = ki.PAUSE_SECONDS + 1
    broken.client.error = False
    broken.client.answer = {"Milch": "kuehlregal", "Brot": "garten"}
    assert broken.classify(["Milch", "Brot"]) == {"Milch": "kuehlregal"}
    assert broken.classify([]) is None


def test_classifier_sends_keys_and_labels():
    fake = FakeLambda(answer={"Milch": "kuehlregal"})
    seen = {}

    def invoke(FunctionName, Payload):
        seen.update(name=FunctionName, body=json.loads(Payload))
        return FakeLambda.invoke(fake, FunctionName, Payload)

    fake.invoke = invoke
    ki.Classifier(fake).classify(["Milch"])
    assert seen["name"] == "quarto-assistent"
    assert seen["body"]["aktion"] == "kategorie"
    assert seen["body"]["kategorien"][0] == {"key": "obst-gemuese", "label": "Obst & Gemüse"}
    assert len(seen["body"]["kategorien"]) == 12


def test_category_map_ignores_unknown_keys():
    state = {"categories": [{"name": "Milch", "category": "weg"}, {"name": "Band", "category": "haushalt"}]}
    assert logic.category_map(state) == {"band": "haushalt"}


def test_classifier_builds_a_lambda_client_with_short_timeouts(monkeypatch):
    made = {}
    monkeypatch.setattr(boto3, "client", lambda name, config: made.update(name=name, config=config) or "client")
    assert ki.Classifier().client == "client"
    assert made["name"] == "lambda"
    assert made["config"].read_timeout == 5


def test_old_entries_are_asked_again_once_and_guesses_stay_live(repo, assistant):
    assistant.answer = {"Kräuterquark": "obst-gemuese", "Brot": "brot"}
    call(repo, "POST", "/lines", {"name": "Kräuterquark"})
    call(repo, "POST", "/lines", {"name": "Brot"})
    # Wie vor KI_VERSION gespeichert: ohne v, Kräuterquark falsch geschätzt
    old = [
        {"id": categories.override_id(logic.norm("Kräuterquark")), "name": "Kräuterquark", "category": "obst-gemuese"},
        {"id": categories.override_id(logic.norm("Brot")), "name": "Brot", "category": "brot", "source": "ki"},
    ]
    old[0]["source"] = "schaetzung"
    repo.put_many([("CAT#", c) for c in old])
    assert logic.category_map({"categories": old}) == {"brot": "brot"}
    assistant.answer = {"Kräuterquark": "kuehlregal", "Brot": "brot"}
    assistant.calls.clear()
    state = call(repo, "GET", "/state")
    call(repo, "GET", "/state")
    assert len(assistant.calls) == 1
    assert sorted(assistant.calls[0]) == ["Brot", "Kräuterquark"]
    assert group(state, "Kräuterquark")["category"] == "kuehlregal"
    stored = {c["name"]: (c["category"], c["source"], c.get("v")) for c in repo.state()["categories"]}
    assert stored["Kräuterquark"] == ("kuehlregal", "ki", categories.KI_VERSION)
