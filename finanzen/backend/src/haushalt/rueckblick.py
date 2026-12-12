"""KI-Rückblick im Abschluss-Schritt „Check Up“: Fakten rechnen, Sätze vom Assistenten holen.

Alle Zahlen und Vergleiche rechnet diese Lambda selbst aus. Der Assistent (Lambda „quarto-assistent“, Claude
Haiku über Amazon Bedrock in der EU) formuliert daraus nur drei bis fünf Sätze. Aufgerufen wird nur auf
Knopfdruck, das Ergebnis steht danach am Monat (rueckblick) und kostet beim erneuten Öffnen nichts.

Damit „Vertrag X ist teurer geworden“ möglich ist, merkt sich jeder Monat beim Abhaken von „Verträge aktualisieren“
und beim Rückblick die Monatsbeträge aller aktiven Verträge (vertraege). Verglichen wird mit dem Vormonat.
"""

from __future__ import annotations

import json
import os
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from haushalt import domain
from haushalt.repo import balances_of, to_contract

FUNCTION = os.environ.get("ASSISTENT_FUNCTION", "quarto-assistent")
MONTHS = ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November",
          "Dezember")  # fmt: skip
ACCOUNTS = {
    "etf": "ETF",
    "giro": "Giro",
    "urlaub": "Urlaub",
    "hohe_kante": "Hohe Kante",
    "quatschgeld": "Quatschgeld",
    "elternzeit": "Elternzeit",
    "rosa": "Rosa",
}
# Wie weit voraus ein Vertragsende erwähnt wird
ENDING_WEEKS = 12

ERRORS = {
    "budget": "Das KI-Budget für diesen Monat ist aufgebraucht, ab dem Monatsersten geht es wieder.",
    "zugang": "Claude ist in Amazon Bedrock noch nicht freigeschaltet.",
}


class Unavailable(Exception):
    """Der Assistent hat keinen Rückblick geliefert. Die Nachricht ist für die App gedacht."""


def label(month: str) -> str:
    return f"{MONTHS[int(month[5:]) - 1]} {month[:4]}"


def snapshot(contracts: list[dict[str, Any]], income_total: Decimal) -> dict[str, dict[str, Any]]:
    """Monatsbetrag je aktivem Vertrag, damit der nächste Monat Änderungen erkennt."""
    out = {}
    for raw in contracts:
        contract = to_contract(raw)
        if contract.active:
            out[contract.id] = {"name": contract.name, "monthly": domain.money(contract.monthly(income_total))}
    return out


