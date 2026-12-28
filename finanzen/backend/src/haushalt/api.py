"""Lambda-Handler für das HTTP API (Payload-Format 2.0)."""

from __future__ import annotations

import base64
import json
import os
import re
from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Any

import boto3
from botocore.config import Config

from haushalt import domain, pin, rueckblick
from haushalt.repo import Repo, balances_of, to_budget, to_contract, to_settings

STEPS = [
    ("budgets_eintragen", "Budgetüberschüsse eintragen"),
    ("ueberweisen", "Budgetüberschüsse überweisen"),
    ("spareinlagen", "Spareinlagen eintragen"),
    ("vertraege", "Verträge aktualisieren"),
    ("budgets_kalkulieren", "Budgets kalkulieren"),
    ("etf", "Hohe Kante / ETF tauschen"),
    ("entgelt", "Entgeltbescheinigung speichern"),
    ("delta_log", "Delta Log"),
    ("check_up", "Check Up"),
]

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
FILENAME_RE = re.compile(r"^[\w.\- ]{1,120}$")


class HttpError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- #
# JSON
# --------------------------------------------------------------------------- #


def _default(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"not serializable: {type(value)}")


def response(status: int, body: Any) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json", "cache-control": "no-store"},
        "body": json.dumps(body, default=_default, ensure_ascii=False),
    }


def parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    try:
        body = json.loads(raw, parse_float=Decimal, parse_int=Decimal)
    except json.JSONDecodeError as exc:
        raise HttpError(400, "invalid json") from exc
    if not isinstance(body, dict):
        raise HttpError(400, "body must be an object")
    return body


def check_month(month: str) -> str:
    if not MONTH_RE.match(month):
        raise HttpError(400, "month must be YYYY-MM")
    return month


def next_month(month: str) -> str:
    year, mon = (int(x) for x in month.split("-"))
    return f"{year + mon // 12}-{mon % 12 + 1:02d}"


def previous_month(month: str) -> str:
    year, mon = (int(x) for x in month.split("-"))
    return f"{year - 1}-12" if mon == 1 else f"{year}-{mon - 1:02d}"


# --------------------------------------------------------------------------- #
# Berechnete Sichten
# --------------------------------------------------------------------------- #


def close_view(state: dict[str, Any], month: str, today: date) -> dict[str, Any]:
    all_settings = to_settings(state["settings"])
    settings = all_settings.for_month(month)
    # Grenze und Fixkosten gelten für den Monat, dessen Budget geplant wird.
    planning = all_settings.for_month(next_month(month))
    contracts = [to_contract(c) for c in state["contracts"]]
    budgets = [to_budget(b) for b in state["budgets"]]
    record = state["months"].get(month, {})

    budget = domain.valid_for(budgets, month)
    result = None
    if budget and record.get("life_spent") is not None and record.get("fun_spent") is not None:
        total = record.get("budget_total")
        result = domain.budget_result(
            budget,
            domain.d(record["life_spent"]),
            domain.d(record["fun_spent"]),
            domain.valid_for(list(settings.split_rules), month),
            domain.d(total) if total is not None else None,
        )

    balances = balances_of(record)
    limit = domain.budget_limit(planning, contracts)
    planned = domain.valid_for(budgets, next_month(month))
    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances") and m <= month}
    rows = domain.delta_log(history)
    delta = next((r for r in rows if r.period == month), None)

    return {
        "month": month,
        "steps": [{"key": k, "label": label, "done": bool((record.get("steps") or {}).get(k))} for k, label in STEPS],
        "budget": _budget_json(budget),
        "spent": {"life": record.get("life_spent"), "fun": record.get("fun_spent")},
        "result": None
        if result is None
        else {
            "life_rest": result.life_rest,
            "fun_rest": result.fun_rest,
            "bilanz": result.bilanz,
            "transfers": result.transfers,
        },
        "balances": balances,
        "previous_balances": balances_of(state["months"].get(previous_month(month), {})),
        "goals": [goal_json(g, history, month) for g in domain.goals(settings, balances)],
        "etf_transfer": domain.etf_transfer(settings, balances) if balances else None,
        "income_total": planning.income_total,
        "fixed_costs": domain.fixed_costs(contracts, planning.income_total),
        "limit": limit,
        "planned_budget": _budget_json(planned),
        "planned_for": next_month(month),
        "cut_options": [
            {"key": o.key, "label": o.label, "life": o.life, "fun": o.fun}
            for o in (domain.cut_options(planned, limit) if planned else [])
        ],
        "ending_soon": [c.id for c in domain.ending_soon(contracts, today)],
        "abos": [
            {
                "id": c.id,
                "name": c.name,
                "monthly": domain.money(c.monthly(planning.income_total)),
                "check": (record.get("abo_checks") or {}).get(c.id),
            }
            for c in domain.active_abos(contracts)
        ],
        "delta": None
        if delta is None
        else {"balances": delta.balances, "deltas": delta.deltas, "konten": delta.konten, "alles": delta.alles},
        "documents_hint": f"{month}/",
        "rueckblick": record.get("rueckblick"),
    }


