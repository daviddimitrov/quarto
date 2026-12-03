"""Aufruf von Claude Haiku 5.5 mit fester JSON-Antwort, plus Kosten der Anfrage.

Der API-Schlüssel liegt als SecureString in SSM (von Hand angelegt, siehe README) und wird pro
Lambda-Instanz einmal gelesen. Haiku ist das kleinste Modell: eine Anfrage mit dem Stand der App kostet
etwa 0,2 Cent. Die Monatsgrenze steht in budget.py.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import anthropic
import boto3

MODEL = "claude-haiku-5-5"
# US-Dollar pro Token, Preise für Prompts bis 100.000 Tokens (unsere sind weit darunter)
PRICE_IN = Decimal("0.10") / 1_000_000
PRICE_OUT = Decimal("0.50") / 1_000_000
KEY_PARAM = os.environ.get("ANTHROPIC_KEY_PARAM", "/quarto/assistent/anthropic-api-key")


class NoKey(Exception):
    """Der Schlüssel fehlt in SSM. Der Assistent bleibt dann aus, der Rest der App läuft normal."""


class Failed(Exception):
    """Claude war nicht erreichbar oder hat nichts Brauchbares geliefert."""


@dataclass
class Answer:
    data: dict[str, Any] | None
    cost: Decimal


def cost_of(usage: Any) -> Decimal:
    tokens_in = Decimal(getattr(usage, "input_tokens", 0) or 0)
    tokens_in += Decimal(getattr(usage, "cache_creation_input_tokens", 0) or 0) * Decimal("1.25")
    tokens_in += Decimal(getattr(usage, "cache_read_input_tokens", 0) or 0) * Decimal("0.1")
    tokens_out = Decimal(getattr(usage, "output_tokens", 0) or 0)
    return tokens_in * PRICE_IN + tokens_out * PRICE_OUT


class Claude:
    def __init__(self, client: Any | None = None, ssm: Any | None = None) -> None:
        self._client = client
        self._ssm = ssm

    def client(self) -> Any:
        if self._client is None:
            ssm = self._ssm or boto3.client("ssm")
            try:
                key = ssm.get_parameter(Name=KEY_PARAM, WithDecryption=True)["Parameter"]["Value"].strip()
            except ssm.exceptions.ParameterNotFound as err:
                raise NoKey from err
            if not key:
                raise NoKey
            # Unter dem 30-Sekunden-Limit des HTTP API bleiben
            self._client = anthropic.Anthropic(api_key=key, timeout=12.0, max_retries=1)
        return self._client

    def ask(self, system: str, user: str, schema: dict[str, Any], max_tokens: int = 2000) -> Answer:
        """Gibt die JSON-Antwort zurück, bei einer Ablehnung data=None. Kosten fallen in beiden Fällen an."""
        client = self.client()
        try:
            response = client.messages.create(
                model=MODEL,
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": user}],
                # Wenig Nachdenken reicht für kurze Sätze und hält die Kosten klein
                output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
            )
        except anthropic.APIError as err:
            print(f"Claude-Fehler: {type(err).__name__}: {err}")
            raise Failed from err
        cost = cost_of(response.usage)
        if response.stop_reason == "refusal":
            return Answer(None, cost)
        if response.stop_reason == "max_tokens":
            raise Failed("Antwort abgeschnitten")
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            data = json.loads(text)
        except json.JSONDecodeError as err:
            raise Failed("Antwort ist kein JSON") from err
        return Answer(data if isinstance(data, dict) else None, cost)
