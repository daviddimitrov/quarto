from decimal import Decimal

from assistent import api, rezept
from assistent.claude import Answer, Failed, NoAccess


class FakeClaude:
    def __init__(self, data=None, cost=Decimal("0.002"), error=None):
        self.data, self.cost, self.error = data, cost, error
        self.calls = []

    def ask(self, system, user, schema, max_tokens=2000, timeout=None):
        self.calls.append(
            {"system": system, "user": user, "schema": schema, "max_tokens": max_tokens, "timeout": timeout}
        )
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


FAKTEN = {"monat": "November 2026", "ausgaben": {"life": 1500, "life_budget": 1600}}


def test_rueckblick(budget):
    deps = deps_with(budget, data={"saetze": ["  Wir lagen   100 € unter Budget. ", "", "x" * 400, "3", "4", "5", "6"]})
    answer = api.handler({"aktion": "rueckblick", "fakten": FAKTEN}, deps=deps)
    assert answer["saetze"][0] == "Wir lagen 100 € unter Budget."
    assert len(answer["saetze"]) == 5
    assert len(answer["saetze"][1]) == 280
    call_ = deps.claude.calls[0]
    assert '"monat": "November 2026"' in call_["user"]
    assert call_["max_tokens"] == 1000
    assert budget.spent() == Decimal("0.002")


def test_rueckblick_fehler(budget):
    assert api.handler({"aktion": "rueckblick", "fakten": {}}, deps=deps_with(budget)) == {"error": "fakten"}
    too_big = {"x": "a" * 9000}
    assert api.handler({"aktion": "rueckblick", "fakten": too_big}, deps=deps_with(budget)) == {"error": "fakten"}
    event = {"aktion": "rueckblick", "fakten": FAKTEN}
    assert api.handler(event, deps=deps_with(budget, error=NoAccess())) == {"error": "zugang"}
    assert api.handler(event, deps=deps_with(budget, error=Failed())) == {"error": "fehler"}
    assert api.handler(event, deps=deps_with(budget, data={"saetze": []})) == {"error": "fehler"}
    budget.add(Decimal("5"))
    assert api.handler(event, deps=deps_with(budget, data={"saetze": ["a"]})) == {"error": "budget"}


# Rezept-Import
UNITS = ["Stück", "g", "kg", "ml", "l", "EL", "TL", "Packung", "Dose", "Bund", "Prise"]
BASE = {"aktion": "rezept", "einheiten": UNITS, "katalog": ["Olivenöl", "Zwiebeln", "Olivenöl", ""]}


def test_nur_zutaten(budget):
    data = {
        "zutaten": [
            {"name": "olivenöl", "menge": 2, "einheit": "EL"},
            {"name": "Zwiebeln", "menge": 1.5, "einheit": "Stück"},
            {"name": "Salz", "menge": 0, "einheit": "Prise"},
            {"name": "Sahne", "menge": 200, "einheit": "Becher"},
            {"name": " ", "menge": 1, "einheit": ""},
            "kaputt",
        ]
    }
    deps = deps_with(budget, data=data, cost=Decimal("0.0004"))
    answer = api.handler({**BASE, "zutaten": ["2 EL Olivenöl", "1 ½ Zwiebel(n)", "", "Salz"]}, deps=deps)
    assert answer == {
        "rezept": {
            "zutaten": [
                {"name": "Olivenöl", "menge": 2.0, "einheit": "EL"},
                {"name": "Zwiebeln", "menge": 1.5, "einheit": "Stück"},
                {"name": "Salz", "menge": None, "einheit": ""},
                {"name": "Sahne", "menge": 200.0, "einheit": ""},
            ]
        },
        "usd": 0.0004,
    }
    call = deps.claude.calls[0]
    assert "<zutaten>\n2 EL Olivenöl\n1 ½ Zwiebel(n)\nSalz\n</zutaten>" in call["user"]
    assert "<katalog>\nOlivenöl\nZwiebeln\n</katalog>" in call["user"]
    assert list(call["schema"]["properties"]) == ["zutaten"]
    assert call["schema"]["properties"]["zutaten"]["items"]["properties"]["einheit"]["enum"] == ["", *UNITS]
    assert call["timeout"] == 24.0
    assert budget.spent() == Decimal("0.0004")


