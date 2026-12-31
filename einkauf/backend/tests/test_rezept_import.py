import io
import json
import socket
import urllib.error

import pytest

from einkauf import api, ki, rezept_import
from test_api import call

CHEFKOCH = """<html><head><title>Linsen-Dal | Chefkoch</title>
<script type="application/ld+json">{"@context": "https://schema.org", "@type": "BreadcrumbList"}</script>
<script type="application/ld+json">kaputt</script>
<script type="application/ld+json">
{"@context": "https://schema.org", "@graph": [{"@type": "WebPage"},
 {"@type": ["Recipe"], "name": "Linsen-Dal &amp; Reis",
 "recipeIngredient": ["250 g rote Linsen", "1 Zwiebel(n), gewürfelt", " ", "½ TL Kurkuma"],
 "recipeYield": ["4", "4 Portionen"],
 "recipeInstructions": [{"@type": "HowToSection",
   "itemListElement": [{"@type": "HowToStep", "text": "Linsen waschen."}]},
   "Zwiebel <b>anbraten</b>.\\nAlles köcheln."]}]}
</script></head><body>Werbung</body></html>"""

OHNE_DATEN = """<html><head><title>Omas Gulasch</title><script>var x = 1;</script></head>
<body><nav>Menü</nav><h1>Omas Gulasch</h1><p>500 g Rindfleisch</p><!-- k --><footer>Impressum</footer></body></html>"""


class FakeAssistent:
    def __init__(self, answer):
        self.answer = answer
        self.calls = []

    def invoke(self, FunctionName, Payload):
        self.calls.append(json.loads(Payload))
        if isinstance(self.answer, Exception):
            raise self.answer
        return {"Payload": io.BytesIO(json.dumps(self.answer).encode())}


@pytest.fixture
def importer(monkeypatch):
    def use(answer, page=CHEFKOCH):
        fake = FakeAssistent(answer)
        monkeypatch.setattr(api, "_importer", ki.Importer(fake))
        monkeypatch.setattr(rezept_import, "fetch", lambda url: page)
        return fake

    return use


KI_ZUTATEN = {
    "rezept": {
        "zutaten": [
            {"name": "Rote Linsen", "menge": 250, "einheit": "g"},
            {"name": "Zwiebeln", "menge": 1, "einheit": "Stück"},
            {"name": "Kurkuma", "menge": 0.5, "einheit": "TL"},
            {"name": "Salz", "menge": None, "einheit": "Prise"},
            {"name": " ", "menge": 1, "einheit": ""},
        ]
    },
    "usd": 0.0004,
}


def test_link_mit_rezeptdaten(repo, importer):
    call(repo, "POST", "/recipes", {"name": "Curry", "ingredients": [{"name": "kurkuma"}]})
    fake = importer(KI_ZUTATEN)
    res = call(repo, "POST", "/recipes/import", {"url": " chefkoch.de/rezepte/1/dal.html "})
    assert res == {
        "recipe": {
            "name": "Linsen-Dal & Reis",
            "url": "https://chefkoch.de/rezepte/1/dal.html",
            "ingredients": [
                {"name": "Rote Linsen", "qty": 250, "unit": "g"},
                {"name": "Zwiebeln", "qty": 1, "unit": "Stück"},
                {"name": "Kurkuma", "qty": 0.5, "unit": "TL"},
                {"name": "Salz", "qty": None, "unit": ""},
            ],
            "steps": ["Linsen waschen.", "Zwiebel anbraten.", "Alles köcheln."],
            "portions": 4,
        },
        "ki": True,
        "usd": 0.0004,
    }
    sent = fake.calls[0]
    assert sent["aktion"] == "rezept"
    assert sent["zutaten"] == ["250 g rote Linsen", "1 Zwiebel(n), gewürfelt", "½ TL Kurkuma"]
    assert sent["katalog"] == ["kurkuma"]
    assert "Stück" in sent["einheiten"]
    # Nichts gespeichert
    assert len(call(repo, "GET", "/state")["recipes"]) == 1


def test_link_ohne_ki_zerlegt_selbst(repo, importer):
    importer({"fehler": "budget"})
    res = call(repo, "POST", "/recipes/import", {"url": "https://chefkoch.de/x"})
    assert res["ki"] is False
    assert res["usd"] is None
    assert res["recipe"]["ingredients"] == [
        {"name": "rote Linsen", "qty": 250, "unit": "g"},
        {"name": "Zwiebel", "qty": None, "unit": ""},
        {"name": "Kurkuma", "qty": 0.5, "unit": "TL"},
    ]
    importer(RuntimeError("weg"))
    assert call(repo, "POST", "/recipes/import", {"url": "https://chefkoch.de/x"})["ki"] is False


