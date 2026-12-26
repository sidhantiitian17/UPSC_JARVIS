import math
import struct
import subprocess
import sys

import pytest

from jarvis.interview.speech import analyse, read_text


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


def test_text_only_mode_returns_nothing_but_the_words():
    heard = []

    def transcribe(samples, language):
        heard.append((samples.size, language))
        return "  money bill kya hota hai  "

    assert read_text(tone(160), transcribe, "hi") == {"text": "money bill kya hota hai"}
    assert read_text(tone(160), transcribe, "auto") == {"text": "money bill kya hota hai"}
    assert heard == [(16000, "hi"), (16000, None)]


@pytest.mark.parametrize("language", ["", "HI", "fr", "hi; rm", None])
def test_text_only_mode_takes_listed_languages_only(language):
    with pytest.raises(ValueError):
        read_text(tone(160), lambda *_: pytest.fail("unexpected inference"), language)


@pytest.mark.parametrize("pcm", [b"", b"x", bytes(32000), bytes(1920002)])
def test_text_only_mode_skips_the_model_on_silence(pcm):
    with pytest.raises(ValueError):
        read_text(pcm, lambda *_: pytest.fail("unexpected inference"), "auto")


@pytest.mark.parametrize("said", ["", "   ", "x" * 1201])
def test_text_only_mode_refuses_empty_or_endless_text(said):
    with pytest.raises(ValueError):
        read_text(tone(160), lambda *_: said, "auto")


@pytest.mark.parametrize("args", [["text"], ["text", "fr"], ["other"], ["text", "hi", "more"]])
def test_worker_refuses_unknown_arguments_without_output(args):
    done = subprocess.run(
        [sys.executable, "-m", "jarvis.interview.speech", *args], input=tone(160), capture_output=True
    )
    assert (done.returncode, done.stdout, done.stderr) == (1, b"", b"")