def test_foto(budget):
    data = {
        "ist_rezept": True,
        "name": "  Linsen-Dal ",
        "zutaten": [{"name": "Rote Linsen", "menge": 250, "einheit": "g"}],
        "schritte": ["Linsen waschen.", "", "Kochen."],
        "portionen": 4,
    }
    deps = deps_with(budget, data=data)
    bild = {"media_type": "image/jpeg", "data": "aGFsbG8="}
    falsch = [{"media_type": "image/gif", "data": "x"}, {"media_type": "image/png", "data": ""}, "x"]
    answer = api.handler({**BASE, "bilder": [bild, *falsch]}, deps=deps)
    assert answer["rezept"] == {
        "zutaten": [{"name": "Rote Linsen", "menge": 250.0, "einheit": "g"}],
        "name": "Linsen-Dal",
        "schritte": ["Linsen waschen.", "Kochen."],
        "portionen": 4,
    }
    content = deps.claude.calls[0]["user"]
    assert content[0] == {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "aGFsbG8="}}
    assert len(content) == 2
    assert "Kochbuchseite" in content[1]["text"]
    assert deps.claude.calls[0]["max_tokens"] == 4000


def test_seitentext(budget):
    deps = deps_with(budget, data={"ist_rezept": False, "name": "", "zutaten": [], "schritte": []})
    assert api.handler({**BASE, "text": "Impressum " * 3}, deps=deps) == {"fehler": "kein-rezept", "usd": 0.002}
    assert "<seite>\nImpressum Impressum Impressum\n</seite>" in deps.claude.calls[0]["user"]
    # Ganz leere Antwort zählt auch als kein Rezept
    deps = deps_with(budget, data={"ist_rezept": True, "name": "", "zutaten": [], "schritte": []})
    assert api.handler({**BASE, "text": "x"}, deps=deps)["fehler"] == "kein-rezept"


def test_fehler(budget):
    assert api.handler({**BASE}, deps=deps_with(budget)) == {"fehler": "kein-rezept"}
    assert api.handler({"aktion": "rezept", "text": "x"}, deps=deps_with(budget)) == {"fehler": "kein-rezept"}
    assert api.handler({**BASE, "text": "x"}, deps=deps_with(budget, error=NoAccess())) == {"fehler": "kein-zugang"}
    assert api.handler({**BASE, "text": "x"}, deps=deps_with(budget, error=Failed())) == {"fehler": "fehler"}
    budget.add(Decimal("1.00"))
    deps = deps_with(budget, data={})
    assert api.handler({**BASE, "text": "x"}, deps=deps) == {"fehler": "budget"}
    assert deps.claude.calls == []


def test_mengen():
    assert rezept._menge("abc") is None
    assert rezept._menge(float("nan")) is None
    assert rezept._menge(-1) is None
    assert rezept._menge(0.3333) == 0.333
    assert rezept.ergebnis(None, UNITS, [], False) is None


MAIL = {
    "aktion": "bestellung",
    "von": "Shop <a@example.com>",
    "betreff": "Rechnung",
    "datum": "2027-03-01",
    "text": "Hi",
}
BESTELLUNG = {
    "art": "rechnung",
    "shop": " Zalando ",
    "nummer": "100-1",
    "betrag": 89.95,
    "zu_bezahlen": True,
    "bezahlen_bis": "2027-03-15",
    "rueckgabe_bis": "bald",
    "rueckgabe_tage": 0,
    "rueckgabe_moeglich": True,
}


def test_bestellung(budget):
    deps = deps_with(budget, data=BESTELLUNG)
    assert api.handler(MAIL, deps=deps) == {
        "bestellung": {**BESTELLUNG, "shop": "Zalando", "rueckgabe_bis": None, "rueckgabe_tage": None}
    }
    assert "Datum: 2027-03-01\n\nHi" in deps.claude.calls[0]["user"]


def test_bestellung_keine(budget):
    for data in (None, {**BESTELLUNG, "art": "sonstiges"}, {**BESTELLUNG, "shop": " "}):
        assert api.handler(MAIL, deps=deps_with(budget, data=data)) == {"bestellung": None}
    assert api.handler({**MAIL, "text": ""}, deps=deps_with(budget)) == {"bestellung": None}


def test_bestellung_fehler(budget):
    assert api.handler(MAIL, deps=deps_with(budget, error=NoAccess("x"))) == {"fehler": "kein-zugang"}
    assert api.handler(MAIL, deps=deps_with(budget, error=Failed("x"))) == {"fehler": "fehler"}
    budget.add(Decimal("5"))
    assert api.handler(MAIL, deps=deps_with(budget)) == {"fehler": "budget"}