def goal_json(goal: domain.Goal, history: dict[str, dict[str, Decimal]], month: str) -> dict[str, Any]:
    rate = domain.monthly_rate(history, goal.account, month)
    return {
        "account": goal.account,
        "name": goal.name,
        "soll": goal.soll,
        "haben": goal.haben,
        "missing": goal.missing,
        "per_month": rate,
        "eta": domain.goal_eta(goal.missing and goal.ahead + goal.missing, rate, month),
    }


def this_month(today: date) -> str:
    return f"{today.year}-{today.month:02d}"


def check_up_view(state: dict[str, Any], checkup: dict[str, Any]) -> dict[str, Any]:
    """checkup: {date, life_rest, fun_rest}, gespeichert am Monat des Datums."""
    day = date.fromisoformat(str(checkup["date"]))
    month = this_month(day)
    budget = domain.valid_for([to_budget(b) for b in state["budgets"]], month)
    if budget is None:
        raise HttpError(409, "no budget defined")
    result = domain.check_up(budget, domain.d(checkup["life_rest"]), domain.d(checkup["fun_rest"]), day)
    return {
        "month": month,
        "date": day.isoformat(),
        "days_left": result.days_left,
        "month_share_left": result.month_share_left,
        "lines": [line.__dict__ for line in result.lines],
    }


# Tagesgeldkonten ohne Sparrate, trotzdem in der Sparkonten-Leiste.
TAGESGELD = ("elternzeit", "rosa")


def overview_view(state: dict[str, Any], today: date) -> dict[str, Any]:
    all_settings = to_settings(state["settings"])
    contracts = [to_contract(c) for c in state["contracts"]]
    budgets = [to_budget(b) for b in state["budgets"]]
    current = this_month(today)
    to_close = previous_month(current)
    settings = all_settings.for_month(current)

    closing = state["months"].get(to_close, {})
    done = sum(1 for k, _ in STEPS if (closing.get("steps") or {}).get(k))
    record = state["months"].get(current, {})
    checkup = check_up_view(state, record["checkup"]) if record.get("checkup") else None

    budget = domain.valid_for(budgets, current)
    fixed = domain.fixed_costs(contracts, settings.income_total)
    plus = domain.money(settings.income_total - fixed - (budget.total if budget else domain.ZERO))

    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances")}
    rows = domain.delta_log(history)
    latest = rows[-1] if rows else None
    balances = latest.balances if latest else {}
    # Sparkonten = Konten der aktuellen Sparaufteilung.
    split = domain.valid_for(list(all_settings.split_rules), current)

    debts = domain.debt_summary(
        [(x["direction"], domain.d(x["amount"]), bool(x.get("settled"))) for x in state.get("debts", [])]
    )

    if done < len(STEPS):
        action = {"kind": "close", "month": to_close, "done": done, "total": len(STEPS)}
    elif today.day >= 12 and (checkup is None or date.fromisoformat(checkup["date"]).day < 10):
        action = {"kind": "check_up", "month": current}
    else:
        # Erledigt bezieht sich auf den zuletzt abgeschlossenen Monat.
        action = {"kind": "none", "month": to_close}
    # Nach dem Dezember-Abschluss ist der Jahresrückblick fertig (wird im Januar angezeigt).
    year_review = to_close[:4] if to_close.endswith("-12") and done == len(STEPS) else None

    return {
        "today": today.isoformat(),
        "action": action,
        "year_review": year_review,
        "income_total": settings.income_total,
        "fixed_costs": fixed,
        "budget": _budget_json(budget),
        "plus_per_month": plus,
        "wealth": None
        if latest is None
        else {"period": latest.period, "alles": latest.alles, "delta": latest.deltas.get("alles")},
        "savings": {a: balances[a] for a in [*(split.shares if split else {}), *TAGESGELD] if a in balances},
        "goals": [
            goal_json(g, history, latest.period if latest else current) for g in domain.goals(settings, balances)
        ],
        "debts": {"owed_to_us": debts.owed_to_us, "we_owe": debts.we_owe, "net": debts.net},
        "ending_soon": [{"id": c.id, "name": c.name, "ends": c.ends} for c in domain.ending_soon(contracts, today)],
        "abos": [
            {"id": c.id, "name": c.name, "monthly": domain.money(c.monthly(settings.income_total))}
            for c in domain.active_abos(contracts)
        ],
        "check_up": checkup,
    }


