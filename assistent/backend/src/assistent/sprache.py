"""Spracheingabe: kurze Aufnahme aus der App -> Text, mit Amazon Transcribe in Frankfurt.

Die Spracherkennung von Safari läuft in Apps auf dem Home-Bildschirm nicht (WebKit-Bug 225298). Deshalb
nimmt die App selbst auf und schickt rohes PCM (16 kHz, 16 Bit, mono, Base64) mit. Transcribe Streaming
versteht genau dieses Format, eine Umwandlung ist nicht nötig. Abgerechnet wird pro Sekunde, mindestens
15 Sekunden je Anfrage. Die Kosten zählen in denselben Monatsdeckel wie Claude.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import os
from collections.abc import Callable
from decimal import Decimal
from typing import Any

RATE = 16_000
BYTES_PER_SECOND = RATE * 2
MAX_SECONDS = 30
MIN_BILLED_SECONDS = 15
# US-Dollar pro Sekunde. Transcribe kostet je nach Region etwa 0,024 bis 0,03 $ pro Minute; lieber zu hoch.
PRICE_PER_SECOND = Decimal("0.03") / 60
CHUNK = BYTES_PER_SECOND // 4
LANGUAGE = "de-DE"
REGION = os.environ.get("TRANSCRIBE_REGION", "eu-central-1")


class BadAudio(Exception):
    """Die Aufnahme ist kaputt, leer oder zu lang."""


def decode(raw: Any) -> bytes:
    if not isinstance(raw, str) or not raw:
        raise BadAudio("keine Aufnahme")
    # Base64 ist 4/3 so groß wie die Daten. Grob vorab prüfen, damit nichts Riesiges dekodiert wird.
    if len(raw) > (MAX_SECONDS * BYTES_PER_SECOND * 4) // 3 + 8:
        raise BadAudio("Aufnahme zu lang")
    try:
        pcm = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as err:
        raise BadAudio("Aufnahme nicht lesbar") from err
    if len(pcm) < BYTES_PER_SECOND // 4:
        raise BadAudio("Aufnahme zu kurz")
    return pcm[: len(pcm) - len(pcm) % 2]


def cost_of(pcm: bytes) -> Decimal:
    seconds = max(Decimal(len(pcm)) / BYTES_PER_SECOND, Decimal(MIN_BILLED_SECONDS))
    return seconds * PRICE_PER_SECOND


def chunks(pcm: bytes) -> list[bytes]:
    return [pcm[i : i + CHUNK] for i in range(0, len(pcm), CHUNK)]


async def _stream(pcm: bytes) -> str:  # pragma: no cover - braucht AWS, siehe README
    from amazon_transcribe.client import TranscribeStreamingClient  # noqa: PLC0415 - nur im Lambda installiert
    from amazon_transcribe.handlers import TranscriptResultStreamHandler  # noqa: PLC0415

    parts: list[str] = []

    class Handler(TranscriptResultStreamHandler):
        async def handle_transcript_event(self, transcript_event: Any) -> None:
            for result in transcript_event.transcript.results:
                if not result.is_partial and result.alternatives:
                    parts.append(result.alternatives[0].transcript)

    client = TranscribeStreamingClient(region=REGION)
    stream = await client.start_stream_transcription(
        language_code=LANGUAGE, media_sample_rate_hz=RATE, media_encoding="pcm"
    )

    async def write() -> None:
        for chunk in chunks(pcm):
            await stream.input_stream.send_audio_event(audio_chunk=chunk)
            # Etwa achtmal so schnell wie gesprochen: flott, aber ohne den Dienst zu überfahren
            await asyncio.sleep(0.03)
        await stream.input_stream.end_stream()

    await asyncio.wait_for(asyncio.gather(write(), Handler(stream.output_stream).handle_events()), timeout=10)
    return " ".join(p.strip() for p in parts if p.strip())


class Failed(Exception):
    """Transcribe war nicht erreichbar."""


def transcribe(pcm: bytes, run: Callable[[bytes], Any] | None = None) -> str:
    """Gibt den erkannten Text zurück, leer wenn nichts verstanden wurde."""
    try:
        text = asyncio.run((run or _stream)(pcm))
    except Exception as err:
        print(f"Transcribe-Fehler: {type(err).__name__}: {err}")
        raise Failed from err
    return " ".join(str(text or "").split())
