"""Google-Kalender für „Morgen planen“: Zeiten, Zusammenführen, Zugang. Google selbst ist gemockt."""

import json
from datetime import date

import boto3
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

import kalender
import morgen
from conftest import call

GET = "GET /user/{userId}/morgen/termine"
TAG = date(2026, 12, 29)


def zeit(von, bis, name="Termin", uid=None, **extra):
    return {"summary": name, "iCalUID": uid or name, "start": {"dateTime": von}, "end": {"dateTime": bis}, **extra}


def ganztag(von, bis, name):
    return {"summary": name, "iCalUID": name, "start": {"date": von}, "end": {"date": bis}}


@pytest.fixture
def google(profile, monkeypatch):
    """Dienstkonto in SSM und Antworten je Kalender-ID. Eine Exception als Antwort wird geworfen."""
    privat = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = privat.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    ssm = boto3.client("ssm")
    key = json.dumps({"client_email": "quarto@test.example", "private_key": pem})
    ssm.put_parameter(Name=kalender.KEY_PARAM, Value=key, Type="SecureString")
    ssm.put_parameter(Name=kalender.IDS_PARAM, Value="ich@x.de, sie@x.de=Judith", Type="SecureString")
    antworten = {"ich%40x.de": [], "sie%40x.de": []}
    urls = []

    def anfrage(url, daten=None, headers=None):
        urls.append((url, daten))
        if url == kalender.TOKEN_URL:
            return {"access_token": "tok", "expires_in": 3600}
        assert headers == {"Authorization": "Bearer tok"}
        antwort = antworten[url.split("/calendars/")[1].split("/")[0]]
        if isinstance(antwort, Exception):
            raise antwort
        return {"items": antwort}

    monkeypatch.setattr(kalender, "anfrage", anfrage)
    monkeypatch.setattr(kalender, "_token", {"wert": None, "bis": 0})
    monkeypatch.setattr(morgen, "morgen", lambda: TAG)
    monkeypatch.setenv("HAUSHALT_USER", "david")
    yield {"antworten": antworten, "urls": urls, "privat": privat}
    ssm.delete_parameters(Names=[kalender.KEY_PARAM, kalender.IDS_PARAM])


def test_ganztaegig_zuerst_dann_nach_uhrzeit(google):
    google["antworten"]["ich%40x.de"] = [
        zeit("2026-12-29T18:00:00+01:00", "2026-12-29T19:30:00+01:00", "Yoga"),
        zeit("2026-12-29T08:00:00Z", "2026-12-29T08:45:00Z", "Kinderarzt"),
        ganztag("2026-12-29", "2026-12-30", "Geburtstag"),
    ]
    status, body = call(GET)
    assert status == 200
    assert body["fehler"] is False
    assert [(t["name"], t["von"], t["bis"]) for t in body["termine"]] == [
        ("Geburtstag", None, None),
        ("Kinderarzt", "09:00", "09:45"),
        ("Yoga", "18:00", "19:30"),
    ]


def test_gleicher_termin_nur_einmal_und_judith_erkennbar(google):
    gemeinsam = zeit("2026-12-29T09:00:00+01:00", "2026-12-29T10:00:00+01:00", "Kita", uid="a")
    google["antworten"]["ich%40x.de"] = [gemeinsam]
    allein = zeit("2026-12-29T11:00:00+01:00", "2026-12-29T12:00:00+01:00", "Friseur")
    google["antworten"]["sie%40x.de"] = [gemeinsam, allein]
    assert [(t["name"], t["wer"]) for t in call(GET)[1]["termine"]] == [("Kita", None), ("Friseur", "Judith")]


def test_unlesbarer_kalender_verdeckt_die_anderen_nicht(google):
    google["antworten"]["ich%40x.de"] = [zeit("2026-12-29T09:00:00+01:00", "2026-12-29T10:00:00+01:00")]
    google["antworten"]["sie%40x.de"] = OSError("404")
    body = call(GET)[1]
    assert len(body["termine"]) == 1
    assert body["fehler"] is True


@pytest.mark.parametrize(
    "event",
    [
        zeit("2026-12-29T09:00:00+01:00", "2026-12-29T10:00:00+01:00", status="cancelled"),
        zeit("2026-12-29T09:00:00+01:00", "2026-12-29T10:00:00+01:00", eventType="workingLocation"),
        zeit(
            "2026-12-29T09:00:00+01:00",
            "2026-12-29T10:00:00+01:00",
            attendees=[{"self": True, "responseStatus": "declined"}],
        ),
        zeit("2026-12-28T20:00:00+01:00", "2026-12-29T00:00:00+01:00"),
        zeit("2026-12-30T00:00:00+01:00", "2026-12-30T01:00:00+01:00"),
        ganztag("2026-12-28", "2026-12-29", "gestern"),
    ],
)
def test_gehoert_nicht_zum_tag(event):
    assert kalender.termin(event, TAG, None) is None


def test_ueber_mitternacht_und_mehrtaegig():
    def zeiten(von, bis):
        t = kalender.termin(zeit(von, bis), TAG, None)
        return t["von"], t["bis"]

    assert zeiten("2026-12-28T22:00:00+01:00", "2026-12-29T01:00:00+01:00") == ("00:00", "01:00")
    assert zeiten("2026-12-29T20:00:00+01:00", "2026-12-30T02:00:00+01:00") == ("20:00", "02:00")
    assert zeiten("2026-12-28T10:00:00+01:00", "2026-12-31T10:00:00+01:00") == (None, None)


def test_token_ist_gueltig_signiert_und_wird_wiederverwendet(google):
    call(GET)
    call(GET)
    tokens = [daten for url, daten in google["urls"] if url == kalender.TOKEN_URL]
    assert len(tokens) == 1
    jwt = tokens[0].decode().split("assertion=")[1]
    kopf, claims, signatur = jwt.split(".")
    teile = lambda x: kalender.base64.urlsafe_b64decode(x + "=" * (-len(x) % 4))  # noqa: E731
    google["privat"].public_key().verify(
        teile(signatur), f"{kopf}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256()
    )
    assert json.loads(teile(claims))["scope"].endswith("calendar.events.readonly")


def test_ohne_einrichtung_und_fuer_andere_konten_leer(profile, monkeypatch):
    monkeypatch.setattr(kalender, "anfrage", lambda *a, **k: pytest.fail("Google gefragt"))
    monkeypatch.setenv("HAUSHALT_USER", "david")
    assert call(GET) == (200, {"termine": [], "fehler": False})
    monkeypatch.setenv("HAUSHALT_USER", "andere")
    monkeypatch.setattr(kalender, "termine", lambda tag: pytest.fail("fremde Termine"))
    assert call(GET) == (200, {"termine": [], "fehler": False})