def _month_results(state: dict[str, Any]) -> list[dict[str, Any]]:
    """Je Monat mit Ausgaben: Budget, Ausgaben, Bilanz."""
    budgets = [to_budget(b) for b in state["budgets"]]
    rows = []
    for month, r in sorted(state["months"].items()):
        if r.get("life_spent") is None or r.get("fun_spent") is None:
            continue
        budget = domain.valid_for(budgets, month)
        if budget is None:
            continue
        total = domain.d(r["budget_total"]) if r.get("budget_total") is not None else budget.total
        life, fun = domain.d(r["life_spent"]), domain.d(r["fun_spent"])
        rows.append(
            {
                "month": month,
                "life_budget": budget.life,
                "fun_budget": budget.fun,
                "budget_total": total,
                "life": life,
                "fun": fun,
                "bilanz": domain.money(total - life - fun),
            }
        )
    return rows


def _year_span(rows: list[domain.DeltaRow], year: str) -> tuple[domain.DeltaRow | None, domain.DeltaRow | None]:
    """Letzter Stand vor dem Jahr (sonst erster im Jahr) und letzter Stand im Jahr."""
    before = [r for r in rows if r.period < f"{year}-01"]
    within = [r for r in rows if r.period.startswith(year)]
    start = before[-1] if before else (within[0] if within else None)
    return start, (within[-1] if within else None)


def _longest_streak(flags: list[bool]) -> int:
    best = run = 0
    for ok in flags:
        run = run + 1 if ok else 0
        best = max(best, run)
    return best


def _closed(state: dict[str, Any], month: str) -> bool:
    steps = state["months"].get(month, {}).get("steps") or {}
    return all(steps.get(k) for k, _ in STEPS)


def review_years(state: dict[str, Any]) -> list[str]:
    """Jahre mit abgeschlossenem Dezember, neueste zuerst."""
    return sorted({m[:4] for m in state["months"] if m.endswith("-12") and _closed(state, m)}, reverse=True)


