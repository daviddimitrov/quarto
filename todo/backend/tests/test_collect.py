from datetime import timedelta

import api
import collect_today
from conftest import USER, add_task


def iso(days=0):
    return (api.today() + timedelta(days=days)).isoformat()


def get(db, tid):
    return db.get_item(Key={"PK": f"USER#{USER}", "SK": f"TASK#{tid}"}).get("Item")


def test_hilfsfunktionen():
    assert collect_today.kontext({}) == "privat"
    assert collect_today.interval_days({"rhythm": 3}) == 3
    assert collect_today.interval_days({}) is None
    today = api.today()
    assert collect_today.overdue_days({"due_date": iso(-4)}, today) == 4
    assert collect_today.is_starving({"due_date": iso(-30), "rhythm": 7}, today)
    assert not collect_today.is_starving({"due_date": iso(), "rhythm": 7}, today)


def test_unbekannter_nutzer():
    assert collect_today.collect_for_user("nix", nightly=True) is None


def test_nacht_sammelt_faelliges_und_behaelt_spontanes(profile, db):
    add_task(db, "faellig", due_date=iso(-1), duration=5, rhythm=7)
    add_task(db, "zukunft", due_date=iso(5), duration=5, rhythm=7)
    add_task(db, "null", due_date=iso(), duration=0, rhythm=7)
    add_task(db, "spontan", spontan=True, today=1)
    add_task(db, "ever", evergreen=True)
    add_task(db, "pflanze", planta_key="p:watering", today=1, duration=0)
    collect_today.collect_for_user(USER, nightly=True)
    assert get(db, "faellig")["today"] == 1
    assert get(db, "zukunft")["today"] == 0
    assert get(db, "null")["today"] == 1
    assert get(db, "spontan")["today"] == 1
    assert get(db, "ever")["today"] == 0
    assert get(db, "pflanze")["today"] == 1


def test_nacht_vergisst_gezogenes(profile, db):
    add_task(db, "gezogen", spontan=True, today=1, nach="oben")
    collect_today.collect_for_user(USER, nightly=True)
    assert "nach" not in get(db, "gezogen")


def auszeit(db, art, von, bis):
    db.update_item(
        Key={"PK": f"USER#{USER}", "SK": "PROFILE"},
        UpdateExpression=f"SET {art}_from = :f, {art}_to = :t",
        ExpressionAttributeValues={":f": von, ":t": bis},
    )


def aufgaben_fuer_auszeit(db):
    add_task(db, "arbeit", kontext="arbeit", due_date="2026-11-30", rhythm=7)
    add_task(db, "bad", zuhause=True, due_date="2026-11-30", duration=5, rhythm=7)
    add_task(db, "medizin", due_date="2026-11-30", duration=0, rhythm=1)
    add_task(db, "paket", zuhause=True, long_term=True, deadline="2026-11-30")


def test_urlaub_pausiert_nur_arbeit(profile, db, monkeypatch):
    at(monkeypatch, 2026, 11, 30)  # Montag
    aufgaben_fuer_auszeit(db)
    auszeit(db, "vacation", "2026-11-28", "2026-12-01")
    collect_today.collect_for_user(USER, nightly=True)
    assert [get(db, t)["today"] for t in ("arbeit", "bad", "medizin", "paket")] == [0, 1, 1, 1]


def test_reise_pausiert_nur_zuhause_und_verschiebt_danach(profile, db, monkeypatch):
    at(monkeypatch, 2026, 11, 30)
    aufgaben_fuer_auszeit(db)
    auszeit(db, "travel", "2026-11-28", "2026-12-01")
    collect_today.collect_for_user(USER, nightly=True)
    assert [get(db, t)["today"] for t in ("arbeit", "bad", "medizin", "paket")] == [1, 0, 1, 0]
    at(monkeypatch, 2026, 12, 2)
    assert collect_today.collect_for_user(USER, nightly=True)["verschoben"] == 1
    assert get(db, "bad")["due_date"] == "2026-12-04"
    assert get(db, "medizin")["due_date"] == "2026-11-30"
    assert get(db, "paket")["today"] == 1
    assert "travel_from" not in db.get_item(Key={"PK": f"USER#{USER}", "SK": "PROFILE"})["Item"]


def test_wochentag_rueckt_auf_den_ersten_passenden_tag_danach():
    t = {"SK": "TASK#w", "kontext": "arbeit", "regel": "woche:0", "due_date": "2026-12-28"}
    for von in ("2026-12-19", "2026-12-28"):
        assert [due for _, due in collect_today.verschoben([t], "vacation", von, "2027-01-03")] == ["2027-01-04"]


