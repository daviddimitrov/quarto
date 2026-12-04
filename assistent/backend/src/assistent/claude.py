"""Aufruf von Claude Haiku (5.5, sonst 4.5) über Amazon Bedrock mit fester JSON-Antwort, plus Kosten der Anfrage.

Läuft im eigenen AWS-Konto über Bedrock (bedrock-runtime) in Frankfurt mit dem EU-Inferenzprofil, angemeldet
mit der IAM-Rolle der Lambda. Es gibt also keinen API-Schlüssel, und die Daten bleiben in der EU. Haiku ist das
kleinste Modell. Die Monatsgrenze steht in budget.py.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import anthropic

REGION = os.environ.get("BEDROCK_REGION", "eu-central-1")


@dataclass(frozen=True)
class Model:
    """Ein Modell über ein EU-Inferenzprofil: Bedrock verteilt auf Rechenzentren in der EU."""

    id: str
    # US-Dollar pro Token, inklusive 10 % Aufschlag für den regionalen Endpunkt. Lieber zu hoch als zu niedrig.
    price_in: Decimal
    price_out: Decimal
    # Zusätzliche Felder im Anfragetext
    extra: dict[str, Any] = field(default_factory=dict)


# Haiku 5.5 (Preis für Prompts bis 100.000 Tokens, unsere sind weit darunter)
HAIKU_5_5 = Model("eu.anthropic.claude-haiku-5-5", Decimal("0.11") / 1_000_000, Decimal("0.55") / 1_000_000)
# Ersatz, solange Bedrock Haiku 5.5 für das Konto sperrt (neue Konten haben für neue Modelle ein Kontingent von 0).
# Bedrock nimmt für Modelle vor Claude 4.7 nur die alte API-Version an. Etwa zehnmal so teuer wie Haiku 5.5.
HAIKU_4_5 = Model(
    "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
    Decimal("1.10") / 1_000_000,
    Decimal("5.50") / 1_000_000,
    {"anthropic_version": "bedrock-2023-05-31"},
)
MODELS = (HAIKU_5_5, HAIKU_4_5)
# Modelle, die Bedrock in dieser Lambda-Instanz schon abgelehnt hat. Spart den vergeblichen Aufruf.
_blocked: set[str] = set()


class NoAccess(Exception):
    """Bedrock lehnt ab, meist weil der Modellzugang für Claude noch nicht freigeschaltet ist."""


class Failed(Exception):
    """Claude war nicht erreichbar oder hat nichts Brauchbares geliefert."""


@dataclass
class Answer:
    data: dict[str, Any] | None
    cost: Decimal


def cost_of(usage: Any, model: Model = HAIKU_5_5) -> Decimal:
    tokens_in = Decimal(getattr(usage, "input_tokens", 0) or 0)
    tokens_in += Decimal(getattr(usage, "cache_creation_input_tokens", 0) or 0) * Decimal("1.25")
    tokens_in += Decimal(getattr(usage, "cache_read_input_tokens", 0) or 0) * Decimal("0.1")
    tokens_out = Decimal(getattr(usage, "output_tokens", 0) or 0)
    return tokens_in * model.price_in + tokens_out * model.price_out


class Claude:
    def __init__(self, client: Any | None = None) -> None:
        self._client = client

    def client(self) -> Any:
        if self._client is None:
            # Anmeldung über die Rolle der Lambda (AWS-Standardkette). Unter dem 30-Sekunden-Limit des HTTP API bleiben.
            self._client = anthropic.AnthropicBedrock(aws_region=REGION, timeout=12.0, max_retries=1)
        return self._client

    def ask(
        self,
        system: str,
        user: str | list[dict[str, Any]],
        schema: dict[str, Any],
        max_tokens: int = 2000,
        timeout: float | None = None,
    ) -> Answer:
        """Gibt die JSON-Antwort zurück, bei einer Ablehnung data=None. Kosten fallen in beiden Fällen an.

        `user` ist Text oder eine Liste von Inhaltsblöcken (Bilder plus Text). `timeout` für längere Antworten
        wie ein ganzes Rezept, dann ohne Wiederholung, damit das 30-Sekunden-Limit des HTTP API hält.
        Probiert die Modelle der Reihe nach: Sperrt Bedrock eines, kommt das nächste dran.
        """
        models = [m for m in MODELS if m.id not in _blocked] or [MODELS[-1]]
        for model in models:
            try:
                return self._ask(model, system, user, schema, max_tokens=max_tokens, timeout=timeout)
            except NoAccess:
                if model is models[-1]:
                    raise
                _blocked.add(model.id)
        raise AssertionError  # pragma: no cover - die Schleife endet immer mit return oder raise

    def _ask(
        self,
        model: Model,
        system: str,
        user: str | list[dict[str, Any]],
        schema: dict[str, Any],
        *,
        max_tokens: int,
        timeout: float | None,
    ) -> Answer:
        client = self.client()
        if timeout is not None:
            client = client.with_options(timeout=timeout, max_retries=0)
        try:
            response = client.messages.create(
                model=model.id,
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": user}],
                output_config={"format": {"type": "json_schema", "schema": schema}},
                extra_body=model.extra or None,
            )
        except (anthropic.PermissionDeniedError, anthropic.NotFoundError) as err:
            print(f"Bedrock lehnt {model.id} ab: {type(err).__name__}: {err}")
            raise NoAccess(f"{type(err).__name__}: {getattr(err, 'message', err)}"[:300]) from err
        except anthropic.APIError as err:
            print(f"Claude-Fehler ({model.id}): {type(err).__name__}: {err}")
            raise Failed(f"{type(err).__name__}: {getattr(err, 'message', err)}"[:300]) from err
        cost = cost_of(response.usage, model)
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
