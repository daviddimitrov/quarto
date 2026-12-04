"""Aufruf von Claude Haiku 5.5 über Amazon Bedrock mit fester JSON-Antwort, plus Kosten der Anfrage.

Läuft im eigenen AWS-Konto über Bedrock (bedrock-runtime) in Frankfurt mit dem EU-Inferenzprofil, angemeldet
mit der IAM-Rolle der Lambda. Es gibt also keinen API-Schlüssel, und die Daten bleiben in der EU. Haiku ist das
kleinste Modell: eine Anfrage mit dem Stand der App kostet etwa 0,2 Cent. Die Monatsgrenze steht in budget.py.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import anthropic

# EU-Inferenzprofil: Bedrock verteilt auf Rechenzentren in der EU. Der Mantle-Endpunkt kennt Haiku 5.5 in der
# EU nicht (404 in Irland), und ohne Profil lehnt bedrock-runtime den Aufruf ab.
MODEL = os.environ.get("BEDROCK_MODEL", "eu.anthropic.claude-haiku-5-5")
REGION = os.environ.get("BEDROCK_REGION", "eu-central-1")
# US-Dollar pro Token: Haiku 5.5 für Prompts bis 100.000 Tokens (unsere sind weit darunter), plus 10 %
# Aufschlag für den regionalen Bedrock-Endpunkt. Lieber etwas zu hoch geschätzt als zu niedrig.
PRICE_IN = Decimal("0.11") / 1_000_000
PRICE_OUT = Decimal("0.55") / 1_000_000


class NoAccess(Exception):
    """Bedrock lehnt ab, meist weil der Modellzugang für Claude noch nicht freigeschaltet ist."""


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
    def __init__(self, client: Any | None = None) -> None:
        self._client = client

    def client(self) -> Any:
        if self._client is None:
            # Anmeldung über die Rolle der Lambda (AWS-Standardkette). Unter dem 30-Sekunden-Limit des HTTP API bleiben.
            self._client = anthropic.AnthropicBedrock(aws_region=REGION, timeout=12.0, max_retries=1)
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
                output_config={"format": {"type": "json_schema", "schema": schema}},
            )
        except (anthropic.PermissionDeniedError, anthropic.NotFoundError) as err:
            print(f"Bedrock lehnt ab: {type(err).__name__}: {err}")
            raise NoAccess(f"{type(err).__name__}: {getattr(err, 'message', err)}"[:300]) from err
        except anthropic.APIError as err:
            print(f"Claude-Fehler: {type(err).__name__}: {err}")
            raise Failed(f"{type(err).__name__}: {getattr(err, 'message', err)}"[:300]) from err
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
