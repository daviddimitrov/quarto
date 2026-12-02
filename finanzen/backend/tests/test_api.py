import json
from datetime import date

import boto3
import pytest
from moto import mock_aws

from haushalt import api
from haushalt.repo import Repo


def event(method, path, body=None, user="david"):
    return {
        "rawPath": path,
        "requestContext": {
            "http": {"method": method},
            "authorizer": {"jwt": {"claims": {"username": user}}},
        },
        "body": json.dumps(body) if body is not None else None,
    }


@pytest.fixture(autouse=True)
def allowed_users(monkeypatch):
    monkeypatch.setenv("ALLOWED_USERS", "David")


@pytest.fixture
def repo(monkeypatch):
    monkeypatch.setenv("AWS_DEFAULT_REGION", "eu-central-1")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("DOCS_BUCKET", "docs")
    with mock_aws():
        ddb = boto3.resource("dynamodb")
        table = ddb.create_table(
            TableName="t",
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        boto3.client("s3").create_bucket(
            Bucket="docs", CreateBucketConfiguration={"LocationConstraint": "eu-central-1"}
        )
        yield Repo(table)


def call(repo, method, path, body=None):
    res = api.handler(event(method, path, body), repo=repo)
    return res["statusCode"], json.loads(res["body"])


def seed(repo):
    assert (
        call(
            repo,
            "PUT",
            "/api/settings",
            {
                "income": [
                    {"person": "A", "kind": "lohn", "amount": 3000},
                    {"person": "B", "kind": "lohn", "amount": 2000},
                ],
                "hohe_kante_months": 3,
                "sonderposten": [],
                "split_rules": [{"valid_from": "2026-01", "shares": {"urlaub": 0.8, "quatschgeld": 0.2}}],
                "goals": [{"account": "quatschgeld", "name": "Akku", "amount": 1000}],
            },
        )[0]
        == 200
    )
    assert (
        call(repo, "PUT", "/api/contracts/miete", {"name": "Miete", "who": "Alle", "turnus": 1, "amount": 2000})[0]
        == 200
    )
    assert call(repo, "PUT", "/api/budgets/2026-01", {"life": 1600, "fun": 1100})[0] == 200


def test_full_month_close(repo):
    seed(repo)
    status, _ = call(repo, "PUT", "/api/months/2026-10", {"balances": {"hohe_kante": 14000, "etf": 1000}})
    assert status == 200
    call(repo, "PUT", "/api/months/2026-11", {"life_spent": 1500, "fun_spent": 1000})
    call(repo, "PUT", "/api/months/2026-11", {"balances": {"hohe_kante": 14500, "etf": 900, "quatschgeld": 400}})
    status, month = call(repo, "PUT", "/api/months/2026-11", {"steps": {"budgets_eintragen": True}})
    assert status == 200
    assert month["life_spent"] == 1500
    assert month["balances"]["etf"] == 900

    status, view = call(repo, "GET", "/api/months/2026-11/close")
    assert status == 200
    assert view["result"]["bilanz"] == 200
    assert view["result"]["transfers"] == {"urlaub": 160, "quatschgeld": 40}
    assert view["steps"][0] == {"key": "budgets_eintragen", "label": "Budgetüberschüsse eintragen", "done": True}
    assert view["limit"] == 3000
    assert view["cut_options"] == []
    assert view["goals"][0]["missing"] == 500
    assert view["etf_transfer"] == 0
    assert view["delta"]["deltas"]["hohe_kante"] == 500
    assert view["previous_balances"]["etf"] == 1000


def test_cut_options_when_over_limit(repo):
    seed(repo)
    call(repo, "PUT", "/api/contracts/neu", {"name": "Neu", "turnus": 1, "amount": 355})
    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert view["limit"] == 2645
    assert {o["key"]: (o["life"], o["fun"]) for o in view["cut_options"]}["fun"] == (1600, 1040)


def test_state_and_history(repo):
    seed(repo)
    call(repo, "PUT", "/api/months/2026-01", {"life_spent": 1, "fun_spent": 2, "balances": {"etf": 5}})
    _, state = call(repo, "GET", "/api/state")
    assert [c["id"] for c in state["contracts"]] == ["miete"]
    assert "2026-01" in state["months"]
    _, history = call(repo, "GET", "/api/history")
    assert history["month"][0]["alles"] == 5
    assert history["spent"] == [{"month": "2026-01", "life": 1, "fun": 2}]


def test_delete_contract(repo):
    seed(repo)
    assert call(repo, "DELETE", "/api/contracts/miete")[0] == 200
    assert call(repo, "GET", "/api/state")[1]["contracts"] == []


def test_check_up(repo, monkeypatch):
    seed(repo)

    class FixedDate(date):
        @classmethod
        def today(cls):
            return cls(2026, 1, 16)

    monkeypatch.setattr(api, "date", FixedDate)
    status, view = call(repo, "POST", "/api/check-up", {"life_rest": 800, "fun_rest": 100})
    assert status == 200
    assert view["days_left"] == 16
    assert view["lines"][1]["on_track"] is False
    assert call(repo, "POST", "/api/check-up", {"life_rest": 1})[0] == 400


def test_documents(repo):
    status, doc = call(repo, "POST", "/api/documents", {"month": "2026-11", "filename": "entgelt.pdf"})
    assert status == 200
    assert doc["key"] == "entgelt/2026-11/entgelt.pdf"
    boto3.client("s3").put_object(Bucket="docs", Key=doc["key"], Body=b"%PDF")
    status, docs = call(repo, "GET", "/api/documents")
    assert status == 200
    assert docs[0]["key"] == doc["key"]
    assert call(repo, "POST", "/api/documents", {"month": "2026-11", "filename": "../x"})[0] == 400


@pytest.mark.parametrize(
    ("method", "path", "body", "status"),
    [
        ("GET", "/api/nope", None, 404),
        ("PUT", "/api/months/2026-13", {}, 400),
        ("PUT", "/api/months/2026-11", {"steps": {"unbekannt": True}}, 400),
        ("PUT", "/api/contracts/Bad_Id", {"name": "x", "amount": 1}, 400),
        ("PUT", "/api/contracts/ok", {"name": "x"}, 400),
        ("PUT", "/api/contracts/ok", {"name": "x", "amount": 1, "turnus": 2}, 400),
        ("PUT", "/api/contracts/ok", {"name": "x", "amount": 1, "ends": "kaputt"}, 400),
        ("PUT", "/api/budgets/2026-01", {"life": 1}, 400),
    ],
)
def test_validation(repo, method, path, body, status):
    assert call(repo, method, path, body)[0] == status


def test_invalid_json(repo):
    ev = event("PUT", "/api/settings")
    ev["body"] = "{nope"
    assert api.handler(ev, repo=repo)["statusCode"] == 400
    ev["body"] = "[]"
    assert api.handler(ev, repo=repo)["statusCode"] == 400


def test_check_up_without_budget(repo):
    assert call(repo, "POST", "/api/check-up", {"life_rest": 1, "fun_rest": 1})[0] == 409


def test_month_helpers():
    assert api.next_month("2026-12") == "2027-01"
    assert api.previous_month("2027-01") == "2026-12"
    assert api.previous_month("2026-11") == "2026-10"


def test_debts_crud_and_validation(repo):
    assert (
        call(repo, "PUT", "/api/debts/a", {"person": "X", "reason": "Uni", "amount": 200, "direction": "owed_to_us"})[0]
        == 200
    )
    assert (
        call(repo, "PUT", "/api/debts/b", {"person": "Y", "amount": 50, "direction": "we_owe", "settled": True})[0]
        == 200
    )
    assert call(repo, "PUT", "/api/debts/c", {"person": "Z", "amount": 5, "direction": "sideways"})[0] == 400
    assert call(repo, "PUT", "/api/debts/c", {"person": "", "amount": 5, "direction": "we_owe"})[0] == 400
    assert call(repo, "PUT", "/api/debts/c", {"person": "Z", "amount": 0, "direction": "we_owe"})[0] == 400
    assert call(repo, "PUT", "/api/debts/Bad", {"person": "Z", "amount": 1, "direction": "we_owe"})[0] == 400
    _, state = call(repo, "GET", "/api/state")
    assert [d["id"] for d in state["debts"]] == ["a", "b"]
    assert call(repo, "DELETE", "/api/debts/b")[0] == 200
    assert [d["id"] for d in call(repo, "GET", "/api/state")[1]["debts"]] == ["a"]


def test_overview_and_saved_check_up(repo, monkeypatch):
    seed(repo)

    class FixedDate(date):
        @classmethod
        def today(cls):
            return cls(2026, 12, 15)

    monkeypatch.setattr(api, "date", FixedDate)
    call(repo, "PUT", "/api/months/2026-11", {"balances": {"hohe_kante": 14000, "etf": 1000}})
    call(repo, "PUT", "/api/debts/a", {"person": "X", "amount": 200, "direction": "owed_to_us"})
    _, ov = call(repo, "GET", "/api/overview")
    assert ov["action"] == {"kind": "close", "month": "2026-11", "done": 0, "total": 9}
    assert ov["plus_per_month"] == 300  # 5000 - 2000 - 2700
    assert ov["wealth"]["alles"] == 15000
    assert ov["debts"]["owed_to_us"] == 200
    assert ov["check_up"] is None

    steps = {k: True for k, _ in api.STEPS}
    call(repo, "PUT", "/api/months/2026-11", {"steps": steps})
    assert call(repo, "GET", "/api/overview")[1]["action"]["kind"] == "check_up"

    status, view = call(repo, "POST", "/api/check-up", {"life_rest": 800, "fun_rest": 600})
    assert status == 200
    assert view["date"] == "2026-12-15"
    _, ov = call(repo, "GET", "/api/overview")
    assert ov["check_up"]["days_left"] == 17
    assert ov["action"] == {"kind": "none", "month": "2026-11"}


def test_close_view_uses_income_of_planned_month(repo):
    seed(repo)
    _, state = call(repo, "GET", "/api/state")
    settings = state["settings"]
    settings["income"] = [
        {"person": "A", "kind": "lohn", "amount": 3000, "valid_to": "2026-11"},
        {"person": "A", "kind": "elterngeld", "amount": 1000, "valid_from": "2026-12"},
        {"person": "B", "kind": "lohn", "amount": 2000},
    ]
    call(repo, "PUT", "/api/settings", settings)
    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert view["income_total"] == 3000
    assert view["limit"] == 1000
    assert view["goals"][0]["soll"] == 15000  # Löhne im November: 5000 x 3


def test_abos_active_inactive_and_checks(repo):
    seed(repo)
    call(repo, "PUT", "/api/contracts/netflix", {"name": "Netflix", "amount": 20, "kind": "abo", "active": False})
    call(repo, "PUT", "/api/contracts/prime", {"name": "Prime", "amount": 9, "kind": "abo"})
    call(repo, "PUT", "/api/contracts/jahr", {"name": "Sport", "amount": 36, "turnus": 12, "kind": "abo"})
    assert call(repo, "PUT", "/api/contracts/x", {"name": "X", "amount": 1, "kind": "quatsch"})[0] == 400
    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert view["fixed_costs"] == 2012  # Miete 2000 + Prime 9 + Sport 3, Netflix gekündigt
    assert sorted((a["id"], a["monthly"], a["check"]) for a in view["abos"]) == [("jahr", 3, None), ("prime", 9, None)]
    call(repo, "PUT", "/api/months/2026-11", {"abo_checks": {"prime": "keep"}})
    _, view = call(repo, "GET", "/api/months/2026-11/close")
    assert {a["id"]: a["check"] for a in view["abos"]} == {"jahr": None, "prime": "keep"}
    _, ov = call(repo, "GET", "/api/overview")
    assert sorted(a["name"] for a in ov["abos"]) == ["Prime", "Sport"]


def test_stats_and_year(repo, monkeypatch):
    seed(repo)

    class FixedDate(date):
        @classmethod
        def today(cls):
            return cls(2026, 12, 1)

    monkeypatch.setattr(api, "date", FixedDate)
    call(repo, "PUT", "/api/contracts/nf", {"name": "Netflix", "turnus": 1, "amount": 10, "kind": "abo"})
    assert (
        call(repo, "PUT", "/api/contracts/x", {"name": "X", "turnus": 1, "amount": 1, "category": "Quatsch"})[0] == 400
    )
    call(repo, "PUT", "/api/contracts/k", {"name": "Musik", "turnus": 1, "amount": 50, "category": "Kinder"})
    call(repo, "PUT", "/api/months/2025-12", {"balances": {"hohe_kante": 13000, "etf": 1000}})
    call(repo, "PUT", "/api/months/2026-10", {"life_spent": 1500, "fun_spent": 1000, "balances": {"hohe_kante": 13500}})
    call(
        repo,
        "PUT",
        "/api/months/2026-11",
        {"life_spent": 1800, "fun_spent": 1000, "balances": {"hohe_kante": 14000, "etf": 1200}},
    )

    status, stats = call(repo, "GET", "/api/stats")
    assert status == 200
    assert [w["month"] for w in stats["wealth"]] == ["2025-12", "2026-10", "2026-11"]
    assert stats["categories"][0] == {"category": "Wohnen", "monthly": 2000}
    assert {c["category"] for c in stats["categories"]} == {"Wohnen", "Kinder", "Abos"}
    assert stats["fixed_total"] == 2060
    assert stats["accuracy"][0]["in_budget"] == 1
    assert stats["accuracy_from"] == "2026-10"

    assert call(repo, "GET", "/api/year/2026")[0] == 404
    assert call(repo, "GET", "/api/years")[1] == []
    for m in ("2020-12", "2024-12", "2026-12"):
        call(repo, "PUT", f"/api/months/{m}", {"steps": {k: True for k, _ in api.STEPS}})
    assert call(repo, "GET", "/api/years")[1] == ["2026", "2024", "2020"]
    status, year = call(repo, "GET", "/api/year/2026")
    assert status == 200
    assert year["months"] == 2
    assert year["total_bilanz"] == 100
    assert year["transferred"] == 200
    assert year["best"]["month"] == "2026-10"
    assert year["worst"]["bilanz"] == -100
    assert year["in_budget"] == 1
    assert year["wealth_plus"] == 1200
    assert year["hohe_kante_plus"] == 1000
    assert year["streak"] == 1
    assert "abos" not in year
    assert year["partial"] is True
    assert call(repo, "GET", "/api/year/26")[0] == 400

    _, empty = call(repo, "GET", "/api/year/2020")
    assert empty["best"] is None and empty["wealth_plus"] is None and empty["yearly_only"] is False

    _, settings = call(repo, "GET", "/api/state")
    call(
        repo,
        "PUT",
        "/api/settings",
        {**settings["settings"], "budget_years": [{"year": 2024, "life": 12000, "fun": 6000, "total": 19200}]},
    )
    _, old = call(repo, "GET", "/api/year/2024")
    assert old["yearly_only"] is True
    assert old["total_bilanz"] == 1200
    assert old["avg_life"] == 1000

    _, ov = call(repo, "GET", "/api/overview")
    assert ov["year_review"] is None
    goal = ov["goals"][0]
    assert goal["account"] == "hohe_kante"
    assert goal["per_month"] is not None


def test_year_review_notice_after_december(repo, monkeypatch):
    seed(repo)

    class January(date):
        @classmethod
        def today(cls):
            return cls(2027, 1, 3)

    monkeypatch.setattr(api, "date", January)
    call(repo, "PUT", "/api/months/2025-12", {"balances": {"etf": 100}})
    call(repo, "PUT", "/api/months/2026-12", {"balances": {"etf": 300}})
    _, ov = call(repo, "GET", "/api/overview")
    assert ov["year_review"] is None
    call(repo, "PUT", "/api/months/2026-12", {"steps": {k: True for k, _ in api.STEPS}})
    _, ov = call(repo, "GET", "/api/overview")
    assert ov["year_review"] == "2026"
    _, year = call(repo, "GET", "/api/year/2026")
    assert year["wealth_plus"] == 200
    assert year["prev_wealth_plus"] is None
    call(repo, "PUT", "/api/months/2027-12", {"steps": {k: True for k, _ in api.STEPS}})
    _, nxt = call(repo, "GET", "/api/year/2027")
    assert nxt["prev_wealth_plus"] == 200


def test_only_allowed_user(repo):
    assert api.handler(event("GET", "/api/state", user="jemand"), repo=repo)["statusCode"] == 403
    assert api.handler(event("GET", "/api/state", user="DAVID"), repo=repo)["statusCode"] == 200


def test_id_token_claim_is_accepted(repo):
    ev = event("GET", "/api/state", user=None)
    ev["requestContext"]["authorizer"]["jwt"]["claims"] = {"cognito:username": "david"}
    assert api.handler(ev, repo=repo)["statusCode"] == 200


def test_nobody_without_allowed_users(repo, monkeypatch):
    monkeypatch.setenv("ALLOWED_USERS", "")
    assert api.handler(event("GET", "/api/state"), repo=repo)["statusCode"] == 403
    assert api.handler({"rawPath": "/api/state", "requestContext": {}}, repo=repo)["statusCode"] == 403


def test_shared_app_prefix(repo):
    assert api.handler(event("GET", "/api/finanzen/state"), repo=repo)["statusCode"] == 200
    assert api.handler(event("GET", "/api/finanzenx/state"), repo=repo)["statusCode"] == 404