def test_link_ohne_rezeptdaten(repo, importer):
    answer = {"rezept": {"name": "Gulasch", "zutaten": [], "schritte": ["Anbraten."], "portionen": 6}, "usd": 0.001}
    fake = importer(answer, page=OHNE_DATEN)
    res = call(repo, "POST", "/recipes/import", {"url": "https://oma.de/gulasch"})
    assert res["recipe"] == {
        "name": "Gulasch",
        "url": "https://oma.de/gulasch",
        "ingredients": [],
        "steps": ["Anbraten."],
        "portions": 6,
    }
    text = fake.calls[0]["text"]
    assert text.startswith("Omas Gulasch\nOmas Gulasch\n500 g Rindfleisch")
    assert "Menü" not in text
    assert "Impressum" not in text
    assert "var x" not in text
    # Ohne Rezeptdaten und ohne KI geht es nicht
    importer({"fehler": "kein-rezept"}, page=OHNE_DATEN)
    res = call(repo, "POST", "/recipes/import", {"url": "https://oma.de/gulasch"}, status=422)
    assert res["error"] == "Darin ist kein Rezept zu erkennen."
    importer({"fehler": "irgendwas"}, page=OHNE_DATEN)
    res = call(repo, "POST", "/recipes/import", {"url": "https://oma.de/gulasch"}, status=422)
    assert "nicht erreichbar" in res["error"]


def test_foto(repo, importer):
    answer = {
        "rezept": {"name": "Dal", "zutaten": KI_ZUTATEN["rezept"]["zutaten"][:1], "schritte": ["Kochen."]},
        "usd": 0.001,
    }
    fake = importer(answer)
    bild = {"media_type": "image/jpeg", "data": "aGFsbG8="}
    res = call(repo, "POST", "/recipes/import", {"bilder": [bild]})
    assert res["recipe"]["name"] == "Dal"
    assert res["recipe"]["url"] == ""
    assert res["recipe"]["steps"] == ["Kochen."]
    assert fake.calls[0]["bilder"] == [bild]
    call(repo, "POST", "/recipes/import", {"bilder": [bild] * 6}, status=422)
    importer({"fehler": "kein-zugang"})
    res = call(repo, "POST", "/recipes/import", {"bilder": [bild]}, status=422)
    assert "Bedrock" in res["error"]
    fake = FakeAssistent({})
    fake.invoke = lambda **kw: {"FunctionError": "Unhandled", "Payload": io.BytesIO(b"{}")}
    api._importer = ki.Importer(fake)
    call(repo, "POST", "/recipes/import", {"bilder": [bild]}, status=422)


def test_eingefuegter_text_mit_link(repo, importer):
    answer = {"rezept": {"name": "Riegel", "zutaten": [], "schritte": ["Backen."]}, "usd": 0.0003}
    fake = importer(answer)
    text = "Erdnuss-Hafer-Riegel\n200 g Haferflocken\n100 g Erdnussbutter"
    res = call(repo, "POST", "/recipes/import", {"text": f"  {text} ", "url": "rewe.de/rezepte/riegel/"})
    assert res["recipe"]["name"] == "Riegel"
    assert res["recipe"]["url"] == "https://rewe.de/rezepte/riegel/"
    assert fake.calls[0]["text"] == text
    # Ohne Link geht es auch, zu kurz nicht
    assert call(repo, "POST", "/recipes/import", {"text": text})["recipe"]["url"] == ""
    assert "ganzen Rezepttext" in call(repo, "POST", "/recipes/import", {"text": "kurz"}, status=422)["error"]
    call(repo, "POST", "/recipes/import", {"text": text, "url": "javascript:x"}, status=422)
    bild = {"media_type": "image/jpeg", "data": "aGFsbG8="}
    res = call(repo, "POST", "/recipes/import", {"bilder": [bild] * 5, "url": "https://rewe.de/r"})
    assert res["recipe"]["url"] == "https://rewe.de/r"


def test_link_ungueltig(repo, importer):
    importer({})
    for bad in [None, "", "javascript:alert(1)", "https://a b"]:
        call(repo, "POST", "/recipes/import", {"url": bad}, status=422)


def test_rezept_mit_schritten_speichern(repo):
    body = {"name": "Dal", "ingredients": [], "steps": [" Linsen  waschen ", "", "Kochen"]}
    call(repo, "POST", "/recipes", body)
    assert call(repo, "GET", "/state")["recipes"][0]["steps"] == ["Linsen waschen", "Kochen"]
    for bad in ["x", [1], ["a"] * 41, ["a" * 1001]]:
        call(repo, "POST", "/recipes", {**body, "steps": bad}, status=400)


# --------------------------------------------------------------------------- #
# Seite laden
# --------------------------------------------------------------------------- #


def addr(ip):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443))]


def test_nur_oeffentliche_adressen(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("127.0.0.1"))
    with pytest.raises(rezept_import.ImportFailed, match="nicht erlaubt"):
        rezept_import.check_host("http://localhost:9001/runtime")
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("169.254.169.254"))
    with pytest.raises(rezept_import.ImportFailed):
        rezept_import.check_host("http://metadata/")
    with pytest.raises(rezept_import.ImportFailed, match="ungültig"):
        rezept_import.check_host("ftp://x.de/")

    def gone(host, port):
        raise socket.gaierror("weg")

    monkeypatch.setattr(socket, "getaddrinfo", gone)
    with pytest.raises(rezept_import.ImportFailed, match="nicht gefunden"):
        rezept_import.check_host("https://gibtsnicht.de/")
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("93.184.215.14"))
    rezept_import.check_host("https://example.com/")


