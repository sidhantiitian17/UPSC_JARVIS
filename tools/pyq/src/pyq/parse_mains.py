"""Mains / Essay / Sociology (optional) question segmentation. Heuristic; real-PDF accuracy unverified.
Marks are read from trailing numbers or '[10 marks]' and MUST be spot-checked by the owner.

The rules live in the app (apps/sidecar/src/jarvis/mains/paper_segment.py, standard library only) so that this
command and the app's own import always agree.
"""
from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

from pyq.extract import PageText
from pyq.models import PaperDoc, Question, base_meta, make_id

SEGMENT_PATH = Path(os.environ.get(
    "PYQ_MAINS_SEGMENT", Path(__file__).resolve().parents[4] / "apps/sidecar/src/jarvis/mains/paper_segment.py"))


def _load_segment():
    spec = importlib.util.spec_from_file_location("jarvis_mains_paper_segment", SEGMENT_PATH)
    if spec is None or spec.loader is None:
        raise FileNotFoundError(SEGMENT_PATH)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


segment = _load_segment()


def parse_mains(pages: list[PageText], year: int, paper: str) -> PaperDoc:
    phase = "optional" if paper.startswith("sociology") else "mains"
    questions = [
        Question(id=make_id(phase, year, paper, q.number), phase=phase, year=year, paper=paper, number=q.number,
                 page=q.page, stem=q.text, marks=q.marks, word_limit=q.word_limit, section=q.section,
                 parts=[{"label": p.label, "marks": p.marks, "text": p.text} for p in q.parts])
        for q in segment.segment([(p.number, p.text) for p in pages])
    ]
    return PaperDoc(base_meta(phase, year, paper, len(questions)), questions)
