import base64
from decimal import Decimal

import pytest

from assistent import sprache

SECOND = b"\x01\x00" * sprache.RATE


def b64(data):
    return base64.b64encode(data).decode()


def test_decode_ok_und_auf_ganze_samples_gekuerzt():
    assert sprache.decode(b64(SECOND + b"\x07")) == SECOND


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "",
        42,
        "kein base64!",
        b64(b"\x00" * 100),
        "A" * ((sprache.MAX_SECONDS * sprache.BYTES_PER_SECOND * 4) // 3 + 12),
    ],
)
def test_decode_lehnt_ab(raw):
    with pytest.raises(sprache.BadAudio):
        sprache.decode(raw)


def test_kosten_mindestens_15_sekunden():
    assert sprache.cost_of(SECOND) == 15 * sprache.PRICE_PER_SECOND
    assert sprache.cost_of(SECOND * 20) == 20 * sprache.PRICE_PER_SECOND
    assert sprache.cost_of(SECOND * 20) < Decimal("0.011")


def test_chunks():
    parts = sprache.chunks(SECOND)
    assert len(parts) == 4
    assert b"".join(parts) == SECOND


def test_transcribe_raeumt_text_auf():
    async def run(pcm):
        return "  Milch   auf die Liste "

    assert sprache.transcribe(SECOND, run) == "Milch auf die Liste"


def test_transcribe_fehler():
    async def run(pcm):
        raise RuntimeError("weg")

    with pytest.raises(sprache.Failed):
        sprache.transcribe(SECOND, run)
