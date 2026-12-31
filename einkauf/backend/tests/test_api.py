import base64
import json

import pytest

from einkauf import api, logic
from einkauf.repo import DINNER_GROUPS


def call(repo, method, path, body=None, status=200):
    event = {
        "rawPath": "/api/einkauf" + path,
        "requestContext": {"http": {"method": method}},
        "body": json.dumps(body) if body is not None else None,
    }
    res = api.handler(event, repo=repo)
    assert res["statusCode"] == status, res["body"]
    assert res["headers"]["cache-control"] == "no-store"
    return json.loads(res["body"])


def group(state, name):
    return next(g for g in state["list"] if g["name"].casefold() == name.casefold())


LASAGNE = {
    "name": "Lasagne",
    "ingredients": [
        {"name": "Quark", "qty": 200, "unit": "g"},
        {"name": "Eier", "qty": 3, "unit": "Stück"},
        {"name": "Salz", "pantry": True},  # alte Markierung „hab ich meist da“ zählt nicht mehr
    ],
}
PFANNKUCHEN = {
    "name": "Pfannkuchen",
    "ingredients": [{"name": "quark ", "qty": "250", "unit": "g"}, {"name": "Milch", "qty": 0.5, "unit": "l"}],
}


def test_empty_state(repo):
    state = call(repo, "GET", "/state")
    assert state["list"] == []
    assert "Stück" in state["units"]


def test_manual_line_check_and_finish(repo):
    state = call(repo, "POST", "/lines", {"name": "  Brot ", "unit": ""})
    brot = group(state, "Brot")
    assert brot["qty"] is None
    assert brot["editable"] is True
    state = call(repo, "PATCH", "/lines", {"ids": brot["ids"], "done": True})
    assert group(state, "Brot")["done"] is True
    state = call(repo, "POST", "/finish")
    assert state["list"] == []


def test_edit_and_delete_line(repo):
    state = call(repo, "POST", "/lines", {"name": "Äpfel", "qty": 4, "unit": "Stück"})
    line_id = group(state, "Äpfel")["ids"][0]
    state = call(repo, "PATCH", f"/lines/{line_id}", {"qty": "6", "unit": "Stück"})
    assert group(state, "Äpfel")["qty"] == 6
    state = call(repo, "DELETE", f"/lines/{line_id}")
    assert state["list"] == []
    call(repo, "PATCH", f"/lines/{line_id}", {"qty": 1}, status=404)


def test_meals_add_up_and_deactivate_keeps_bought(repo):
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    pfannkuchen = call(repo, "POST", "/recipes", PFANNKUCHEN)["created"]
    call(repo, "POST", "/meals", {"recipe": lasagne})
    state = call(repo, "POST", "/meals", {"recipe": pfannkuchen})

    quark = group(state, "Quark")
    assert quark["qty"] == 450
    assert quark["origins"] == ["Lasagne", "Pfannkuchen"]
    assert quark["editable"] is False
    assert [g["name"] for g in state["list"]] == ["Eier", "Milch", "Quark", "Salz"]
    assert group(state, "Milch")["qty"] == 0.5

    # Eier gekauft, dann Lasagne deaktiviert: Eier bleiben, Quark nur noch vom Pfannkuchen
    call(repo, "PATCH", "/lines", {"ids": group(state, "Eier")["ids"], "done": True})
    meal = next(m for m in state["meals"] if m["recipe"] == lasagne)
    assert meal["name"] == "Lasagne"
    state = call(repo, "DELETE", f"/meals/{meal['id']}")
    assert group(state, "Quark")["qty"] == 250
    assert group(state, "Eier")["done"] is True
    assert len(state["meals"]) == 1


def test_same_meal_twice(repo):
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    call(repo, "POST", "/meals", {"recipe": lasagne})
    state = call(repo, "POST", "/meals", {"recipe": lasagne})
    assert group(state, "Eier")["qty"] == 6
    assert len(state["meals"]) == 2


