from datetime import date
from decimal import Decimal as D

from haushalt import domain as dm


def settings(**kw):
    base = {
        "income": (
            dm.IncomeLine("A", "lohn", D("3000")),
            dm.IncomeLine("B", "lohn", D("2000")),
            dm.IncomeLine("A", "kindergeld", D("250")),
        ),
        "hohe_kante_months": 3,
        "sonderposten": (("Nachzahlung", D("500")),),
        "split_rules": (
            dm.SplitRule("2026-01", {"hohe_kante": D("0.5"), "urlaub": D("0.5")}),
            dm.SplitRule("2026-07", {"urlaub": D("0.8"), "quatschgeld": D("0.2")}),
        ),
        "goals": (("quatschgeld", "Akku", D("1000")),),
    }
    return dm.Settings(**(base | kw))


def test_income_and_wages():
    s = settings()
    assert s.income_total == D("5250")
    assert s.wages == D("5000")


def test_contract_monthly_turnus_and_percent():
    yearly = dm.Contract("a", "Versicherung", "Alle", 12, amount=D("120"))
    quarterly = dm.Contract("b", "GEZ", "Alle", 3, amount=D("55.08"))
    pct = dm.Contract("c", "Urlaub", "Alle", 1, percent_of_income=D("0.03"), kind="saving")
    assert yearly.monthly(D("5250")) == D("10")
    assert quarterly.monthly(D("5250")) == D("18.36")
    assert pct.monthly(D("5250")) == D("157.50")


def test_contract_without_amount_is_zero():
    assert dm.Contract("x", "Prime", "Alle", 1).monthly(D("1000")) == 0


def test_budget_limit():
    contracts = [
        dm.Contract("miete", "Miete", "Alle", 1, amount=D("1500")),
        dm.Contract("sparen", "Urlaub", "Alle", 1, percent_of_income=D("0.02")),
    ]
    # 5250 - 1500 - 105
    assert dm.budget_limit(settings(), contracts) == D("3645.00")


def test_cut_options_none_when_under_limit():
    assert dm.cut_options(dm.Budget("2026-01", D("1000"), D("500")), D("1600")) == []


def test_cut_options_three_variants_hit_target():
    budget = dm.Budget("2026-12", D("1595"), D("1150"))
    options = {o.key: o for o in dm.cut_options(budget, D("2601.18"))}
    assert (options["proportional"].life, options["proportional"].fun) == (D("1510"), D("1090"))
    assert (options["fun"].life, options["fun"].fun) == (D("1595"), D("1005"))
    assert (options["life"].life, options["life"].fun) == (D("1450"), D("1150"))
    assert all(o.life + o.fun == D("2600") for o in options.values())


def test_surplus_split_by_rule_valid_for_month():
    s = settings()
    budget = dm.Budget("2026-01", D("1500"), D("1000"))
    rule = dm.valid_for(list(s.split_rules), "2026-08")
    result = dm.budget_result(budget, D("1400"), D("900"), rule)
    assert result.bilanz == D("200.00")
    assert result.transfers == {"urlaub": D("160.00"), "quatschgeld": D("40.00")}
    assert (result.life_rest, result.fun_rest) == (D("100.00"), D("100.00"))


def test_no_transfers_on_minus():
    budget = dm.Budget("2026-01", D("1500"), D("1000"))
    rule = dm.SplitRule("2026-01", {"urlaub": D("1")})
    result = dm.budget_result(budget, D("1400"), D("1130"), rule)
    assert result.bilanz == D("-30.00")
    assert result.transfers == {}


def test_budget_total_override():
    budget = dm.Budget("2026-01", D("1500"), D("1000"))
    result = dm.budget_result(budget, D("1000"), D("1000"), None, D("2600"))
    assert result.bilanz == D("600.00")
    assert result.transfers == {}


def test_valid_for_none_before_first():
    assert dm.valid_for([dm.Budget("2026-05", D("1"), D("1"))], "2026-04") is None