def year_view(state: dict[str, Any], year: str, today: date) -> dict[str, Any]:
    if not _closed(state, f"{year}-12"):
        raise HttpError(404, "Jahresrückblick gibt es erst nach dem Dezember-Abschluss")
    results = [r for r in _month_results(state) if r["month"].startswith(year)]
    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances")}
    rows = domain.delta_log(history)
    start, end = _year_span(rows, year)
    prev_start, prev_end = _year_span(rows, str(int(year) - 1))
    in_budget = [bool(r["budget_total"]) and r["bilanz"] / r["budget_total"] >= Decimal("-0.02") for r in results]

    def account_growth(account: str) -> Decimal | None:
        if not start or not end or account not in end.balances:
            return None
        return domain.money(end.balances[account] - start.balances.get(account, domain.ZERO))

    # Ältere Jahre gibt es nur als Jahressumme aus dem Sheet.
    summary = next((y for y in state["settings"].get("budget_years", []) if str(y.get("year")) == year), None)
    yearly_only = not results and summary is not None
    if yearly_only:
        total_bilanz = domain.money(domain.d(summary["total"]) - domain.d(summary["life"]) - domain.d(summary["fun"]))
        avg_life = domain.money(domain.d(summary["life"]) / 12)
        avg_fun = domain.money(domain.d(summary["fun"]) / 12)
    else:
        total_bilanz = domain.money(sum((r["bilanz"] for r in results), domain.ZERO))
        avg_life = domain.money(sum((r["life"] for r in results), domain.ZERO) / len(results)) if results else None
        avg_fun = domain.money(sum((r["fun"] for r in results), domain.ZERO) / len(results)) if results else None

    return {
        "year": year,
        "yearly_only": yearly_only,
        "months": len(results),
        "partial": year == str(today.year),
        "total_bilanz": total_bilanz,
        "transferred": domain.money(sum((r["bilanz"] for r in results if r["bilanz"] > 0), domain.ZERO)),
        "in_budget": sum(in_budget),
        "streak": _longest_streak(in_budget),
        "best": max(results, key=lambda r: r["bilanz"]) if results else None,
        "worst": min(results, key=lambda r: r["bilanz"]) if results else None,
        "avg_life": avg_life,
        "avg_fun": avg_fun,
        "wealth_start": start.alles if start else None,
        "wealth_end": end.alles if end else None,
        "wealth_plus": domain.money(end.alles - start.alles) if start and end else None,
        "prev_wealth_plus": (
            domain.money(prev_end.alles - prev_start.alles)
            if prev_start and prev_end and prev_start != prev_end
            else None
        ),
        "hohe_kante_plus": account_growth("hohe_kante"),
        "etf_plus": account_growth("etf"),
        "results": results,
    }


def stats_view(state: dict[str, Any], today: date) -> dict[str, Any]:
    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances")}
    settings = to_settings(state["settings"]).for_month(this_month(today))
    by_category: dict[str, Decimal] = {}
    for raw in state["contracts"]:
        contract = to_contract(raw)
        if not contract.active:
            continue
        category = domain.category_of(contract, raw.get("category"))
        by_category[category] = by_category.get(category, domain.ZERO) + contract.monthly(settings.income_total)
    categories = sorted(
        ({"category": k, "monthly": domain.money(v)} for k, v in by_category.items() if v > 0),
        key=lambda x: x["monthly"],
        reverse=True,
    )
    recent = _month_results(state)[-12:]
    accuracy = domain.budget_accuracy(
        [(r["month"], r["life_budget"], r["life"], r["fun_budget"], r["fun"]) for r in recent]
    )
    shift = domain.shift_suggestion(accuracy)
    return {
        "wealth": [{"month": m, "balances": history[m]} for m in sorted(history)],
        "categories": categories,
        "fixed_total": domain.money(sum((c["monthly"] for c in categories), domain.ZERO)),
        "accuracy": [a.__dict__ for a in accuracy],
        "accuracy_from": recent[0]["month"] if recent else None,
        "shift": None if shift is None else {"from": shift[0], "to": shift[1], "amount": shift[2]},
    }


def history_view(state: dict[str, Any]) -> dict[str, Any]:
    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances")}
    spent = {
        m: (domain.d(r["life_spent"]), domain.d(r["fun_spent"]))
        for m, r in state["months"].items()
        if r.get("life_spent") is not None and r.get("fun_spent") is not None
    }
    year = str(date.today().year)
    avg_life, avg_fun = domain.averages(spent, year)

    def rows(granularity: str) -> list[dict[str, Any]]:
        return [
            {"period": r.period, "balances": r.balances, "deltas": r.deltas, "konten": r.konten, "alles": r.alles}
            for r in domain.delta_log(history, granularity)
        ]

    return {
        "month": rows("month"),
        "quarter": rows("quarter"),
        "year": rows("year"),
        "spent": [{"month": m, "life": v[0], "fun": v[1]} for m, v in sorted(spent.items())],
        "averages": {"year": year, "life": avg_life, "fun": avg_fun},
        "budget_years": state["settings"].get("budget_years", []),
    }


def _budget_json(budget: domain.Budget | None) -> dict[str, Any] | None:
    if budget is None:
        return None
    return {"valid_from": budget.valid_from, "life": budget.life, "fun": budget.fun, "total": budget.total}


