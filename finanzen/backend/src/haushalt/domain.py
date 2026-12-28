"""Regeln des monatlichen Abschlusses (Fiscal Month Abschluss).

Reine Funktionen ohne AWS-Abhängigkeiten. Beträge sind Decimal in Euro.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
ZERO = Decimal("0")

# Konten, die zur Hohen Kante etc. gehören. "etf" zählt nicht zu "Konten".
INVESTMENT_ACCOUNTS = frozenset({"etf"})


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def d(value: object) -> Decimal:
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


# --------------------------------------------------------------------------- #
# Stammdaten
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class IncomeLine:
    person: str
    kind: str  # "lohn" | "kindergeld" | "elterngeld" | "sonstiges"
    amount: Decimal
    valid_from: str | None = None  # "YYYY-MM", None = schon immer
    valid_to: str | None = None  # "YYYY-MM" einschließlich, None = unbefristet

    def valid_in(self, month: str) -> bool:
        return (self.valid_from is None or self.valid_from <= month) and (
            self.valid_to is None or month <= self.valid_to
        )


@dataclass(frozen=True)
class Contract:
    id: str
    name: str
    who: str
    turnus: int  # Monate: 1, 3, 6, 12
    amount: Decimal | None = None
    percent_of_income: Decimal | None = None
    ends: date | None = None
    kind: str = "fix"  # "fix" | "saving" | "abo"
    active: bool = True  # gekündigte Verträge bleiben sichtbar, zählen aber nicht

    def monthly(self, income_total: Decimal) -> Decimal:
        base = income_total * self.percent_of_income if self.percent_of_income is not None else self.amount or ZERO
        return base / Decimal(self.turnus)


@dataclass(frozen=True)
class Budget:
    valid_from: str  # "YYYY-MM"
    life: Decimal
    fun: Decimal

    @property
    def total(self) -> Decimal:
        return self.life + self.fun


@dataclass(frozen=True)
class SplitRule:
    valid_from: str
    shares: dict[str, Decimal]


@dataclass(frozen=True)
class Settings:
    income: tuple[IncomeLine, ...]
    hohe_kante_months: int = 3
    sonderposten: tuple[tuple[str, Decimal], ...] = ()
    split_rules: tuple[SplitRule, ...] = ()
    goals: tuple[tuple[str, str, Decimal], ...] = ()  # (account, name, amount)

    def for_month(self, month: str) -> Settings:
        """Nur die Einkünfte, die in diesem Monat gelten."""
        return replace(self, income=tuple(i for i in self.income if i.valid_in(month)))

    @property
    def income_total(self) -> Decimal:
        return sum((i.amount for i in self.income), ZERO)

    @property
    def wages(self) -> Decimal:
        return sum((i.amount for i in self.income if i.kind == "lohn"), ZERO)


def valid_for(items: list, month: str):
    """Letzter Eintrag mit valid_from <= month."""
    candidates = sorted((i for i in items if i.valid_from <= month), key=lambda i: i.valid_from)
    return candidates[-1] if candidates else None


# --------------------------------------------------------------------------- #
# Schritt 5: Verträge / Fixkosten
# --------------------------------------------------------------------------- #


def fixed_costs(contracts: list[Contract], income_total: Decimal) -> Decimal:
    return money(sum((c.monthly(income_total) for c in contracts if c.active), ZERO))


def active_abos(contracts: list[Contract]) -> list[Contract]:
    return [c for c in contracts if c.kind == "abo" and c.active]


def ending_soon(contracts: list[Contract], today: date, months: int = 6) -> list[Contract]:
    horizon = add_months(today, months)
    return [c for c in contracts if c.active and c.ends is not None and today <= c.ends <= horizon]


def add_months(day: date, months: int) -> date:
    month_index = day.month - 1 + months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last))


# --------------------------------------------------------------------------- #
# Schritt 4: Budgets kalkulieren
# --------------------------------------------------------------------------- #


def budget_limit(settings: Settings, contracts: list[Contract]) -> Decimal:
    """Grenze für LIFE + FUN: Einkommen minus Fixkosten."""
    return money(settings.income_total - fixed_costs(contracts, settings.income_total))


@dataclass(frozen=True)
class CutOption:
    key: str
    label: str
    life: Decimal
    fun: Decimal


def cut_options(budget: Budget, limit: Decimal, step: int = 10) -> list[CutOption]:
    """Kürzungsvarianten, wenn LIFE + FUN über der Grenze liegen."""
    if budget.total <= limit:
        return []
    step_d = Decimal(step)
    target = (limit / step_d).to_integral_value(rounding=ROUND_DOWN) * step_d
    life_prop = (budget.life * target / budget.total / step_d).to_integral_value(rounding=ROUND_HALF_UP) * step_d
    return [
        CutOption("proportional", "beide anteilig kürzen", life_prop, target - life_prop),
        CutOption("fun", "nur FUN kürzen", budget.life, target - budget.life),
        CutOption("life", "nur LIFE kürzen", target - budget.fun, budget.fun),
    ]


# --------------------------------------------------------------------------- #
# Schritt 1 + 2: Budgetüberschüsse
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class BudgetResult:
    life_rest: Decimal
    fun_rest: Decimal
    bilanz: Decimal
    transfers: dict[str, Decimal]


def budget_result(
    budget: Budget,
    life_spent: Decimal,
    fun_spent: Decimal,
    rule: SplitRule | None,
    budget_total: Decimal | None = None,
) -> BudgetResult:
    total = budget_total if budget_total is not None else budget.total
    bilanz = money(total - life_spent - fun_spent)
    transfers: dict[str, Decimal] = {}
    if bilanz > ZERO and rule is not None:
        # Bei Minus wird nichts überwiesen, es geht nur um Überschüsse.
        transfers = {acc: money(bilanz * share) for acc, share in rule.shares.items() if share}
    return BudgetResult(
        life_rest=money(budget.life - life_spent),
        fun_rest=money(budget.fun - fun_spent),
        bilanz=bilanz,
        transfers=transfers,
    )


# --------------------------------------------------------------------------- #
# Schritt 3 + 6: Spareinlagen, Hohe Kante / ETF
# --------------------------------------------------------------------------- #


def hohe_kante_soll(settings: Settings) -> Decimal:
    extra = sum((amount for _, amount in settings.sonderposten), ZERO)
    return money(settings.hohe_kante_months * settings.wages + extra)


@dataclass(frozen=True)
class Goal:
    account: str
    name: str
    soll: Decimal
    haben: Decimal
    ahead: Decimal = ZERO  # fehlt noch in wichtigeren Zielen desselben Kontos

    @property
    def missing(self) -> Decimal:
        return money(max(self.soll - self.haben, ZERO))

    @property
    def surplus(self) -> Decimal:
        return money(max(self.haben - self.soll, ZERO))


def goals(settings: Settings, balances: dict[str, Decimal]) -> list[Goal]:
    """Hohe Kante und alle Sparziele. Jeder Kontostand füllt seine Ziele in der Reihenfolge der Einstellungen."""
    result = [Goal("hohe_kante", "Hohe Kante", hohe_kante_soll(settings), balances.get("hohe_kante", ZERO))]
    rest = {account: max(amount, ZERO) for account, amount in balances.items()}
    ahead: dict[str, Decimal] = {}
    for account, name, amount in settings.goals:
        if account == "hohe_kante":
            continue
        haben = min(rest.get(account, ZERO), amount)
        rest[account] = rest.get(account, ZERO) - haben
        goal = Goal(account, name, amount, haben, ahead.get(account, ZERO))
        ahead[account] = goal.ahead + goal.missing
        result.append(goal)
    return result


def etf_transfer(settings: Settings, balances: dict[str, Decimal]) -> Decimal:
    """Ist die Hohe Kante voll, geht alles über dem Soll auf den ETF."""
    return goals(settings, balances)[0].surplus


# --------------------------------------------------------------------------- #
# Schritt 8: Delta Log
# --------------------------------------------------------------------------- #


@dataclass
class DeltaRow:
    period: str
    balances: dict[str, Decimal]
    deltas: dict[str, Decimal] = field(default_factory=dict)

    @property
    def konten(self) -> Decimal:
        return sum((v for k, v in self.balances.items() if k not in INVESTMENT_ACCOUNTS), ZERO)

    @property
    def alles(self) -> Decimal:
        return sum(self.balances.values(), ZERO)


def delta_log(history: dict[str, dict[str, Decimal]], granularity: str = "month") -> list[DeltaRow]:
    """Kontostände je Monat → Zeilen mit Deltas zum Vorzeitraum.

    granularity: "month", "quarter" oder "year" (Wert am Periodenende).
    Konten, die es im Vorzeitraum noch nicht gab, bekommen kein Delta.
    """
    periods: dict[str, dict[str, Decimal]] = {}
    for month in sorted(history):
        periods[_period(month, granularity)] = history[month]
    rows: list[DeltaRow] = []
    previous: DeltaRow | None = None
    for period, balances in periods.items():
        row = DeltaRow(period, dict(balances))
        if previous is not None:
            row.deltas = {k: money(v - previous.balances[k]) for k, v in balances.items() if k in previous.balances}
            common = [k for k in balances if k in previous.balances]
            row.deltas["konten"] = money(
                sum((balances[k] - previous.balances[k] for k in common if k not in INVESTMENT_ACCOUNTS), ZERO)
            )
            row.deltas["alles"] = money(sum((balances[k] - previous.balances[k] for k in common), ZERO))
        rows.append(row)
        previous = row
    return rows


def _period(month: str, granularity: str) -> str:
    year, mon = month.split("-")
    if granularity == "year":
        return year
    if granularity == "quarter":
        return f"{year}-Q{(int(mon) - 1) // 3 + 1}"
    return month


# --------------------------------------------------------------------------- #
# Schritt 9: Check Up
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class CheckUpLine:
    name: str
    budget: Decimal
    rest: Decimal
    per_day: Decimal
    share_left: Decimal  # Anteil Budget übrig
    on_track: bool


@dataclass(frozen=True)
class CheckUp:
    days_left: int
    month_share_left: Decimal
    lines: list[CheckUpLine]


def check_up(budget: Budget, life_rest: Decimal, fun_rest: Decimal, today: date) -> CheckUp:
    """Zwischenstand: reicht der Rest für den Rest des Monats?

    Anders als die Sheet (DAYS360) mit echten Kalendertagen; heute zählt mit.
    """
    days_in_month = calendar.monthrange(today.year, today.month)[1]
    days_left = days_in_month - today.day + 1
    month_share = (Decimal(days_left) / Decimal(days_in_month)).quantize(Decimal("0.0001"))

    def line(name: str, amount: Decimal, rest: Decimal) -> CheckUpLine:
        share = (rest / amount).quantize(Decimal("0.0001")) if amount else ZERO
        return CheckUpLine(name, amount, money(rest), money(rest / days_left), share, share >= month_share)

    return CheckUp(
        days_left=days_left,
        month_share_left=month_share,
        lines=[
            line("LIFE", budget.life, life_rest),
            line("FUN", budget.fun, fun_rest),
            line("Total", budget.total, life_rest + fun_rest),
        ],
    )


def averages(spent: dict[str, tuple[Decimal, Decimal]], year: str) -> tuple[Decimal, Decimal]:
    """Durchschnitt LIFE/FUN über die Monate eines Jahres mit Werten."""
    rows = [v for k, v in spent.items() if k.startswith(year)]
    if not rows:
        return ZERO, ZERO
    n = Decimal(len(rows))
    return money(sum((r[0] for r in rows), ZERO) / n), money(sum((r[1] for r in rows), ZERO) / n)


# --------------------------------------------------------------------------- #
# Außenstände
# --------------------------------------------------------------------------- #

OWED_TO_US = "owed_to_us"
WE_OWE = "we_owe"


@dataclass(frozen=True)
class DebtSummary:
    owed_to_us: Decimal
    we_owe: Decimal

    @property
    def net(self) -> Decimal:
        return money(self.owed_to_us - self.we_owe)


def debt_summary(debts: list[tuple[str, Decimal, bool]]) -> DebtSummary:
    """debts: (Richtung, Betrag, beglichen)."""
    open_ = [(direction, amount) for direction, amount, settled in debts if not settled]
    return DebtSummary(
        owed_to_us=money(sum((a for d, a in open_ if d == OWED_TO_US), ZERO)),
        we_owe=money(sum((a for d, a in open_ if d == WE_OWE), ZERO)),
    )


# --------------------------------------------------------------------------- #
# Prognose: wann ist ein Sparziel voll?
# --------------------------------------------------------------------------- #


def month_add(month: str, n: int) -> str:
    year, mon = (int(x) for x in month.split("-"))
    index = year * 12 + mon - 1 + n
    return f"{index // 12}-{index % 12 + 1:02d}"


def monthly_rate(history: dict[str, dict[str, Decimal]], account: str, upto: str, lookback: int = 6) -> Decimal | None:
    """Durchschnittlicher Zuwachs pro Monat über die letzten `lookback` Monate mit Kontostand."""
    months = sorted(m for m, b in history.items() if m <= upto and account in b)[-(lookback + 1) :]
    if len(months) < 2:
        return None
    first, last = months[0], months[-1]
    span = (int(last[:4]) * 12 + int(last[5:])) - (int(first[:4]) * 12 + int(first[5:]))
    return money((history[last][account] - history[first][account]) / Decimal(span))


def goal_eta(missing: Decimal, rate: Decimal | None, from_month: str) -> str | None:
    """Monat, in dem das Ziel bei gleichbleibendem Tempo erreicht ist. None ohne positiven Zuwachs."""
    if missing <= 0:
        return from_month
    if rate is None or rate <= 0:
        return None
    months = int((missing / rate).to_integral_value(rounding=ROUND_CEILING))
    return month_add(from_month, months)


# --------------------------------------------------------------------------- #
# Statistik
# --------------------------------------------------------------------------- #

CATEGORIES = ("Wohnen", "Kinder", "Versicherungen", "Mobilität & Handy", "Abos", "Sparraten", "Sonstiges")
_KEYWORDS = (
    ("Wohnen", ("miete", "strom", "internet", "gez", "rundfunk", "gas", "wasser")),
    ("Versicherungen", ("versicherung", "haftpflicht", "hausrat", "unfall", "berufsunf")),
    ("Mobilität & Handy", ("ticket", "o2", "mobil", "handy", "adac", "auto", "bahn")),
    ("Kinder", ("kita", "kinder", "schule", "windel")),
)


def category_of(contract: Contract, explicit: str | None = None) -> str:
    if explicit:
        return explicit
    if contract.kind == "abo":
        return "Abos"
    if contract.kind == "saving":
        return "Sparraten"
    name = contract.name.lower()
    for category, words in _KEYWORDS:
        if any(w in name for w in words):
            return category
    return "Sonstiges"


@dataclass(frozen=True)
class Accuracy:
    name: str
    months: int
    in_budget: int
    avg_rest: Decimal  # positiv = im Schnitt Luft, negativ = im Schnitt drüber


def budget_accuracy(rows: list[tuple[str, Decimal, Decimal, Decimal, Decimal]]) -> list[Accuracy]:
    """rows: (Monat, LIFE-Budget, LIFE-Ausgaben, FUN-Budget, FUN-Ausgaben)."""
    result = []
    for name, b_idx, s_idx in (("LIFE", 1, 2), ("FUN", 3, 4)):
        rests = [r[b_idx] - r[s_idx] for r in rows]
        n = len(rests)
        result.append(
            Accuracy(
                name,
                n,
                sum(1 for x in rests if x >= 0),
                money(sum(rests, ZERO) / Decimal(n)) if n else ZERO,
            )
        )
    return result


def shift_suggestion(accuracy: list[Accuracy], step: int = 10) -> tuple[str, str, Decimal] | None:
    """Wenn ein Budget im Schnitt Luft hat und das andere drüber liegt: (von, nach, Betrag)."""
    life, fun = accuracy
    for give, take in ((life, fun), (fun, life)):
        if give.avg_rest > 0 and take.avg_rest < 0:
            amount = min(give.avg_rest, -take.avg_rest)
            rounded = (amount / step).to_integral_value(rounding=ROUND_DOWN) * step
            if rounded > 0:
                return give.name, take.name, rounded
    return None