def test_hohe_kante_goals_and_etf():
    s = settings()
    assert dm.hohe_kante_soll(s) == D("15500.00")
    gs = dm.goals(s, {"hohe_kante": D("14000"), "quatschgeld": D("400")})
    assert [(g.name, g.missing) for g in gs] == [("Hohe Kante", D("1500.00")), ("Akku", D("600.00"))]
    assert dm.etf_transfer(s, {"hohe_kante": D("14000")}) == 0
    assert dm.etf_transfer(s, {"hohe_kante": D("16000")}) == D("500.00")


def test_balance_fills_goals_in_order():
    thule, wasch = ("quatschgeld", "Thule", D("300")), ("quatschgeld", "Waschmaschine", D("600"))
    japan = ("urlaub", "Japan", D("6000"))

    def filled(goals, **balances):
        return [(g.name, g.haben, g.missing, g.ahead) for g in dm.goals(settings(goals=goals), balances)[1:]]

    # 500 € auf Quatschgeld: Thule voll, der Rest geht in die Waschmaschine; Urlaub zählt für sich
    assert filled((thule, japan, wasch), quatschgeld=D("500"), urlaub=D("100")) == [
        ("Thule", 300, 0, 0),
        ("Japan", 100, 5900, 0),
        ("Waschmaschine", 200, 400, 0),
    ]
    assert filled((wasch, thule), quatschgeld=D("500")) == [("Waschmaschine", 500, 100, 0), ("Thule", 0, 300, 100)]
    assert filled((thule,), quatschgeld=D("-50")) == [("Thule", 0, 300, 0)]
    assert filled((thule,), quatschgeld=D("900")) == [("Thule", 300, 0, 0)]


def test_ending_soon():
    soon = dm.Contract("a", "A", "Alle", 1, amount=D("1"), ends=date(2027, 1, 1))
    later = dm.Contract("b", "B", "Alle", 1, amount=D("1"), ends=date(2028, 1, 1))
    past = dm.Contract("c", "C", "Alle", 1, amount=D("1"), ends=date(2026, 1, 1))
    assert dm.ending_soon([soon, later, past], date(2026, 12, 1)) == [soon]


def test_add_months_clamps_day():
    assert dm.add_months(date(2026, 8, 31), 6) == date(2027, 2, 28)


def test_delta_log_monthly_with_new_account():
    history = {
        "2026-10": {"etf": D("1000"), "giro": D("500")},
        "2026-11": {"etf": D("900"), "giro": D("600"), "elternzeit": D("880")},
    }
    rows = dm.delta_log(history)
    assert rows[0].deltas == {}
    nov = rows[1]
    assert nov.deltas["etf"] == D("-100.00")
    assert "elternzeit" not in nov.deltas
    assert nov.deltas["konten"] == D("100.00")
    assert nov.deltas["alles"] == D("0.00")
    assert nov.konten == D("1480")
    assert nov.alles == D("2380")


def test_delta_log_quarter_and_year_take_period_end():
    history = {
        "2026-01": {"etf": D("1")},
        "2026-03": {"etf": D("3")},
        "2026-04": {"etf": D("4")},
        "2027-02": {"etf": D("10")},
    }
    assert [r.period for r in dm.delta_log(history, "quarter")] == ["2026-Q1", "2026-Q2", "2027-Q1"]
    years = dm.delta_log(history, "year")
    assert [(r.period, r.balances["etf"]) for r in years] == [("2026", D("4")), ("2027", D("10"))]
    assert years[1].deltas["etf"] == D("6.00")


def test_check_up_mid_month():
    budget = dm.Budget("2026-12", D("1600"), D("1000"))
    result = dm.check_up(budget, D("900"), D("300"), date(2026, 12, 16))
    assert result.days_left == 16
    life, fun, total = result.lines
    assert life.per_day == D("56.25")
    assert life.on_track is True
    assert fun.on_track is False
    assert total.rest == D("1200.00")