# --------------------------------------------------------------------------- #
# Routing
# --------------------------------------------------------------------------- #

Handler = Callable[[Repo, dict[str, Any], dict[str, str]], Any]
ROUTES: dict[tuple[str, str], Handler] = {}


def route(method: str, path: str) -> Callable[[Handler], Handler]:
    def register(fn: Handler) -> Handler:
        ROUTES[(method, path)] = fn
        return fn

    return register


@route("GET", "/api/state")
def get_state(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return repo.state()


@route("PUT", "/api/settings")
def put_settings(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    body = parse_body(event)
    to_settings(body)  # validiert
    repo.put("SETTINGS", body)
    return body


@route("PUT", "/api/contracts/{id}")
def put_contract(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    contract_id = params["id"]
    if not ID_RE.match(contract_id):
        raise HttpError(400, "invalid id")
    body = parse_body(event) | {"id": contract_id}
    if body.get("amount") is None and body.get("percent_of_income") is None:
        raise HttpError(400, "amount or percent_of_income required")
    if body.get("kind", "fix") not in ("fix", "saving", "abo"):
        raise HttpError(400, "kind must be fix, saving or abo")
    if body.get("category") and body["category"] not in domain.CATEGORIES:
        raise HttpError(400, f"category must be one of {', '.join(domain.CATEGORIES)}")
    if int(body.get("turnus", 1)) not in (1, 3, 6, 12):
        raise HttpError(400, "turnus must be 1, 3, 6 or 12")
    try:
        to_contract(body)
    except (KeyError, ValueError) as exc:
        raise HttpError(400, f"invalid contract: {exc}") from exc
    repo.put(f"CONTRACT#{contract_id}", {k: v for k, v in body.items() if v is not None})
    return body


@route("DELETE", "/api/contracts/{id}")
def delete_contract(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    repo.delete(f"CONTRACT#{params['id']}")
    return {"deleted": params["id"]}


@route("PUT", "/api/budgets/{month}")
def put_budget(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    month = check_month(params["month"])
    body = parse_body(event)
    data = {"valid_from": month, "life": body["life"], "fun": body["fun"]}
    to_budget(data)
    repo.put(f"BUDGET#{month}", data)
    return data


@route("PUT", "/api/months/{month}")
def put_month(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Teilaktualisierung: übergebene Felder werden gemerged."""
    month = check_month(params["month"])
    body = parse_body(event)
    current = repo.get(f"MONTH#{month}") or {"month": month}
    for key in ("life_spent", "fun_spent", "budget_total", "note"):
        if key in body:
            current[key] = body[key]
    for key in ("balances", "steps", "abo_checks"):
        if key in body:
            current[key] = (current.get(key) or {}) | body[key]
    unknown = set(body.get("steps") or {}) - {k for k, _ in STEPS}
    if unknown:
        raise HttpError(400, f"unknown steps: {sorted(unknown)}")
    if (body.get("steps") or {}).get("vertraege"):
        # Stand der Verträge merken, damit der Rückblick im Folgemonat Preisänderungen findet
        current["vertraege"] = _contract_snapshot(repo.state(), month)
    repo.put(f"MONTH#{month}", current)
    return current


def _contract_snapshot(state: dict[str, Any], month: str) -> dict[str, Any]:
    income = to_settings(state["settings"]).for_month(next_month(month)).income_total
    return rueckblick.snapshot(state["contracts"], income)


_writer: rueckblick.Writer | None = None


@route("POST", "/api/months/{month}/rueckblick")
def post_rueckblick(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """KI-Rückblick für den Check Up im Abschluss, nur auf Knopfdruck. Wird am Monat gespeichert."""
    global _writer
    month = check_month(params["month"])
    state = repo.state()
    today = date.today()
    view = close_view(state, month, today)
    if view["result"] is None:
        raise HttpError(409, "Erst die Ausgaben eintragen.")
    contracts_now = _contract_snapshot(state, month)
    data = rueckblick.facts(state, view, today=today, contracts_now=contracts_now)
    _writer = _writer or rueckblick.Writer()
    try:
        sentences = _writer.write(data)
    except rueckblick.Unavailable as err:
        raise HttpError(503, str(err)) from err
    current = repo.get(f"MONTH#{month}") or {"month": month}
    current["vertraege"] = contracts_now
    current["rueckblick"] = {"saetze": sentences, "erstellt": today.isoformat()}
    repo.put(f"MONTH#{month}", current)
    return current["rueckblick"]


@route("GET", "/api/months/{month}/close")
def get_close(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return close_view(repo.state(), check_month(params["month"]), date.today())


@route("POST", "/api/check-up")
def post_check_up(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Zwischenstand berechnen und am laufenden Monat speichern."""
    body = parse_body(event)
    if "life_rest" not in body or "fun_rest" not in body:
        raise HttpError(400, "life_rest and fun_rest required")
    today = date.today()
    checkup = {"date": today.isoformat(), "life_rest": body["life_rest"], "fun_rest": body["fun_rest"]}
    view = check_up_view(repo.state(), checkup)
    month = this_month(today)
    current = repo.get(f"MONTH#{month}") or {"month": month}
    current["checkup"] = checkup
    repo.put(f"MONTH#{month}", current)
    return view


@route("GET", "/api/overview")
def get_overview(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return overview_view(repo.state(), date.today())


@route("PUT", "/api/debts/{id}")
def put_debt(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    debt_id = params["id"]
    if not ID_RE.match(debt_id):
        raise HttpError(400, "invalid id")
    body = parse_body(event) | {"id": debt_id}
    if body.get("direction") not in (domain.OWED_TO_US, domain.WE_OWE):
        raise HttpError(400, "direction must be owed_to_us or we_owe")
    if not str(body.get("person", "")).strip():
        raise HttpError(400, "person required")
    if domain.d(body.get("amount", 0)) <= 0:
        raise HttpError(400, "amount must be positive")
    if body.get("date"):
        date.fromisoformat(str(body["date"]))
    repo.put(f"DEBT#{debt_id}", {k: v for k, v in body.items() if v is not None})
    return body


@route("DELETE", "/api/debts/{id}")
def delete_debt(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    repo.delete(f"DEBT#{params['id']}")
    return {"deleted": params["id"]}


@route("GET", "/api/year/{year}")
def get_year(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    if not re.fullmatch(r"\d{4}", params["year"]):
        raise HttpError(400, "year must be YYYY")
    return year_view(repo.state(), params["year"], date.today())


@route("GET", "/api/years")
def get_years(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return review_years(repo.state())


@route("GET", "/api/stats")
def get_stats(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return stats_view(repo.state(), date.today())


@route("GET", "/api/history")
def get_history(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return history_view(repo.state())


@route("POST", "/api/documents")
def post_document(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    body = parse_body(event)
    month = check_month(str(body.get("month", "")))
    filename = str(body.get("filename", ""))
    if not FILENAME_RE.match(filename) or ".." in filename:
        raise HttpError(400, "invalid filename")
    key = f"entgelt/{month}/{filename}"
    url = _s3().generate_presigned_url(
        "put_object",
        Params={"Bucket": os.environ["DOCS_BUCKET"], "Key": key, "ContentType": "application/pdf"},
        ExpiresIn=300,
    )
    return {"key": key, "upload_url": url}


@route("GET", "/api/documents")
def list_documents(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    s3 = _s3()
    bucket = os.environ["DOCS_BUCKET"]
    listing = s3.list_objects_v2(Bucket=bucket, Prefix="entgelt/")
    return [
        {
            "key": obj["Key"],
            "size": obj["Size"],
            "url": s3.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": obj["Key"]}, ExpiresIn=300),
        }
        for obj in listing.get("Contents", [])
    ]


def _pin_context(repo: Repo, event: dict[str, Any]) -> tuple[str, dict[str, Any] | None, str]:
    """Schlüssel, gespeicherter Eintrag und Status der PIN des angemeldeten Kontos."""
    sk = f"PIN#{username(event)}"
    item = repo.get(sk)
    claims = event["requestContext"]["authorizer"]["jwt"]["claims"]
    return sk, item, pin.status(item, int(claims.get("auth_time") or 0))


def _pin_value(value: Any) -> str:
    if not isinstance(value, str) or not pin.PIN_RE.match(value):
        raise HttpError(400, "PIN braucht vier Ziffern")
    return value


def _check_pin(repo: Repo, event: dict[str, Any], value: Any) -> dict[str, Any]:
    sk, item, status = _pin_context(repo, event)
    if status != "an" or item is None:
        return {"ok": status == "aus", "status": status}
    if pin.matches(item, _pin_value(value)):
        if item["tries"]:
            repo.put(sk, item | {"tries": 0})
        return {"ok": True, "status": status}
    tries = int(item["tries"]) + 1
    if tries >= pin.MAX_TRIES:
        repo.put(sk, pin.reset())
        return {"ok": False, "status": "anmelden"}
    repo.put(sk, item | {"tries": tries})
    return {"ok": False, "status": status, "left": pin.MAX_TRIES - tries}


@route("GET", "/api/pin")
def get_pin(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return {"status": _pin_context(repo, event)[2]}


@route("POST", "/api/pin/check")
def post_pin_check(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    return _check_pin(repo, event, parse_body(event).get("pin"))


@route("POST", "/api/pin/forgot")
def post_pin_forgot(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    repo.put(_pin_context(repo, event)[0], pin.reset())
    return {"status": "anmelden"}


@route("PUT", "/api/pin")
def put_pin(repo: Repo, event: dict[str, Any], params: dict[str, str]) -> Any:
    """Festlegen, ändern oder mit pin = null ausschalten. Gibt es schon eine PIN, muss `old` stimmen."""
    body = parse_body(event)
    new = None if body.get("pin") is None else _pin_value(body["pin"])
    sk, _, status = _pin_context(repo, event)
    if status == "anmelden":
        raise HttpError(403, "Bitte neu anmelden")
    if status == "an":
        result = _check_pin(repo, event, body.get("old"))
        if not result["ok"]:
            return result
    repo.put(sk, pin.create(new) if new else {"off": True})
    return {"ok": True, "status": "an" if new else "aus"}


def _s3() -> Any:
    return boto3.client("s3", config=Config(signature_version="s3v4"))


def match(method: str, path: str) -> tuple[Handler, dict[str, str]] | None:
    parts = path.rstrip("/").split("/")
    for (m, pattern), fn in ROUTES.items():
        if m != method:
            continue
        pattern_parts = pattern.split("/")
        if len(pattern_parts) != len(parts):
            continue
        params: dict[str, str] = {}
        for p, actual in zip(pattern_parts, parts, strict=True):
            if p.startswith("{"):
                params[p[1:-1]] = actual
            elif p != actual:
                break
        else:
            return fn, params
    return None


_repo: Repo | None = None


def username(event: dict[str, Any]) -> str:
    """Cognito-Benutzername aus dem geprüften Token (Access-Token: username, ID-Token: cognito:username)."""
    claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
    return str(claims.get("username") or claims.get("cognito:username") or "").lower()


def allowed(event: dict[str, Any]) -> bool:
    """Der Login läuft über den gemeinsamen Quarto-Pool, die Finanzen sieht nur, wer in ALLOWED_USERS steht."""
    users = {u.strip().lower() for u in os.environ.get("ALLOWED_USERS", "").split(",") if u.strip()}
    return username(event) in users


def handler(event: dict[str, Any], context: Any = None, repo: Repo | None = None) -> dict[str, Any]:
    global _repo
    if not allowed(event):
        return response(403, {"error": "forbidden"})
    http = event.get("requestContext", {}).get("http", {})
    # Die gemeinsame App ruft die Finanzen unter /api/finanzen/… auf, die alte Adresse unter /api/…
    path = re.sub(r"^/api/finanzen(?=/)", "/api", event.get("rawPath", ""))
    found = match(http.get("method", ""), path)
    if found is None:
        return response(404, {"error": "not found"})
    fn, params = found
    try:
        if repo is None:
            _repo = _repo or Repo()
            repo = _repo
        return response(200, fn(repo, event, params))
    except HttpError as err:
        return response(err.status, {"error": err.message})
    except (KeyError, ValueError, ArithmeticError) as err:
        return response(400, {"error": f"invalid input: {err}"})
