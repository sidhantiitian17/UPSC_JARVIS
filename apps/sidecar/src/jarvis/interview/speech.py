"""One private 16 kHz mono PCM answer per worker. No file or network input from the UI."""

import json
import os
import re
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np

from .asr_contract import MAX_PCM_BYTES

RATE = 16000
FRAME = 640  # 40 ms
FILLER = re.compile(r"\b(?:u+m+|u+h+|e+r+m*|ah+|hmm+|you know|matlab)\b", re.I)


def pitch(frame: np.ndarray) -> float | None:
    """Estimate 75–400 Hz from the first strong periodic peak, rejecting unvoiced frames."""
    centered = frame - frame.mean()
    correlation = np.correlate(centered, centered, "full")[FRAME - 1 :]
    if correlation[0] <= 0:
        return None
    peaks = np.flatnonzero(
        (correlation[1:-1] > correlation[:-2]) & (correlation[1:-1] >= correlation[2:])
    ) + 1
    peaks = peaks[(peaks >= RATE // 400) & (peaks <= RATE // 75)]
    if not peaks.size:
        return None
    threshold = max(0.5 * correlation[0], 0.9 * correlation[peaks].max())
    strong = peaks[correlation[peaks] >= threshold]
    return float(RATE / strong[0]) if strong.size else None


def analyse(pcm: bytes, transcribe: Callable[[np.ndarray], str]) -> dict:
    if not FRAME * 2 <= len(pcm) <= MAX_PCM_BYTES or len(pcm) % 2:
        raise ValueError
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    # Count only internal quiet runs of at least half a second (20 ms blocks).
    block = RATE // 50
    blocks = samples[: samples.size // block * block].reshape(-1, block)
    rms = np.sqrt(np.mean(blocks**2, axis=1))
    active = np.flatnonzero(rms >= max(0.005, np.percentile(rms, 95) * 0.08))
    if not active.size:
        raise ValueError
    pitches = []
    for index in active:
        start = index * block
        if start + FRAME <= samples.size and (hz := pitch(samples[start : start + FRAME])):
            pitches.append(hz)
    text = transcribe(samples).strip()
    if not text or len(text) > 1200:
        raise ValueError
    words = re.findall(r"\S+", text)
    return {
        "text": text,
        "wpm": round(len(words) * 60 * RATE / samples.size),
        "pauses": int(np.sum(np.diff(active) > 25)),
        "fillers": FILLER.findall(text),
        "pitchVariationHz": round(float(np.std(pitches)), 1) if len(pitches) >= 2 else None,
    }


def recognize(samples: np.ndarray) -> str:
    from faster_whisper import WhisperModel

    path = Path(os.environ["JARVIS_INTERVIEW_MODEL"])
    if not path.is_absolute() or not (path / "tokenizer.json").is_file():
        raise ValueError
    model = WhisperModel(str(path), device="cpu", compute_type="int8", local_files_only=True)
    segments, _ = model.transcribe(samples, condition_on_previous_text=False)
    return "".join(segment.text for segment in segments)


if __name__ == "__main__":
    try:
        print(json.dumps(analyse(sys.stdin.buffer.read(MAX_PCM_BYTES + 1), recognize)))
    except Exception:
        sys.exit(1)
