"""Ladenkategorien vom KI-Assistenten (Lambda „quarto-assistent“, Claude Haiku 5.5).

Die Einkauf-Lambda ruft Claude nie selbst auf: Schlüssel und Monatsdeckel liegen beim Assistenten.
Für jeden Artikelnamen wird nur einmal gefragt, das Ergebnis steht danach als CAT# in der Tabelle.
Antwortet der Assistent nicht (fehlt, Deckel erreicht, Fehler), gilt die Stichwort-Schätzung und es
wird in diesem Container für eine Weile nicht wieder gefragt.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any

from einkauf import categories

FUNCTION = os.environ.get("ASSISTENT_FUNCTION", "quarto-assistent")
MAX_NAMES = 50
PAUSE_SECONDS = 600


class Classifier:
    def __init__(self, client: Any | None = None, clock=time.monotonic) -> None:
        self._client = client
        self._clock = clock
        self._paused_until = 0.0

    @property
    def client(self) -> Any:
        if self._client is None:
            import boto3  # noqa: PLC0415 - nur laden, wenn wirklich gefragt wird
            from botocore.config import Config  # noqa: PLC0415

            config = Config(connect_timeout=2, read_timeout=5, retries={"max_attempts": 1})
            self._client = boto3.client("lambda", config=config)
        return self._client

    def classify(self, names: list[str]) -> dict[str, str] | None:
        """Kategorie-Schlüssel je Name. None heißt: keine Antwort, später nochmal versuchen."""
        if not names or self._clock() < self._paused_until:
            return None
        payload = {
            "aktion": "kategorie",
            "artikel": names[:MAX_NAMES],
            "kategorien": [{"key": key, "label": label} for key, label in categories.CATEGORIES],
        }
        try:
            res = self.client.invoke(FunctionName=FUNCTION, Payload=json.dumps(payload, ensure_ascii=False).encode())
            answer = json.loads(res["Payload"].read() or b"{}")
            found = answer.get("kategorien") if not res.get("FunctionError") and isinstance(answer, dict) else None
        except Exception:  # jeder Fehler heißt nur: Stichwort-Schätzung nehmen
            found = None
        if not isinstance(found, dict) or not found:
            self._paused_until = self._clock() + PAUSE_SECONDS
            return None
        return {name: key for name, key in found.items() if isinstance(name, str) and key in categories.ORDER}