def test_edit_and_delete_recipe(repo):
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    call(repo, "POST", "/meals", {"recipe": lasagne})
    state = call(repo, "PUT", f"/recipes/{lasagne}", {**LASAGNE, "name": "Gemüselasagne"})
    assert state["recipes"][0]["name"] == "Gemüselasagne"
    assert group(state, "Eier")["origins"] == ["Gemüselasagne"]
    state = call(repo, "DELETE", f"/recipes/{lasagne}")
    assert state == {**state, "recipes": [], "meals": [], "list": []}
    call(repo, "PUT", f"/recipes/{lasagne}", LASAGNE, status=404)
    call(repo, "POST", "/meals", {"recipe": lasagne}, status=404)
    call(repo, "POST", "/meals", {"recipe": 5}, status=404)


def test_recipe_url(repo):
    url = "https://www.chefkoch.de/rezepte/123/lasagne.html"
    lasagne = call(repo, "POST", "/recipes", {**LASAGNE, "url": f"  {url} "})["created"]
    state = call(repo, "GET", "/state")
    assert state["recipes"][0]["url"] == url
    # Leer lassen entfernt den Link wieder
    state = call(repo, "PUT", f"/recipes/{lasagne}", {**LASAGNE, "url": ""})
    assert "url" not in state["recipes"][0]
    for bad in ["javascript:alert(1)", "chefkoch.de/x", "https://", "https://a b", 5, "https://x/" + "a" * 2000]:
        call(repo, "PUT", f"/recipes/{lasagne}", {**LASAGNE, "url": bad}, status=400)


def test_staples_toggle(repo):
    state = call(repo, "POST", "/staples", {"list": "haushalt", "name": "Klopapier", "qty": 1, "unit": "Packung"})
    staple = state["staples"][0]
    assert staple["open"] is False
    state = call(repo, "POST", f"/staples/{staple['id']}/toggle")
    assert state["staples"][0]["open"] is True
    assert group(state, "Klopapier")["origins"] == ["Haushalt"]
    # Nochmal tippen nimmt ihn wieder herunter
    state = call(repo, "POST", f"/staples/{staple['id']}/toggle")
    assert state["list"] == []
    # Gekauft: Häkchen in der Haushaltsliste ist wieder leer
    state = call(repo, "POST", f"/staples/{staple['id']}/toggle")
    call(repo, "PATCH", "/lines", {"ids": group(state, "Klopapier")["ids"], "done": True})
    state = call(repo, "GET", "/state")
    assert state["staples"][0]["open"] is False


def test_staple_edit_and_delete(repo):
    state = call(repo, "POST", "/staples", {"list": "lebensmittel", "name": "Milch", "qty": 2, "unit": "l"})
    staple_id = state["staples"][0]["id"]
    state = call(repo, "PUT", f"/staples/{staple_id}", {"list": "lebensmittel", "name": "Hafermilch", "unit": "l"})
    assert state["staples"][0]["name"] == "Hafermilch"
    assert "qty" not in state["staples"][0]
    call(repo, "POST", f"/staples/{staple_id}/toggle")
    state = call(repo, "DELETE", f"/staples/{staple_id}")
    assert state["staples"] == []
    assert state["list"] == []
    call(repo, "PUT", f"/staples/{staple_id}", {"list": "haushalt", "name": "x"}, status=404)
    call(repo, "POST", f"/staples/{staple_id}/toggle", status=404)


def test_suggestions_are_shared(repo):
    call(repo, "POST", "/recipes", LASAGNE)
    call(repo, "POST", "/staples", {"list": "haushalt", "name": "Spülmittel"})
    state = call(repo, "POST", "/lines", {"name": "eier"})
    names = [s["name"] for s in state["suggestions"]]
    assert names == ["Eier", "Quark", "Salz", "Spülmittel"]


@pytest.mark.parametrize(
    "body",
    [
        {"name": ""},
        {"name": "x" * 81},
        {"name": 5},
        {"name": "Ei", "qty": 0},
        {"name": "Ei", "qty": "abc"},
        {"name": "Ei", "qty": True},
        {"name": "Ei", "qty": 1.0001},
        {"name": "Ei", "qty": "Infinity"},
        {"name": "Ei", "unit": "Zentner"},
    ],
)
def test_invalid_lines(repo, body):
    call(repo, "POST", "/lines", body, status=400)