def _num(value: Any) -> Any:
    """Decimal → int/float, damit das JSON für den Assistenten schlicht bleibt."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: _num(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_num(v) for v in value]
    return value


def _contract_changes(before: dict[str, Any], now: dict[str, Any]) -> list[dict[str, Any]]:
    changes = []
    for cid, item in now.items():
        old = before.get(cid)
        if old is None:
            changes.append({"vertrag": item["name"], "neu": True, "jetzt_pro_monat": item["monthly"]})
        elif domain.d(old["monthly"]) != domain.d(item["monthly"]):
            changes.append(
                {
                    "vertrag": item["name"],
                    "vorher_pro_monat": domain.d(old["monthly"]),
                    "jetzt_pro_monat": item["monthly"],
                    "differenz": domain.money(domain.d(item["monthly"]) - domain.d(old["monthly"])),
                }
            )
    for cid, old in before.items():
        if cid not in now:
            changes.append({"vertrag": old["name"], "weggefallen": True, "vorher_pro_monat": domain.d(old["monthly"])})
    return changes


def _previous(month: str) -> str:
    return domain.month_add(month, -1)


def _spending(state: dict[str, Any], view: dict[str, Any], month: str) -> dict[str, Any]:
    record = state["months"][month]
    prev = state["months"].get(_previous(month), {})
    r, b = view["result"], view["budget"]
    out: dict[str, Any] = {
        "life": domain.d(record["life_spent"]),
        "life_budget": b["life"],
        "fun": domain.d(record["fun_spent"]),
        "fun_budget": b["fun"],
        "bilanz": r["bilanz"],
        "ueberwiesen": {ACCOUNTS.get(k, k): v for k, v in r["transfers"].items() if v},
    }
    if prev.get("life_spent") is not None and prev.get("fun_spent") is not None:
        out["vormonat"] = {"life": domain.d(prev["life_spent"]), "fun": domain.d(prev["fun_spent"])}
    earlier = [
        (domain.d(m["life_spent"]), domain.d(m["fun_spent"]))
        for k, m in sorted(state["months"].items())
        if k < month and m.get("life_spent") is not None and m.get("fun_spent") is not None
    ][-6:]
    if len(earlier) >= 3:
        n = Decimal(len(earlier))
        out[f"schnitt_letzte_{len(earlier)}_monate"] = {
            "life": domain.money(sum((e[0] for e in earlier), domain.ZERO) / n),
            "fun": domain.money(sum((e[1] for e in earlier), domain.ZERO) / n),
        }
    return out


def _fixed(state: dict[str, Any], view: dict[str, Any], contracts_now: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"jetzt_pro_monat": view["fixed_costs"], "einkommen": view["income_total"]}
    before = state["months"].get(_previous(view["month"]), {}).get("vertraege")
    if before:
        old_total = domain.money(sum((domain.d(v["monthly"]) for v in before.values()), domain.ZERO))
        out["vormonat_pro_monat"] = old_total
        if old_total:
            out["veraenderung_prozent"] = round(float((view["fixed_costs"] - old_total) / old_total * 100), 1)
        out["aenderungen"] = _contract_changes(before, contracts_now)
    return out


def _ending(state: dict[str, Any], today: date) -> list[dict[str, Any]]:
    out = []
    for raw in state["contracts"]:
        contract = to_contract(raw)
        if contract.active and contract.ends and today <= contract.ends <= today + timedelta(weeks=ENDING_WEEKS):
            weeks = (contract.ends - today).days // 7
            out.append({"vertrag": contract.name, "endet_am": contract.ends.isoformat(), "in_wochen": weeks})
    return out


def _wealth(state: dict[str, Any], view: dict[str, Any]) -> dict[str, Any]:
    delta = view["delta"]
    out: dict[str, Any] = {"stand": delta["alles"], "veraenderung": delta["deltas"].get("alles")}
    history = {m: balances_of(r) for m, r in state["months"].items() if r.get("balances") and m < view["month"]}
    rows = domain.delta_log(history)
    if rows and rows[-1].deltas.get("alles") is not None:
        out["veraenderung_vormonat"] = rows[-1].deltas["alles"]
    return out


def facts(state: dict[str, Any], view: dict[str, Any], *, today: date, contracts_now: dict[str, Any]) -> dict[str, Any]:
    """Alles, was der Rückblick braucht, fertig gerechnet. view ist die Abschluss-Sicht des Monats."""
    month = view["month"]
    out: dict[str, Any] = {"monat": label(month)}
    if view["result"] and view["budget"]:
        out["ausgaben"] = _spending(state, view, month)
    out["fixkosten"] = _fixed(state, view, contracts_now)
    cancelled = [a["name"] for a in view["abos"] if a.get("check") == "cancelled"]
    if cancelled:
        out["abos_gekuendigt"] = cancelled
    ending = _ending(state, today)
    if ending:
        out["vertraege_enden_bald"] = ending
    if view["delta"]:
        out["vermoegen"] = _wealth(state, view)
    out["sparziele"] = [
        {"ziel": g["name"], "fehlt": g["missing"], **({"voll_ab": label(g["eta"])} if g.get("eta") else {})}
        for g in view["goals"]
    ]
    if view["planned_budget"]:
        out["budget_naechster_monat"] = {
            "monat": label(view["planned_for"]),
            "life": view["planned_budget"]["life"],
            "fun": view["planned_budget"]["fun"],
            "grenze": view["limit"],
        }
    return _num(out)


class Writer:
    """Ruft den Assistenten direkt auf (lambda:InvokeFunction). In Tests austauschbar."""

    def __init__(self, client: Any | None = None) -> None:
        self._client = client

    @property
    def client(self) -> Any:
        if self._client is None:
            import boto3  # noqa: PLC0415 - nur laden, wenn wirklich gefragt wird
            from botocore.config import Config  # noqa: PLC0415

            # Unter dem 30-Sekunden-Limit des HTTP API bleiben
            config = Config(connect_timeout=2, read_timeout=24, retries={"max_attempts": 1})
            self._client = boto3.client("lambda", config=config)
        return self._client

    def write(self, data: dict[str, Any]) -> list[str]:
        payload = json.dumps({"aktion": "rueckblick", "fakten": data}, ensure_ascii=False)
        try:
            res = self.client.invoke(FunctionName=FUNCTION, Payload=payload.encode())
            answer = json.loads(res["Payload"].read() or b"{}")
        except Exception as err:
            print(f"Assistent nicht erreichbar: {type(err).__name__}: {err}")
            raise Unavailable("Der Rückblick hat gerade nicht geklappt. Bitte später nochmal versuchen.") from err
        sentences = answer.get("saetze") if isinstance(answer, dict) and not res.get("FunctionError") else None
        if not isinstance(sentences, list) or not sentences:
            reason = answer.get("error") if isinstance(answer, dict) else None
            print(f"Kein Rückblick vom Assistenten: {reason or answer}")
            raise Unavailable(ERRORS.get(str(reason), "Der Rückblick hat gerade nicht geklappt. Bitte später nochmal."))
        return [str(s) for s in sentences][:5]