def test_check_up_zero_budget():
    result = dm.check_up(dm.Budget("x", D("0"), D("0")), D("0"), D("0"), date(2026, 2, 28))
    assert result.days_left == 1
    assert result.lines[0].share_left == 0


def test_averages():
    spent = {"2026-01": (D("100"), D("50")), "2026-02": (D("200"), D("150")), "2025-12": (D("999"), D("999"))}
    assert dm.averages(spent, "2026") == (D("150.00"), D("100.00"))
    assert dm.averages(spent, "2024") == (0, 0)


def test_income_validity_per_month():
    s = settings(
        income=(
            dm.IncomeLine("A", "lohn", D("3000"), None, "2027-03"),
            dm.IncomeLine("A", "elterngeld", D("1800"), "2027-04", "2028-03"),
            dm.IncomeLine("B", "lohn", D("2000")),
        )
    )
    assert s.for_month("2027-03").income_total == D("5000")
    assert s.for_month("2027-04").income_total == D("3800")
    assert s.for_month("2027-04").wages == D("2000")
    assert s.for_month("2028-04").income_total == D("2000")


def test_debt_summary_both_directions():
    summary = dm.debt_summary(
        [(dm.OWED_TO_US, D("200"), False), (dm.WE_OWE, D("50"), False), (dm.OWED_TO_US, D("999"), True)]
    )
    assert (summary.owed_to_us, summary.we_owe, summary.net) == (D("200.00"), D("50.00"), D("150.00"))


def test_goal_forecast():
    history = {"2026-08": {"q": D(100)}, "2026-09": {"q": D(150)}, "2026-11": {"q": D(300)}}
    assert dm.month_add("2026-11", 3) == "2027-02"
    assert dm.month_add("2026-01", -1) == "2025-12"
    assert dm.monthly_rate(history, "q", "2026-11") == D("66.67")
    assert dm.monthly_rate(history, "q", "2026-08") is None
    assert dm.monthly_rate(history, "x", "2026-11") is None
    assert dm.goal_eta(D(700), D("66.67"), "2026-11") == "2027-10"
    assert dm.goal_eta(D(0), None, "2026-11") == "2026-11"
    assert dm.goal_eta(D(10), D(-5), "2026-11") is None
    assert dm.goal_eta(D(10), None, "2026-11") is None


def test_categories():
    def c(name, kind="fix"):
        return dm.Contract(id=name, name=name, who="Alle", turnus=1, amount=D(10), kind=kind)

    assert dm.category_of(c("Netflix", "abo")) == "Abos"
    assert dm.category_of(c("Elternzeit", "saving")) == "Sparraten"
    assert dm.category_of(c("Miete")) == "Wohnen"
    assert dm.category_of(c("Haftpflichtversicherung")) == "Versicherungen"
    assert dm.category_of(c("Deutschlandticket")) == "Mobilität & Handy"
    assert dm.category_of(c("Kita Essen")) == "Kinder"
    assert dm.category_of(c("Spende")) == "Sonstiges"
    assert dm.category_of(c("Spende"), "Kinder") == "Kinder"


def test_budget_accuracy_and_shift():
    rows = [
        ("2026-09", D(1600), D(1500), D(1100), D(1150)),
        ("2026-10", D(1600), D(1450), D(1100), D(1200)),
    ]
    life, fun = dm.budget_accuracy(rows)
    assert (life.months, life.in_budget, life.avg_rest) == (2, 2, D("125.00"))
    assert (fun.in_budget, fun.avg_rest) == (0, D("-75.00"))
    assert dm.shift_suggestion([life, fun]) == ("LIFE", "FUN", D(70))
    assert dm.shift_suggestion(dm.budget_accuracy([])) is None
    assert dm.shift_suggestion([fun, life]) == ("LIFE", "FUN", D(70))