def test_invalid_requests(repo):
    call(repo, "POST", "/staples", {"list": "garten", "name": "x"}, status=400)
    call(repo, "POST", "/recipes", {"name": "x", "ingredients": "Eier"}, status=400)
    call(repo, "POST", "/recipes", {"name": "x", "ingredients": [5]}, status=400)
    call(repo, "PATCH", "/lines", {"ids": [], "done": True}, status=400)
    call(repo, "DELETE", "/lines/../x", status=404)
    call(repo, "DELETE", "/lines/nicht-hex", status=404)
    call(repo, "GET", "/unbekannt", status=404)
    call(repo, "GET", "/api/state", status=404)


def test_bad_bodies(repo):
    event = {"rawPath": "/api/einkauf/lines", "requestContext": {"http": {"method": "POST"}}, "body": "{"}
    assert api.handler(event, repo=repo)["statusCode"] == 400
    event["body"] = "[1]"
    assert api.handler(event, repo=repo)["statusCode"] == 400
    event["body"] = base64.b64encode(json.dumps({"name": "Brot"}).encode()).decode()
    event["isBase64Encoded"] = True
    assert api.handler(event, repo=repo)["statusCode"] == 200


def test_comma_decimal_and_paging(repo):
    state = call(repo, "POST", "/lines", {"name": "Mehl", "qty": "1,5", "unit": "kg"})
    assert group(state, "Mehl")["qty"] == 1.5
    for i in range(30):
        repo.put("LINE#", {"id": f"{i:032x}", "name": f"x{i}", "done": False, "source": {"kind": "manual"}})
    assert len(call(repo, "GET", "/state")["list"]) == 31


def test_default_repo_uses_table_env(repo, monkeypatch):
    monkeypatch.setenv("TABLE_NAME", "t")
    monkeypatch.setattr(api, "_repo", None)
    event = {"rawPath": "/api/einkauf/state", "requestContext": {"http": {"method": "GET"}}}
    assert api.handler(event)["statusCode"] == 200


def test_grams_and_kilos_add_up(repo):
    for item in [
        {"name": "Mehl", "qty": 500, "unit": "g"},
        {"name": "Mehl", "qty": 1, "unit": "kg"},
        {"name": "Milch", "qty": 250, "unit": "ml"},
        {"name": "Milch", "qty": 0.5, "unit": "l"},
        {"name": "Quark", "qty": 200, "unit": "g"},
        {"name": "Quark", "qty": 250, "unit": "g"},
        {"name": "Sahne", "qty": 200, "unit": "ml"},
        {"name": "Sahne", "unit": "l"},
        {"name": "Eier", "qty": 2, "unit": "Stück"},
    ]:
        state = call(repo, "POST", "/lines", item)
    assert (group(state, "Mehl")["qty"], group(state, "Mehl")["unit"]) == (1.5, "kg")
    assert (group(state, "Milch")["qty"], group(state, "Milch")["unit"]) == (0.75, "l")
    assert (group(state, "Quark")["qty"], group(state, "Quark")["unit"]) == (450, "g")
    assert (group(state, "Sahne")["qty"], group(state, "Sahne")["unit"]) == (0.2, "l")
    assert (group(state, "Eier")["qty"], group(state, "Eier")["unit"]) == (2, "Stück")
    assert len(group(state, "Mehl")["ids"]) == 2


def test_offline_retries_change_nothing(repo):
    line_id = "a" * 32
    call(repo, "POST", "/lines", {"id": line_id, "name": "Brot"})
    call(repo, "PATCH", "/lines", {"ids": [line_id], "done": True})
    # Antwort ging verloren, die App schickt dasselbe nochmal: kein zweites Brot, Häkchen bleibt
    state = call(repo, "POST", "/lines", {"id": line_id, "name": "Brot"})
    assert group(state, "Brot")["ids"] == [line_id]
    assert group(state, "Brot")["done"] is True
    call(repo, "POST", "/lines", {"id": "x", "name": "Brot"}, status=400)

    staple_id = call(repo, "POST", "/staples", {"list": "haushalt", "name": "Klopapier"})["staples"][0]["id"]
    for _ in range(2):
        state = call(repo, "POST", f"/staples/{staple_id}/toggle", {"open": True, "line": "c" * 32})
        assert state["staples"][0]["open"] is True
    assert group(state, "Klopapier")["ids"] == ["c" * 32]
    for _ in range(2):
        state = call(repo, "POST", f"/staples/{staple_id}/toggle", {"open": False})
        assert state["staples"][0]["open"] is False


