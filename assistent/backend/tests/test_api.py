from decimal import Decimal

from assistent import api
from assistent.claude import Answer, Failed, NoAccess


class FakeClaude:
    def __init__(self, data=None, cost=Decimal("0.002"), error=None):
        self.data, self.cost, self.error = data, cost, error
        self.calls = []

    def ask(self, system, user, schema, max_tokens=2000):
        self.calls.append({"system": system, "user": user, "schema": schema, "max_tokens": max_tokens})
        if self.error:
            raise self.error
        return Answer(self.data, self.cost)


def deps_with(budget, **kw):
    return api.Deps(claude=FakeClaude(**kw), budget=budget)


CATS = [{"key": "kuehlregal", "label": "Kühlregal"}, {"key": "drogerie", "label": "Drogerie"}, "sonstiges"]


def test_kategorie(budget):
    data = {
        "zuordnung": [
            {"artikel": "hafermilch", "kategorie": "kuehlregal"},
            {"artikel": "Klopapier", "kategorie": "drogerie"},
            {"artikel": "Klopapier", "kategorie": "sonstiges"},
            {"artikel": "Erfunden", "kategorie": "drogerie"},
            {"artikel": "Brot", "kategorie": "baeckerei"},
            "kaputt",
        ]
    }
    deps = deps_with(budget, data=data)
    event = {
        "aktion": "kategorie",
        "artikel": ["Hafermilch", "Klopapier", "Brot", "Hafermilch", ""],
        "kategorien": CATS,
    }
    assert api.handler(event, deps=deps) == {"kategorien": {"Hafermilch": "kuehlregal", "Klopapier": "drogerie"}}
    call_ = deps.claude.calls[0]
    assert call_["schema"]["properties"]["zuordnung"]["items"]["properties"]["kategorie"]["enum"] == [
        "kuehlregal",
        "drogerie",
        "sonstiges",
    ]
    assert "- kuehlregal: Kühlregal" in call_["user"]
    assert "- Brot" in call_["user"]
    assert budget.spent() == Decimal("0.002")


def test_kategorie_leer_oder_fehler(budget):
    deps = deps_with(budget, error=Failed())
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": CATS}, deps=deps) == {
        "kategorien": {}
    }
    assert api.handler({"aktion": "kategorie", "artikel": [], "kategorien": CATS}, deps=deps) == {"kategorien": {}}
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": "x"}, deps=deps) == {
        "kategorien": {}
    }
    deps = deps_with(budget, data=None)
    assert api.handler({"aktion": "kategorie", "artikel": ["Milch"], "kategorien": CATS}, deps=deps) == {
        "kategorien": {}
    }


def test_kein_zugang_oder_deckel(budget):
    deps = deps_with(budget, error=NoAccess())
    event = {"aktion": "kategorie", "artikel": ["Milch"], "kategorien": CATS}
    assert api.handler(event, deps=deps) == {"kategorien": {}}
    budget.add(Decimal("5"))
    deps = deps_with(budget, data={"zuordnung": []})
    assert api.handler(event, deps=deps) == {"kategorien": {}}
    assert deps.claude.calls == []


def test_unbekannte_aktion(budget):
    assert api.handler({"aktion": "plan"}, deps=deps_with(budget)) == {"error": "unbekannte Aktion"}
