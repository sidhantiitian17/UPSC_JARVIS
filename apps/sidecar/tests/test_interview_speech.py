import math
import struct

import pytest

from jarvis.interview.speech import analyse


def tone(hz):
    return b"".join(
        struct.pack("<h", int(8000 * math.sin(2 * math.pi * hz * i / 16000))) for i in range(16000)
    )


def test_three_second_answer():
    pcm = tone(160) + bytes(32000) + tone(250)
    result = analyse(pcm, lambda _: "Um, I would consult them, uh.")
    assert result["text"] == "Um, I would consult them, uh."
    assert result["wpm"] == 120
    assert result["pauses"] == 1
    assert result["fillers"] == ["Um", "uh"]
    assert result["pitchVariationHz"] == pytest.approx(45, abs=2)


def test_ignore_edge_silence_and_short_gaps():
    pcm = bytes(32000) + tone(200) + bytes(3200) + tone(200) + bytes(32000)
    result = analyse(pcm, lambda _: "human rights")
    assert result["pauses"] == 0
    assert result["fillers"] == []
    assert result["pitchVariationHz"] < 2


@pytest.mark.parametrize("pcm", [b"", b"x", bytes(32000), bytes(1920002)])
def test_invalid_or_silent_audio_skips_model(pcm):
    with pytest.raises(ValueError):
        analyse(pcm, lambda _: pytest.fail("unexpected inference"))