def test_finish_only_given_lines(repo):
    call(repo, "POST", "/lines", {"id": "a" * 32, "name": "Brot"})
    call(repo, "POST", "/lines", {"id": "b" * 32, "name": "Milch"})
    call(repo, "PATCH", "/lines", {"ids": ["a" * 32, "b" * 32], "done": True})
    # Offline nur Brot im Wagen gesehen, Milch hat jemand anderes inzwischen abgehakt
    state = call(repo, "POST", "/finish", {"ids": ["a" * 32]})
    assert [g["name"] for g in state["list"]] == ["Milch"]


def test_adjust_group_from_recipes(repo):
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    pfannkuchen = call(repo, "POST", "/recipes", PFANNKUCHEN)["created"]
    call(repo, "POST", "/meals", {"recipe": lasagne})
    state = call(repo, "POST", "/meals", {"recipe": pfannkuchen})
    quark = group(state, "Quark")
    assert quark["qty"] == 450

    # 250 g sind noch da: 200 g kaufen. Lasagne (älter) behält ihre 200 g, Pfannkuchen fällt weg
    state = call(repo, "POST", "/lines/adjust", {"ids": quark["ids"], "qty": 200, "unit": "g"})
    quark = group(state, "Quark")
    assert (quark["qty"], quark["unit"], quark["origins"]) == (200, "g", ["Lasagne"])
    # Wiederholt (offline) ändert nichts
    state = call(repo, "POST", "/lines/adjust", {"ids": [*quark["ids"], "f" * 32], "qty": 200, "unit": "g"})
    assert group(state, "Quark")["qty"] == 200

    eier = group(state, "Eier")
    state = call(repo, "POST", "/lines/adjust", {"ids": eier["ids"], "qty": 1, "unit": "Stück"})
    assert group(state, "Eier")["qty"] == 1

    # Auf 0: weg, und Lasagne deaktivieren stört sich nicht daran
    state = call(repo, "POST", "/lines/adjust", {"ids": group(state, "Eier")["ids"], "qty": 0, "unit": "Stück"})
    assert all(g["name"] != "Eier" for g in state["list"])
    meal = next(m for m in state["meals"] if m["recipe"] == lasagne)
    state = call(repo, "DELETE", f"/meals/{meal['id']}")
    assert all(g["name"] != "Quark" for g in state["list"])


def test_adjust_mixed_units_and_more(repo):
    call(repo, "POST", "/lines", {"name": "Mehl", "qty": 500, "unit": "g"})
    state = call(repo, "POST", "/lines", {"name": "Mehl", "qty": 1, "unit": "kg"})
    mehl = group(state, "Mehl")
    assert (mehl["qty"], mehl["unit"]) == (1.5, "kg")
    state = call(repo, "POST", "/lines/adjust", {"ids": mehl["ids"], "qty": 0.7, "unit": "kg"})
    mehl = group(state, "Mehl")
    assert (mehl["qty"], mehl["unit"]) == (0.7, "kg")
    state = call(repo, "POST", "/lines/adjust", {"ids": mehl["ids"], "qty": 2, "unit": "kg"})
    assert group(state, "Mehl")["qty"] == 2
    call(repo, "POST", "/lines/adjust", {"ids": mehl["ids"], "qty": 2, "unit": "Stück"}, status=400)

    # Einzelne Zeile darf die Einheit wechseln, ohne Menge ganz löschen
    brot = group(call(repo, "POST", "/lines", {"name": "Brot"}), "Brot")
    state = call(repo, "POST", "/lines/adjust", {"ids": brot["ids"], "qty": 2, "unit": "Stück"})
    assert group(state, "Brot")["qty"] == 2
    state = call(repo, "POST", "/lines/adjust", {"ids": brot["ids"], "qty": None, "unit": ""})
    assert all(g["name"] != "Brot" for g in state["list"])
    call(repo, "POST", "/lines/adjust", {"ids": [], "qty": 1}, status=400)


def test_adjust_lines_without_qty(repo):
    call(repo, "POST", "/lines", {"name": "Brot"})
    state = call(repo, "POST", "/lines", {"name": "brot"})
    brot = group(state, "Brot")
    assert len(brot["ids"]) == 2
    state = call(repo, "POST", "/lines/adjust", {"ids": brot["ids"], "qty": 2, "unit": ""})
    assert group(state, "Brot")["qty"] == 2
    # Alles schon weg (z. B. jemand anderes hat gelöscht): nichts passiert
    state = call(repo, "POST", "/lines/adjust", {"ids": ["e" * 32], "qty": 1, "unit": ""})
    assert len(state["list"]) == 1


