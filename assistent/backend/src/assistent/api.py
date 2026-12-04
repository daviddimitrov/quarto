"""Lambda-Handler für das HTTP API (Payload-Format 2.0), Routen unter /api/assistent.

- POST /api/assistent/plan  (Cognito) Satz oder Aufnahme ("audio", siehe sprache.py) + Stand der App
  -> Antwort und Aktionen zum Bestätigen, bei einer Aufnahme auch der erkannte Text
- POST /api/assistent/quick (Siri-Schlüssel) Satz -> wird über die bestehenden Kurzbefehle ausgeführt
- direkter Aufruf {"aktion": "kategorie", …} von der Einkauf-Lambda, siehe kategorie.py
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal
from typing import Any

from assistent import kategorie, plan, siri, sprache
from assistent.budget import BERLIN, Budget
from assistent.claude import Claude, Failed, NoAccess

PREFIX = "/api/assistent"
NO_ACCESS = "Der Assistent ist in Bedrock noch nicht freigeschaltet."
EMPTY = "Das Monatsbudget des Assistenten ist aufgebraucht. Ab dem Ersten geht es wieder."
FAILED = "Der Assistent ist gerade nicht erreichbar. Versuch es gleich noch mal."
NOT_HEARD = "Ich habe nichts verstanden. Sag es noch mal oder tipp es ein."
NO_SPEECH = "Die Spracherkennung ist gerade nicht erreichbar. Tipp es bitte ein."


class Deps:
    """Alles mit Außenwirkung, in Tests austauschbar."""

    def __init__(
        self,
        claude: Claude | None = None,
        budget: Budget | None = None,
        keys: siri.KeyCheck | None = None,
        sender: siri.Send | None = None,
        transcribe: Callable[[bytes], str] | None = None,
    ) -> None:
        self.claude = claude or Claude()
        self.budget = budget or Budget()
        self.keys = keys or siri.KeyCheck()
        self.sender = sender or siri.send
        self.transcribe = transcribe or sprache.transcribe


def response(status: int, body: Any) -> dict[str, Any]:
    headers = {"content-type": "application/json", "cache-control": "no-store"}
    return {"statusCode": status, "headers": headers, "body": json.dumps(body, ensure_ascii=False)}


def text_response(status: int, text: str) -> dict[str, Any]:
    return {"statusCode": status, "headers": {"content-type": "text/plain; charset=utf-8"}, "body": text}


def parse_body(event: dict[str, Any]) -> dict[str, Any] | None:
    raw = event.get("body") or "{}"
    try:
        text = base64.b64decode(raw).decode() if event.get("isBase64Encoded") else raw
        body = json.loads(text, parse_float=Decimal)
    except (ValueError, UnicodeDecodeError):
        return None
    return body if isinstance(body, dict) else None


def budget_info(budget: Budget, spent: Decimal) -> dict[str, float]:
    return {"verbraucht": float(round(spent, 4)), "grenze": float(budget.limit)}


class Reject(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status, self.message = status, message


def input_text(body: dict[str, Any], deps: Deps) -> str:
    """Getippter Satz oder Aufnahme -> Text. Transcribe kostet auch, wenn nichts verstanden wurde."""
    if "audio" not in body:
        text = " ".join(str(body.get("text") or "").split())[: plan.MAX_TEXT]
        if not text:
            raise Reject(400, "Ich habe nichts verstanden.")
        return text
    try:
        pcm = sprache.decode(body.get("audio"))
        text = deps.transcribe(pcm)
    except sprache.BadAudio as err:
        raise Reject(400, NOT_HEARD) from err
    except sprache.Failed as err:
        raise Reject(502, NO_SPEECH) from err
    deps.budget.add(sprache.cost_of(pcm))
    if not text:
        raise Reject(400, NOT_HEARD)
    return text[: plan.MAX_TEXT]


def ask_plan(text: str, body: dict[str, Any], deps: Deps) -> dict[str, Any]:
    today = datetime.now(BERLIN).date()
    context = plan.context_from(body)
    try:
        answer = deps.claude.ask(plan.SYSTEM, plan.user_message(text, context, today), plan.SCHEMA)
    except NoAccess as err:
        # Mit dem Grund von Bedrock, damit man ohne Logs sieht, was fehlt
        raise Reject(503, f"{NO_ACCESS} ({err})" if str(err) else NO_ACCESS) from err
    except Failed as err:
        raise Reject(502, f"{FAILED} ({err})" if str(err) else FAILED) from err
    spent = deps.budget.add(answer.cost)
    if answer.data is None:
        result = {"antwort": "Dabei kann ich nicht helfen.", "aktionen": []}
    else:
        actions = plan.check(plan.resolve(answer.data.get("aktionen"), context), context, today)
        reply = " ".join(str(answer.data.get("antwort") or "").split())[:400]
        fallback = "Soll ich das so machen?" if actions else "Das habe ich nicht verstanden."
        result = {"antwort": reply or fallback, "aktionen": actions}
    return {**result, "budget": budget_info(deps.budget, spent)}


def make_plan(event: dict[str, Any], deps: Deps) -> dict[str, Any]:
    body = parse_body(event)
    if body is None:
        return response(400, {"error": "body must be a json object"})
    if deps.budget.exhausted():
        return response(429, {"error": EMPTY})
    try:
        text = input_text(body, deps)
        result = ask_plan(text, body, deps)
    except Reject as err:
        return response(err.status, {"error": err.message})
    # Bei einer Aufnahme sieht die Person, was verstanden wurde
    return response(200, {**result, "text": text} if "audio" in body else result)


def quick(event: dict[str, Any], deps: Deps) -> dict[str, Any]:
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    key = headers.get("x-quarto-key")
    if not deps.keys.valid(key):
        return text_response(403, "Schlüssel ungültig. Erzeuge in Quarto unter Einstellungen einen neuen.")
    body = parse_body(event) or {"text": event.get("body") or ""}
    text = " ".join(str(body.get("text") or "").split())[: plan.MAX_TEXT]
    if not text:
        return text_response(400, "Ich habe nichts verstanden.")
    if deps.budget.exhausted():
        return text_response(200, EMPTY)
    try:
        answer = deps.claude.ask(siri.SYSTEM, text, siri.SCHEMA, max_tokens=1000)
    except NoAccess:
        return text_response(200, NO_ACCESS)
    except Failed:
        return text_response(200, FAILED)
    deps.budget.add(answer.cost)
    return text_response(200, siri.run(answer.data, str(key), deps.sender))


def categorize(event: dict[str, Any], deps: Deps) -> dict[str, Any]:
    cats = kategorie.categories(event.get("kategorien"))
    names = kategorie.items(event.get("artikel"))
    if not cats or not names or deps.budget.exhausted():
        return {"kategorien": {}}
    try:
        answer = deps.claude.ask(
            kategorie.SYSTEM, kategorie.prompt(names, cats), kategorie.schema(list(cats)), max_tokens=4000
        )
    except (NoAccess, Failed):
        return {"kategorien": {}}
    deps.budget.add(answer.cost)
    return {"kategorien": kategorie.result(answer.data, names, cats)}


_deps: Deps | None = None


def handler(event: dict[str, Any], context: Any = None, deps: Deps | None = None) -> dict[str, Any]:
    global _deps
    if deps is None:
        _deps = _deps or Deps()
        deps = _deps
    # Direkter Aufruf aus einer anderen Lambda, nicht über das HTTP API
    if "requestContext" not in event and event.get("aktion") == "kategorie":
        return categorize(event, deps)
    method = event.get("requestContext", {}).get("http", {}).get("method", "")
    path = event.get("rawPath", "")
    if method == "POST" and path == PREFIX + "/quick":
        return quick(event, deps)
    if method == "POST" and path == PREFIX + "/plan":
        return make_plan(event, deps)
    return response(404, {"error": "not found"})
