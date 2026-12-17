"""Höhenvergleich für den Bücher-Jahresrückblick, für die To-Do-Lambda (direkter Aufruf).

    {"aktion": "hoehe", "cm": 26}

Antwort {"vergleich": "ein Bowlingkegel"}, sonst {"vergleich": None}. Die To-Do-Lambda merkt sich die Antwort
je Höhe, gefragt wird also nur einmal je Zentimeterzahl.
"""

from __future__ import annotations

from typing import Any

MAX_CHARS = 60

SYSTEM = """Ein Stapel Bücher ist so hoch wie angegeben. Nenne etwas Bekanntes, Anschauliches, das ungefähr genauso
hoch ist (Gegenstand, Tier, Gebäude, Fahrzeug), passend zum Satz „Übereinander gestapelt so hoch wie …“.
Antworte auf Deutsch mit Artikel im Nominativ, kurz und ohne Zahl, z. B. „eine Giraffe“ oder „der Kölner Dom“.
Bleib realistisch: Die Höhe soll höchstens um ein Viertel abweichen."""


def cm(raw: Any) -> int | None:
    return raw if isinstance(raw, int) and not isinstance(raw, bool) and 0 < raw < 100000 else None


def schema() -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {"vergleich": {"type": "string"}},
        "required": ["vergleich"],
        "additionalProperties": False,
    }


def prompt(height: int) -> str:
    return f"Höhe des Stapels: {height / 100:.2f} m".replace(".", ",")


def result(data: dict[str, Any] | None) -> str | None:
    text = " ".join(str((data or {}).get("vergleich") or "").split()).strip('„“".…')
    return text[:MAX_CHARS] or None