def test_dinner_groups(repo):
    state = call(repo, "GET", "/state")
    names = [g["name"] for g in state["dinnerGroups"]]
    assert len(names) == 14 and names[-1] == "Sonstiges"
    assert names[:-1] == sorted(names[:-1])
    call(repo, "PUT", "/dinner-groups", {"groups": []}, status=404)

    lasagne = call(repo, "POST", "/recipes", {**LASAGNE, "group": "suppe"})["created"]
    assert call(repo, "GET", "/state")["recipes"][0]["group"] == "suppe"
    call(repo, "PUT", f"/recipes/{lasagne}", {**LASAGNE, "group": "../x"}, status=400)
    state = call(repo, "PUT", f"/recipes/{lasagne}", LASAGNE)
    assert "group" not in state["recipes"][0]


def test_old_own_groups_move_to_fixed_list(repo):
    names = [
        "Beikost",
        "Pfannkuchen",
        "Pizza & Flammkuchen",
        "Süßes",
        "Frühstück",
        "Kartoffelgerichte",
        "Buddha Bowls",
        "Feste",
    ]
    groups = [{"id": f"alt{i}", "name": n} for i, n in enumerate(names)]
    repo.put(DINNER_GROUPS, {"id": "all", "groups": [{"id": "suppe", "name": "Suppen"}, *groups]})
    for i, g in enumerate(["suppe", *(g["id"] for g in groups)]):
        call(repo, "POST", "/recipes", {**LASAGNE, "name": f"Essen {i}", "group": g})
    found = [r["group"] for r in call(repo, "GET", "/state")["recipes"]]
    assert found == ["suppe", "beikost", "kuchen", "pizza", "kuchen", "fruehstueck", "kartoffel", "bowl", "sonstiges"]


def test_recipe_no_swipe(repo):
    keks = call(repo, "POST", "/recipes", {**LASAGNE, "noSwipe": True})["created"]
    assert call(repo, "GET", "/state")["recipes"][0]["noSwipe"] is True
    # Haken raus entfernt das Feld wieder
    state = call(repo, "PUT", f"/recipes/{keks}", LASAGNE)
    assert "noSwipe" not in state["recipes"][0]
    call(repo, "PUT", f"/recipes/{keks}", {**LASAGNE, "noSwipe": "ja"}, status=400)


def test_recipe_cooked_survives_edit(repo):
    rid = call(repo, "POST", "/recipes", LASAGNE)["created"]
    assert "cooked" not in call(repo, "GET", "/state")["recipes"][0]
    state = call(repo, "POST", f"/recipes/{rid}/cooked")
    assert len(state["recipes"][0]["cooked"]) == 10
    state = call(repo, "PUT", f"/recipes/{rid}", {**LASAGNE, "name": "Neu"})
    assert state["recipes"][0]["cooked"]
    call(repo, "POST", "/recipes/zzz/cooked", status=404)


def test_meal_bought_after_finish(repo):
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    reste = call(repo, "POST", "/recipes", {"name": "Reste", "ingredients": []})["created"]
    call(repo, "POST", "/meals", {"recipe": reste})
    state = call(repo, "POST", "/meals", {"recipe": lasagne})
    bought = {m["name"]: m["bought"] for m in state["meals"]}
    assert bought == {"Reste": True, "Lasagne": False}  # ohne einkaufbare Zutaten direkt „Diese Woche“

    # Teilweise gekauft und abgeschlossen: bleibt geplant
    call(repo, "PATCH", "/lines", {"ids": group(state, "Eier")["ids"], "done": True})
    state = call(repo, "POST", "/finish", {})
    assert next(m for m in state["meals"] if m["name"] == "Lasagne")["bought"] is False

    # Abhaken allein reicht nicht, erst „Einkauf abschließen“
    ids = [i for g in state["list"] for i in g["ids"]]
    state = call(repo, "PATCH", "/lines", {"ids": ids, "done": True})
    assert next(m for m in state["meals"] if m["name"] == "Lasagne")["bought"] is False
    state = call(repo, "POST", "/finish", {})
    assert all(m["bought"] for m in state["meals"])


