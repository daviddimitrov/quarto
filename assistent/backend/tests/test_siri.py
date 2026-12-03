import io
import json
import urllib.error

from assistent import siri


class Res(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_send(monkeypatch):
    seen = {}

    def urlopen(request, timeout):
        seen.update(url=request.full_url, body=json.loads(request.data), key=request.get_header("X-quarto-key"))
        return Res(b"Milch steht auf der Einkaufsliste.")

    monkeypatch.setenv("QUARTO_URL", "https://example.test")
    monkeypatch.setattr(siri.urllib.request, "urlopen", urlopen)
    assert siri.send("einkauf", "Milch", "k") == "Milch steht auf der Einkaufsliste."
    assert seen == {"url": "https://example.test/api/einkauf/quick", "body": {"text": "Milch"}, "key": "k"}


def test_send_fehler(monkeypatch):
    def http_error(request, timeout):
        raise urllib.error.HTTPError(request.full_url, 400, "x", {}, io.BytesIO(b"Ich habe nichts verstanden."))

    monkeypatch.setattr(siri.urllib.request, "urlopen", http_error)
    assert siri.send("todo", "x", "k") == "Ich habe nichts verstanden."

    def empty_error(request, timeout):
        raise urllib.error.HTTPError(request.full_url, 500, "x", {}, io.BytesIO(b""))

    monkeypatch.setattr(siri.urllib.request, "urlopen", empty_error)
    assert siri.send("todo", "x", "k") == "Das hat nicht geklappt."

    def offline(request, timeout):
        raise urllib.error.URLError("weg")

    monkeypatch.setattr(siri.urllib.request, "urlopen", offline)
    assert siri.send("todo", "x", "k") == "Das hat nicht geklappt."


def test_schluessel_ohne_wert():
    assert not siri.KeyCheck(table=object()).valid(None)


def test_hoechstens_sechs_befehle():
    calls = []
    data = {"befehle": [{"bereich": "todo", "satz": str(i)} for i in range(10)], "antwort": ""}
    siri.run(data, "k", lambda b, s, k: calls.append(s) or "ok")
    assert calls == ["0", "1", "2", "3", "4", "5"]