class FakeResponse(io.BytesIO):
    def __init__(self, body, charset="utf-8"):
        super().__init__(body)
        self.headers = self
        self.charset = charset

    def get_content_charset(self):
        return self.charset

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def test_fetch(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("93.184.215.14"))
    opened = []

    def open_(req, timeout):
        opened.append((req.full_url, req.get_header("User-agent"), timeout))
        return FakeResponse("Grüße".encode("latin-1"), "latin-1")

    monkeypatch.setattr(rezept_import._opener, "open", open_)
    assert rezept_import.fetch("https://example.com/r") == "Grüße"
    assert opened[0][0] == "https://example.com/r"
    assert "Safari" in opened[0][1]
    monkeypatch.setattr(rezept_import._opener, "open", lambda req, timeout: FakeResponse(b"ok", "quatsch"))
    assert rezept_import.fetch("https://example.com/r") == "ok"

    for error, text in [
        (urllib.error.HTTPError("u", 404, "nein", {}, None), "Fehler 404"),
        (urllib.error.HTTPError("u", 403, "nein", {}, None), "keine automatischen Abrufe"),
        (urllib.error.URLError("weg"), "nicht erreichbar"),
        (TimeoutError(), "nicht erreichbar"),
    ]:

        def fail(req, timeout, error=error):
            raise error

        monkeypatch.setattr(rezept_import._opener, "open", fail)
        with pytest.raises(rezept_import.ImportFailed, match=text):
            rezept_import.fetch("https://example.com/r")


def test_umleitung_wird_geprueft(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("10.0.0.1"))
    handler = rezept_import._Redirects()
    with pytest.raises(rezept_import.ImportFailed):
        handler.redirect_request(None, None, 302, "", {}, "http://intern/")
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: addr("93.184.215.14"))
    req = urllib.request.Request("https://example.com/a")
    assert handler.redirect_request(req, None, 302, "", {}, "https://example.com/b").full_url == "https://example.com/b"


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (4, 4),
        ("4 Portionen", 4),
        (["4", "4 Personen"], 4),
        ("für 2-3 Personen", 2),
        ("Serves 6", 6),
        ("12 Stück", None),
        ("1 Blech", None),
        ("0", None),
        (None, None),
    ],
)
def test_portionen_lesen(value, expected):
    assert rezept_import.portions(value) == expected


def test_rezeptdaten_varianten():
    def page(data):
        return f'<script type="application/ld+json">{json.dumps(data)}</script>'

    data = {"@type": "http://schema.org/Recipe", "name": "A", "ingredients": "1 Ei", "recipeInstructions": "Rühren"}
    assert rezept_import.recipe_data(page(data)) == {
        "name": "A",
        "lines": ["1 Ei"],
        "steps": ["Rühren"],
        "portions": None,
    }
    nested = {"@type": "WebPage", "mainEntity": [{"@type": "Recipe", "name": "B", "recipeIngredient": ["Mehl"]}]}
    assert rezept_import.recipe_data(page(nested))["steps"] == []
    assert rezept_import.recipe_data(page({"@type": "Recipe", "recipeIngredient": []})) is None
    deep = {"@graph": {"@graph": {"@graph": {"@graph": {"@graph": {"@graph": {"@graph": data}}}}}}}
    assert rezept_import.recipe_data(page(deep)) is None
    assert rezept_import._steps({"name": "Nur Name"}) == ["Nur Name"]
    assert rezept_import._steps(5) == []
    assert rezept_import._steps([[[[["x"]]]]]) == []


def test_rezept_doppelt_speichern_legt_eins_an(repo, assistant):
    body = {"id": "e" * 32, "name": "Quesadillas", "ingredients": [{"name": "Tortillas", "qty": 8, "unit": "Stück"}]}
    first = call(repo, "POST", "/recipes", body)
    second = call(repo, "POST", "/recipes", body)
    assert first["created"] == second["created"] == "e" * 32
    assert len(call(repo, "GET", "/state")["recipes"]) == 1
    call(repo, "POST", "/recipes", {**body, "id": "kaputt"}, status=400)


def test_rezept_speichern_wartet_nicht_auf_ki(repo, assistant):
    call(repo, "POST", "/recipes", {"name": "Dal", "ingredients": [{"name": "Rote Linsen"}]})
    lasagne = call(repo, "POST", "/recipes", {"name": "Lasagne", "ingredients": []})["created"]
    call(repo, "PUT", f"/recipes/{lasagne}", {"name": "Lasagne", "ingredients": [{"name": "Nudeln"}]})
    assert assistant.calls == []
    # Der nächste normale Aufruf fragt die neuen Namen ab
    call(repo, "GET", "/state")
    assert sorted(assistant.calls[0]) == ["Nudeln", "Rote Linsen"]