def test_lambda_handler_nacht_und_manuell(profile, db, monkeypatch):
    import planta

    monkeypatch.setattr(planta, "sync_all", lambda: {})
    add_task(db, "f", due_date=iso(-1), duration=5, rhythm=7)
    out = collect_today.lambda_handler({}, None)
    assert USER in out
    resp = collect_today.lambda_handler({"pathParameters": {"userId": USER}}, None)
    assert resp["statusCode"] == 202
    assert collect_today.lambda_handler({"pathParameters": {"userId": "nix"}}, None)["statusCode"] == 404


def at(monkeypatch, y, m, d):
    from datetime import datetime

    class Fixed(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(y, m, d, 4, 0, tzinfo=tz)

    monkeypatch.setattr(collect_today, "datetime", Fixed)


def test_einmalige_erst_am_tag_der_deadline(profile, db, monkeypatch):
    at(monkeypatch, 2026, 11, 28)  # Samstag
    add_task(db, "heute", long_term=True, deadline="2026-11-28")
    add_task(db, "morgen", long_term=True, deadline="2026-11-29")
    add_task(db, "verpasst", long_term=True, deadline="2026-11-20")
    add_task(db, "arbeit", long_term=True, deadline="2026-11-28", kontext="arbeit")
    collect_today.collect_for_user(USER, nightly=True)
    assert {t: get(db, t)["today"] for t in ("heute", "morgen", "verpasst", "arbeit")} == {
        "heute": 1,
        "morgen": 0,
        "verpasst": 1,
        "arbeit": 0,
    }


def test_arbeit_freitags_auch_fuers_wochenende(profile, db, monkeypatch):
    at(monkeypatch, 2026, 11, 27)  # Freitag
    add_task(db, "sonntag", long_term=True, deadline="2026-11-29", kontext="arbeit")
    add_task(db, "montag", long_term=True, deadline="2026-11-30", kontext="arbeit")
    collect_today.collect_for_user(USER, nightly=True)
    assert get(db, "sonntag")["today"] == 1
    assert get(db, "montag")["today"] == 0


def test_verschobene_evergreen_kopie_kommt_zurueck(profile, db, monkeypatch):
    at(monkeypatch, 2026, 12, 7)  # Montag
    subs = [{"id": "s1", "name": "Hotel buchen", "done": True}, {"id": "s2", "name": "Concur", "done": False}]
    add_task(db, "onsite", spontan=True, today=0, due_date="2026-12-07", kontext="arbeit", subtasks=subs)
    add_task(db, "spaeter", spontan=True, today=0, due_date="2026-12-08")
    collect_today.collect_for_user(USER, nightly=True)
    onsite = get(db, "onsite")
    assert onsite["today"] == 1
    assert "due_date" not in onsite
    assert onsite["subtasks"][0]["done"] is True
    assert get(db, "spaeter")["today"] == 0


def test_verschobene_arbeitskopie_wartet_aufs_wochenende_nicht(profile, db, monkeypatch):
    at(monkeypatch, 2026, 12, 5)  # Samstag
    add_task(db, "onsite", spontan=True, today=0, due_date="2026-12-05", kontext="arbeit")
    add_task(db, "privat", spontan=True, today=0, due_date="2026-12-05")
    collect_today.collect_for_user(USER, nightly=True)
    assert get(db, "onsite")["today"] == 0
    assert get(db, "privat")["today"] == 1


def test_reste_des_connectors_werden_aufgeraeumt(profile, db):
    db.put_item(Item={"PK": f"USER#{USER}", "SK": "ARBEIT#2026-12-08T20:00#x", "task_id": "x", "name": "alt"})
    collect_today.collect_for_user(USER, nightly=True)
    assert not [i for i in collect_today.query_all(f"USER#{USER}") if i["SK"].startswith("ARBEIT#")]


def test_asap_immer_auf_heute_auch_ueber_budget(profile, db):
    # Budget 15: hungernde Aufgabe füllt es, ASAP muss trotzdem rein, Mittel nicht
    add_task(db, "hunger", due_date=iso(-10), duration=15, rhythm=7, priority=3)
    add_task(db, "asap", due_date=iso(), duration=10, rhythm=7, priority=1)
    add_task(db, "mittel", due_date=iso(-2), duration=10, rhythm=30, priority=3)
    collect_today.collect_for_user(USER, nightly=False)
    assert get(db, "hunger")["today"] == 1
    assert get(db, "asap")["today"] == 1
    assert get(db, "mittel")["today"] == 0


def test_nacht_loescht_evergreen_kopien_nach_nicht_heute(profile, db):
    add_task(db, "ev", evergreen=True)
    add_task(db, "weg", spontan=True, today=0)
    add_task(db, "heute", spontan=True, today=1)
    add_task(db, "verschoben", spontan=True, today=0, due_date=iso(3))
    add_task(db, "einmalig", long_term=True, today=0)
    collect_today.collect_for_user("u1", nightly=False)
    assert get(db, "weg")
    collect_today.collect_for_user("u1", nightly=True)
    assert get(db, "weg") is None
    assert all(get(db, i) for i in ("ev", "heute", "verschoben", "einmalig"))