def test_news_fuer_den_anderen(repo, monkeypatch):
    class Table:
        def __init__(self):
            self.items = {}

        def put_item(self, Item):
            self.items[Item["SK"]] = Item

        def delete_item(self, Key):
            self.items.pop(Key["SK"], None)

    queue = Table()
    monkeypatch.setattr(api.news, "table", lambda: queue)
    monkeypatch.setattr(api.rechte, "claims", lambda event: {"cognito:username": "Judith"})
    lasagne = call(repo, "POST", "/recipes", LASAGNE)["created"]
    meal = call(repo, "POST", "/meals", {"recipe": lasagne})["meals"][0]["id"]
    assert queue.items[f"meal#{meal}"]["by"] == "judith"
    call(repo, "POST", f"/recipes/{lasagne}/cooked")
    call(repo, "DELETE", f"/meals/{meal}")
    assert list(queue.items) == [f"cooked#{lasagne}"]


def test_parts_per_source_and_extra(repo):
    call(repo, "POST", "/recipes", LASAGNE)
    rid = call(repo, "GET", "/state")["recipes"][0]["id"]
    call(repo, "POST", "/meals", {"recipe": rid})
    call(repo, "POST", "/meals", {"recipe": rid})
    eier = group(call(repo, "GET", "/state"), "Eier")
    assert eier["parts"] == [{"kind": "meal", "label": "Lasagne", "qty": 6, "times": 2}]

    body = {"ids": eier["ids"], "qty": 8, "unit": "Stück"}
    call(repo, "POST", "/lines/adjust", body)
    eier = group(call(repo, "POST", "/lines/adjust", body), "Eier")  # wiederholt, z. B. nach Funkloch
    assert eier["qty"] == 8
    assert [(p["label"], p["qty"]) for p in eier["parts"]] == [("Lasagne", 6), ("Von Hand", 2)]

    eier = group(call(repo, "POST", "/lines/adjust", {"ids": eier["ids"], "qty": 9, "unit": "Stück"}), "Eier")
    assert [(p["label"], p["qty"]) for p in eier["parts"]] == [("Lasagne", 6), ("Von Hand", 3)]
    eier = group(call(repo, "POST", "/lines/adjust", {"ids": eier["ids"], "qty": 4, "unit": "Stück"}), "Eier")
    assert [(p["label"], p["qty"]) for p in eier["parts"]] == [("Lasagne", 4)]

    state = call(repo, "POST", "/lines", {"name": "Mehl", "qty": 200, "unit": "g"})
    assert group(state, "Mehl")["parts"] == [{"kind": "manual", "label": "Selbst hinzugefügt", "qty": 200, "times": 1}]


def test_stores_per_article_apply_everywhere(repo):
    state = call(repo, "GET", "/state")
    assert [s["name"] for s in state["stores"]] == ["dm", "Rossmann"]
    call(repo, "POST", "/staples", {"list": "haushalt", "name": "Zahnpasta"})
    call(repo, "POST", "/stores", {"id": "f" * 32, "name": "Feinkost"})
    items = [
        {"name": "zahnpasta ", "stores": ["dm"]},
        {"name": "Quark", "stores": ["dm"]},
        {"name": "Quark", "stores": ["f" * 32, "dm", "", "dm"]},
    ]
    call(repo, "PUT", "/item-stores", {"items": items})
    call(repo, "POST", "/lines", {"name": "Brot"})
    call(repo, "POST", "/lines", {"name": "Zahnpasta"})
    recipe = call(repo, "POST", "/recipes", LASAGNE)["created"]
    state = call(repo, "POST", "/meals", {"recipe": recipe})
    assert [group(state, n)["stores"] for n in ("Brot", "Zahnpasta", "Quark")] == [
        [],
        ["dm"],
        ["dm", "f" * 32],
    ]
    assert next(s for s in state["suggestions"] if s["name"] == "Zahnpasta")["stores"] == ["dm"]

    # Umbenennen behält die Zuordnung, leer heißt ohne Laden, Löschen ebenso
    state = call(repo, "POST", "/stores", {"id": "dm", "name": "dm Mitte"})
    assert [s["name"] for s in state["stores"]] == ["dm Mitte", "Rossmann", "Feinkost"]
    assert group(state, "Zahnpasta")["stores"] == ["dm"]
    state = call(repo, "PUT", "/item-stores", {"items": [{"name": "Zahnpasta", "stores": []}]})
    assert group(state, "Zahnpasta")["stores"] == []
    state = call(repo, "DELETE", "/stores/" + "f" * 32)
    assert group(state, "Quark")["stores"] == ["dm"]
    state = call(repo, "DELETE", "/stores/dm")
    assert group(state, "Quark")["stores"] == []
    assert repo.state()["item_stores"] == []


def test_article_saved_with_a_single_store_still_works(repo):
    repo.put("ISTORE#", {"id": "alt", "name": "Windeln", "store": "dm"})
    assert group(call(repo, "POST", "/lines", {"name": "Windeln"}), "Windeln")["stores"] == ["dm"]
    call(repo, "DELETE", "/stores/dm")
    assert repo.state()["item_stores"] == []


def test_store_of_an_article_not_listed_anywhere_is_known(repo):
    state = call(repo, "PUT", "/item-stores", {"items": [{"name": "Windeln", "stores": ["dm"]}]})
    assert [(s["name"], s["stores"]) for s in state["suggestions"]] == [("Windeln", ["dm"])]


def test_deleted_default_stores_stay_deleted(repo):
    call(repo, "DELETE", "/stores/dm")
    assert call(repo, "DELETE", "/stores/rossmann")["stores"] == []


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/stores", {"name": " DM "}),
        ("POST", "/stores", {"name": ""}),
        ("POST", "/stores", {"id": "../x", "name": "Hofladen"}),
        ("PUT", "/item-stores", {"items": []}),
        ("PUT", "/item-stores", {"items": ["Brot"]}),
        ("PUT", "/item-stores", {"items": [{"name": "Brot", "stores": [1]}]}),
        ("PUT", "/item-stores", {"items": [{"name": "Brot", "store": "dm"}]}),
    ],
)
def test_invalid_stores(repo, method, path, body):
    call(repo, method, path, body, status=400)


@pytest.mark.parametrize(
    ("qty", "unit", "portions", "expected"),
    [
        (200, "g", 6, 300),
        (250, "g", 3, 188),
        (7, "g", 2, 3.5),
        (1, "Stück", 6, 1.5),
        (1, "TL", 3, 0.75),
        (1, "Prise", 1, 0.25),
        ("0.5", "l", 6, 0.75),
        (None, "", 8, None),
        (3, "Stück", 4, 3),
    ],
)
def test_scale_qty(qty, unit, portions, expected):
    result = logic.scale_qty(qty, unit, portions, 4)
    assert result is None if expected is None else float(result) == expected


def test_portions_scale_shopping_list(repo):
    recipe = call(repo, "POST", "/recipes", LASAGNE)["created"]
    # Ohne Angabe im Rezept lässt sich nichts umrechnen, der Swipe plant trotzdem ein
    call(repo, "POST", "/meals", {"recipe": recipe, "portions": 6}, status=400)
    meal = call(repo, "POST", "/meals", {"recipe": recipe})["meals"][0]
    assert "portions" not in meal
    call(repo, "DELETE", f"/meals/{meal['id']}")

    call(repo, "PUT", f"/recipes/{recipe}", {**LASAGNE, "portions": 4})
    # Ein älterer App-Stand speichert ohne Portionen, sie bleiben erhalten
    state = call(repo, "PUT", f"/recipes/{recipe}", LASAGNE)
    assert state["recipes"][0]["portions"] == 4
    state = call(repo, "POST", "/meals", {"recipe": recipe, "portions": 6})
    assert group(state, "Quark")["qty"] == 300
    assert group(state, "Eier")["qty"] == 4.5
    # Plus legt ein ganzes Rezept drauf
    state = call(repo, "POST", "/meals", {"recipe": recipe})
    assert group(state, "Quark")["qty"] == 500
    assert [m["portions"] for m in state["meals"]] == [6, 4]
    for bad in (0, 100, 2.5, "4", True):
        call(repo, "POST", "/meals", {"recipe": recipe, "portions": bad}, status=400)
        call(repo, "PUT", f"/recipes/{recipe}", {**LASAGNE, "portions": bad}, status=400)
