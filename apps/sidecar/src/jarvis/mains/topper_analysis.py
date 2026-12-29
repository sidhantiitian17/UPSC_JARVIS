"""Topper answer analysis and training (specs/mains-topper-analysis.feature).

Deterministic counting only: no AI, no model call. Every number is recomputed
from the answer text given, reusing the word checks in ``answer_checks``.
A metric that cannot be counted from the text is reported as absent, never
filled in. The score is a practice score with its components shown; it is
never a prediction of UPSC marks.

Training rows and the owner's scanned answers (with OCR word boxes, offsets
and confidences) live only in the local SQLite database.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import sqlite3
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.mains import ocr
from jarvis.mains.answer_checks import (
    LONG_SENTENCE,
    directive_needs,
    directives,
    fact_sentences,
    missing_terms,
    paragraphs,
    sentences,
    visual_kinds,
)

MAX_TEXT = 16_000
MAX_BYTES = 8 * 1024 * 1024
MAX_ENCODED = 4 * ((MAX_BYTES + 2) // 3)
MAX_SCAN_PAGES = 3
# Words a Mains answer is asked for, by marks (the question's own limit).
TARGET_WORDS = {10: 150, 15: 250}
_KINDS = {".pdf": "pdf", ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg"}
_MEDIA = {"pdf": "application/pdf", "png": "image/png", "jpeg": "image/jpeg"}


class TrainingError(ValueError):
    """Safe-to-show refusal (maps to 422)."""


# ---------------------------------------------------------------- metrics


class IntroMetrics(BaseModel):
    words: int
    share_percent: int
    sentences: int
    style: Literal["definition", "data-led", "quote-led", "context", "direct", "general"]
    template: list[str]  # role of each introduction sentence, in order
    quote: str


class StructureMetrics(BaseModel):
    paragraphs: int
    points: int
    headings: int
    body_paragraphs: int
    longest_paragraph_words: int
    average_point_words: float | None


class FactMetrics(BaseModel):
    claims: int
    per_100_words: float
    examples: list[str]


class DiagramMetrics(BaseModel):
    mentioned: bool
    kinds: list[str]
    quote: str | None = None


class ConclusionMetrics(BaseModel):
    words: int
    share_percent: int
    style: Literal["way-forward", "judgement", "summary", "data", "general"]
    quote: str


class DirectiveMetrics(BaseModel):
    names: list[str]
    met: list[str]
    missing: list[str]
    missing_question_terms: list[str]


class AnswerMetrics(BaseModel):
    word_count: int
    marks: int
    target_words: int
    words_per_mark: float
    word_band: Literal["under", "within", "over"]
    sentences: int
    average_sentence_words: float
    long_sentences: int
    intro: IntroMetrics
    structure: StructureMetrics
    facts: FactMetrics
    diagram: DiagramMetrics
    conclusion: ConclusionMetrics
    directive: DirectiveMetrics


_DEFINITION = re.compile(r"\b(is|are|means|refers to|defined as|denotes)\b", re.I)
_CONTEXT = re.compile(r"\b(century|ancient|medieval|since|history|historically|origin)\b", re.I)
_WAY_FORWARD = re.compile(r"\bway forward\b|\b(should|must|needs? to)\b", re.I)
_JUDGEMENT = re.compile(
    r"\b(overall|on balance|therefore|thus|hence|in conclusion|to conclude|in sum|ultimately)\b",
    re.I,
)
_SUMMARY = re.compile(r"\b(in short|to summarise|to summarize|in brief)\b", re.I)
_POINT = re.compile(r"^\s*(?:[-•*▪]|\d{1,2}[.)]|\([a-z0-9]{1,2}\)|[a-z][.)])\s+\S")
_HEADING = re.compile(r"^[A-Z][^.!?]{0,70}:?$")


def target_words(marks: int) -> int:
    return TARGET_WORDS.get(marks, round(marks * 15))


def _role(sentence: str, question: str) -> str:
    if sentence.lstrip()[:1] in "\"'“‘":
        return "quote"
    if fact_sentences([sentence]):
        return "fact"
    if _DEFINITION.search(sentence):
        return "definition"
    if _CONTEXT.search(sentence):
        return "context"
    terms = {w[:5] for w in re.findall(r"[^\W\d_]{4,}", question.casefold())}
    if terms & {w[:5] for w in re.findall(r"[^\W\d_]{4,}", sentence.casefold())}:
        return "link to question"
    return "general"


def _intro_style(first: str, template: list[str]) -> str:
    if template and template[0] == "quote":
        return "quote-led"
    if template and template[0] == "definition":
        return "definition"
    if template and template[0] == "fact":
        return "data-led"
    if _CONTEXT.search(first):
        return "context"
    if "link to question" in template:
        return "direct"
    return "general"


def analyse_answer(text: str, *, question: str, marks: int) -> AnswerMetrics:
    """Count one answer's pattern. Pure: same text in, same numbers out."""
    text = text.strip()
    pieces = sentences(text) or ([text] if text else [])
    blocks = paragraphs(text) or ([text] if text else [])
    words = len(text.split())
    target = target_words(marks)
    band = (
        "within"
        if round(target * 0.8) <= words <= round(target * 1.1)
        else ("under" if words < round(target * 0.8) else "over")
    )
    intro_text = blocks[0] if blocks else ""
    intro_pieces = sentences(intro_text) or ([intro_text] if intro_text else [])
    template = [_role(s, question) for s in intro_pieces]
    closing_text = blocks[-1] if len(blocks) > 1 else ""
    closing_pieces = sentences(closing_text) or ([closing_text] if closing_text else [])
    if _WAY_FORWARD.search(closing_text) and _JUDGEMENT.search(closing_text):
        conclusion_style = "way-forward"
    elif _JUDGEMENT.search(closing_text):
        conclusion_style = "judgement"
    elif _WAY_FORWARD.search(closing_text):
        conclusion_style = "way-forward"
    elif _SUMMARY.search(closing_text):
        conclusion_style = "summary"
    elif fact_sentences(closing_pieces):
        conclusion_style = "data"
    else:
        conclusion_style = "general"
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    points = [line for line in lines if _POINT.match(line)]
    headings = [
        line
        for line in lines
        if len(line.split()) <= 8
        and _HEADING.match(line)
        and not _POINT.match(line)
        and (line.endswith(":") or line.istitle() or line.isupper())
    ]
    claims = fact_sentences(pieces)
    kinds = visual_kinds(text)
    diagram_quote = next((s for s in pieces if visual_kinds(s)), None) or next(
        (line for line in lines if visual_kinds(line)), None
    )
    met, missing = directive_needs(question, text) if text else ([], [])
    return AnswerMetrics(
        word_count=words,
        marks=marks,
        target_words=target,
        words_per_mark=round(words / marks, 1) if marks else 0.0,
        word_band=band,
        sentences=len(pieces),
        average_sentence_words=round(words / len(pieces), 1) if pieces else 0.0,
        long_sentences=sum(len(s.split()) > LONG_SENTENCE for s in pieces),
        intro=IntroMetrics(
            words=len(intro_text.split()),
            share_percent=round(100 * len(intro_text.split()) / words) if words else 0,
            sentences=len(intro_pieces),
            style=_intro_style(intro_text, template),  # type: ignore[arg-type]
            template=template,
            quote=intro_pieces[0] if intro_pieces else "",
        ),
        structure=StructureMetrics(
            paragraphs=len(blocks),
            points=len(points),
            headings=len(headings),
            body_paragraphs=max(len(blocks) - 2, 0),
            longest_paragraph_words=max((len(b.split()) for b in blocks), default=0),
            average_point_words=(
                round(sum(len(p.split()) for p in points) / len(points), 1) if points else None
            ),
        ),
        facts=FactMetrics(
            claims=len(claims),
            per_100_words=round(100 * len(claims) / words, 1) if words else 0.0,
            examples=claims[:3],
        ),
        diagram=DiagramMetrics(mentioned=bool(kinds), kinds=kinds, quote=diagram_quote),
        conclusion=ConclusionMetrics(
            words=len(closing_text.split()),
            share_percent=round(100 * len(closing_text.split()) / words) if words else 0,
            style=conclusion_style,  # type: ignore[arg-type]
            quote=closing_pieces[-1] if closing_pieces else "",
        ),
        directive=DirectiveMetrics(
            names=directives(question),
            met=met,
            missing=missing,
            missing_question_terms=missing_terms(question, text) if text else [],
        ),
    )


# ------------------------------------------------------------- comparison


class ScoreComponent(BaseModel):
    kind: str
    earned: float
    possible: float
    counted: bool
    how: str


class TrainingPracticeScore(BaseModel):
    practice_score: float
    marks: int
    label: Literal["Practice score counted from the answer's pattern. It is not UPSC marks."] = (
        "Practice score counted from the answer's pattern. It is not UPSC marks."
    )
    components: list[ScoreComponent]


class Lack(BaseModel):
    kind: str
    text: str
    mine: str
    basis: str


class GuidanceStep(BaseModel):
    step: str
    change: str


class ReviewDot(BaseModel):
    id: str
    kind: str
    title: str
    review: str
    quote: str | None = None
    char_start: int | None = None
    char_end: int | None = None
    placed: bool = False
    page: int | None = None
    box: tuple[int, int, int, int] | None = None
    page_width: int | None = None
    page_height: int | None = None


class CorpusPerspective(BaseModel):
    """Coverage counted from the collected copies' manifest (2026-12-28).

    Metadata only: the copies are scanned handwritten coaching test-series
    booklets, so no intro/structure/directive pattern is claimed from them.
    Those patterns are counted only from answer text given to the engine.
    """

    copies: int
    toppers: int
    years: str
    by_year: dict[str, int]
    by_paper: dict[str, int]
    optional_subjects: dict[str, int]
    median_booklet_pages: dict[str, int]
    gaps: list[str]
    note: str
    focus: str | None = None
    focus_copies: int | None = None


# Counted from manifest-combined-204.csv (204 copies: the first 36 plus 168
# added 2026-12-28). Coaching-hosted public test-series copies; UPSC does not
# publish evaluated Mains copies.
_CORPUS_BY_YEAR = {
    "2013": 2, "2014": 3, "2015": 10, "2016": 10, "2017": 12, "2018": 13,
    "2019": 7, "2020": 14, "2021": 10, "2022": 18, "2023": 38, "2024": 31,
    "2025": 36,
}  # fmt: skip
_CORPUS_BY_PAPER = {"GS1": 23, "GS2": 26, "GS3": 27, "GS4": 27, "Essay": 31, "Optional": 65, "GS": 5}
_CORPUS_OPTIONALS = {
    "Public Administration": 11, "Mathematics": 10, "Sociology": 9, "PSIR": 9,
    "History": 8, "Anthropology": 5, "Philosophy": 5, "Economics": 4,
    "Geography": 3, "Medical Science": 1,
}  # fmt: skip
_CORPUS_GAPS = [
    "No 2010-2012 topper copy was found free and public; coverage starts 2013.",
    "2013-2014 and 2019 are thin (2, 3 and 7 copies); most indexed copies "
    "from those years sit on a dead coaching CDN.",
    "No qualifying English/Hindi (Paper A/B) topper copy was found anywhere.",
    "No free public optional copy for Law, literature, Commerce, Psychology, "
    "Agriculture or engineering optionals; Geography has only 3 copies.",
    "Optional Paper I vs II is not labelled by most sources, so it is not guessed.",
]


def corpus_perspective(paper: str | None = None, optional_subject: str | None = None) -> CorpusPerspective:
    focus, focus_copies = None, None
    if optional_subject:
        focus = f"Optional {optional_subject}"
        focus_copies = _CORPUS_OPTIONALS.get(optional_subject, 0)
    elif paper:
        focus = paper
        focus_copies = _CORPUS_BY_PAPER.get(paper, 0)
    return CorpusPerspective(
        copies=204,
        toppers=107,
        years="2013-2025",
        by_year=dict(_CORPUS_BY_YEAR),
        by_paper=dict(_CORPUS_BY_PAPER),
        optional_subjects=dict(_CORPUS_OPTIONALS),
        median_booklet_pages={"GS1": 54, "GS2": 54, "GS3": 54, "GS4": 59, "Essay": 30, "Optional": 51},
        gaps=list(_CORPUS_GAPS),
        note=(
            "Counted from the manifest of 204 collected copies (107 toppers, "
            "2013-2025): coaching test-series booklets, not UPSC evaluated "
            "copies. The answers are handwritten scans, so introduction, "
            "structure and directive patterns are counted only from answer "
            "text given here, never claimed from the corpus itself."
        ),
        focus=focus,
        focus_copies=focus_copies,
    )


class AnalysisReport(BaseModel):
    basis: Literal["topper-text", "marks-and-directive"]
    basis_note: str
    topper_label: str | None = None
    mine: AnswerMetrics
    topper: AnswerMetrics | None = None
    score: TrainingPracticeScore
    lacks: list[Lack]
    guidance: list[GuidanceStep]
    dots: list[ReviewDot]
    corpus: CorpusPerspective = Field(default_factory=corpus_perspective)


def _ratio(mine: float, basis: float) -> float:
    return 1.0 if basis <= 0 else min(mine / basis, 1.0)


def compare_answers(
    *,
    question: str,
    marks: int,
    mine: str,
    topper_text: str | None = None,
    topper_label: str | None = None,
    paper: str | None = None,
    optional_subject: str | None = None,
) -> AnalysisReport:
    """My counted pattern against the topper basis (or marks+directive alone)."""
    my = analyse_answer(mine, question=question, marks=marks)
    top = (
        analyse_answer(topper_text, question=question, marks=marks)
        if topper_text and topper_text.strip()
        else None
    )
    components: list[ScoreComponent] = []

    # Word count fit (15): full inside the 80-110% band, proportional outside.
    if my.word_band == "within":
        fit = 1.0
    elif my.word_band == "under":
        fit = my.word_count / round(my.target_words * 0.8) if my.target_words else 0.0
    else:
        fit = round(my.target_words * 1.1) / my.word_count if my.word_count else 0.0
    components.append(
        ScoreComponent(
            kind="word-count",
            earned=round(15 * max(min(fit, 1.0), 0.0), 2),
            possible=15,
            counted=True,
            how=f"{my.word_count} words for {marks} marks; the band is "
            f"{round(my.target_words * 0.8)}-{round(my.target_words * 1.1)} of {my.target_words}.",
        )
    )

    # Directive response (25): needs met out of needs the directive calls for.
    needs = len(my.directive.met) + len(my.directive.missing)
    if needs:
        components.append(
            ScoreComponent(
                kind="directive",
                earned=round(25 * len(my.directive.met) / needs, 2),
                possible=25,
                counted=True,
                how=f"“{' '.join(my.directive.names)}” calls for {needs} kinds of wording; "
                f"{len(my.directive.met)} found in the answer.",
            )
        )
    else:
        components.append(
            ScoreComponent(
                kind="directive",
                earned=0,
                possible=25,
                counted=False,
                how="No directive word was recognised, so this part is not counted.",
            )
        )

    # Structure (20): separate intro/conclusion, points or body paragraphs,
    # measured against the topper's counted structure when there is one.
    structure_parts = [
        (my.structure.paragraphs >= 3, "introduction, body and conclusion stand apart"),
        (
            my.structure.points >= (top.structure.points if top and top.structure.points else 3)
            or (not top and my.structure.body_paragraphs >= 2),
            f"{my.structure.points} points"
            + (f" against the topper's {top.structure.points}" if top else ""),
        ),
        (
            my.intro.share_percent <= 25,
            f"introduction is {my.intro.share_percent}% of the answer",
        ),
        (
            my.conclusion.style in ("judgement", "way-forward"),
            f"conclusion style counted as {my.conclusion.style}",
        ),
    ]
    components.append(
        ScoreComponent(
            kind="structure",
            earned=round(20 * sum(ok for ok, _ in structure_parts) / len(structure_parts), 2),
            possible=20,
            counted=True,
            how="; ".join(text for _, text in structure_parts) + ".",
        )
    )

    # Fact density (20): against the topper's density, else two claims is full.
    if top:
        fact_fit = _ratio(my.facts.per_100_words, top.facts.per_100_words)
        fact_how = (
            f"{my.facts.claims} fact sentences ({my.facts.per_100_words} per 100 words) "
            f"against the topper's {top.facts.claims} ({top.facts.per_100_words} per 100 words)."
        )
    else:
        fact_fit = min(my.facts.claims / 2, 1.0)
        fact_how = f"{my.facts.claims} fact sentences found; two or more counts in full."
    components.append(
        ScoreComponent(kind="facts", earned=round(20 * fact_fit, 2), possible=20, counted=True, how=fact_how)
    )

    # Diagram (10): counted only when the basis has one or the answer does.
    diagram_counted = bool((top and top.diagram.mentioned) or my.diagram.mentioned)
    components.append(
        ScoreComponent(
            kind="diagram",
            earned=10.0 if my.diagram.mentioned else 0.0,
            possible=10,
            counted=diagram_counted,
            how=(
                f"The topper's answer mentions {', '.join(top.diagram.kinds)}; "
                f"yours mentions {', '.join(my.diagram.kinds) or 'none'}."
                if top
                else f"Your answer mentions {', '.join(my.diagram.kinds) or 'no diagram, map or table'}."
            )
            + ("" if diagram_counted else " Neither side has one, so this part is not counted."),
        )
    )

    # Language (10): long sentences.
    components.append(
        ScoreComponent(
            kind="language",
            earned=round(10 * max(1 - my.long_sentences / max(my.sentences, 1), 0.0), 2),
            possible=10,
            counted=True,
            how=f"{my.long_sentences} of {my.sentences} sentences run over {LONG_SENTENCE} words; "
            f"the average sentence is {my.average_sentence_words} words.",
        )
    )

    counted = [c for c in components if c.counted]
    earned = sum(c.earned for c in counted)
    possible = sum(c.possible for c in counted)
    score = TrainingPracticeScore(
        practice_score=round(marks * earned / possible, 1) if possible else 0.0,
        marks=marks,
        components=components,
    )
    lacks, guidance, dots = _review(question, mine, my, top)
    corpus = corpus_perspective(paper=paper, optional_subject=optional_subject)
    focus_line = f"For {corpus.focus} the corpus holds {corpus.focus_copies} copies; " if corpus.focus else ""
    guidance.append(
        GuidanceStep(
            step="corpus",
            change=(
                f"{focus_line}read across years, not one topper: 204 copies, "
                "2013-2025 (GS1 23, GS2 26, GS3 27, GS4 27, Essay 31, "
                "Optional 65 across ten subjects). 2019 is thin and there is "
                "no 2010-2012 or qualifying-paper copy, so do not treat one "
                "year's style as the pattern."
            ),
        )
    )
    return AnalysisReport(
        basis="topper-text" if top else "marks-and-directive",
        basis_note=(
            f"Counted against {topper_label or 'the topper answer'} for the same question."
            if top
            else "No topper text was added, so this is counted against the marks and "
            "the directive alone. Add the topper's answer text for the full comparison."
        ),
        topper_label=topper_label,
        mine=my,
        topper=top,
        score=score,
        lacks=lacks,
        guidance=guidance,
        dots=dots,
        corpus=corpus,
    )


def _anchor(text: str, quote: str | None) -> tuple[int, int] | None:
    if not quote:
        return None
    start = text.find(quote)
    return (start, start + len(quote)) if start >= 0 and text.find(quote, start + 1) < 0 else None


def _review(
    question: str, mine: str, my: AnswerMetrics, top: AnswerMetrics | None
) -> tuple[list[Lack], list[GuidanceStep], list[ReviewDot]]:
    lacks: list[Lack] = []
    guidance: list[GuidanceStep] = []
    dots: list[ReviewDot] = []

    def dot(kind: str, title: str, review: str, quote: str | None) -> None:
        span = _anchor(mine, quote)
        dots.append(
            ReviewDot(
                id=f"dot-{len(dots) + 1}",
                kind=kind,
                title=title,
                review=review,
                quote=quote if span else None,
                char_start=span[0] if span else None,
                char_end=span[1] if span else None,
            )
        )

    # Introduction
    if top:
        intro_change = (
            f"Write the introduction the topper's way: {' → '.join(top.intro.template) or top.intro.style}, "
            f"about {top.intro.words} words ({top.intro.share_percent}%). "
            f"Yours is {my.intro.words} words ({my.intro.share_percent}%), counted as {my.intro.style}."
        )
    else:
        intro_change = (
            f"Keep the introduction near {round(my.target_words * 0.12)} words: define the key term, "
            f"add one fact, link to the question. Yours is {my.intro.words} words "
            f"({my.intro.share_percent}%), counted as {my.intro.style}."
        )
    guidance.append(GuidanceStep(step="introduction", change=intro_change))
    if my.intro.share_percent > 25 or (top and my.intro.words > top.intro.words * 1.5):
        lacks.append(
            Lack(
                kind="introduction",
                text="The introduction takes too much of the answer.",
                mine=f"{my.intro.words} words, {my.intro.share_percent}%",
                basis=f"{top.intro.words} words, {top.intro.share_percent}%" if top else "about 12%",
            )
        )
    dot("introduction", "Introduction", intro_change, my.intro.quote)

    # Structure
    if top:
        structure_change = (
            f"Use the topper's structure: {top.structure.paragraphs} paragraphs, "
            f"{top.structure.points} points, {top.structure.headings} headings. "
            f"Yours has {my.structure.paragraphs} paragraphs, {my.structure.points} points, "
            f"{my.structure.headings} headings."
        )
    else:
        structure_change = (
            f"Separate introduction, body and conclusion, and put the body in points. "
            f"Yours has {my.structure.paragraphs} paragraphs and {my.structure.points} points."
        )
    guidance.append(GuidanceStep(step="structure", change=structure_change))
    if top and my.structure.points < top.structure.points:
        lacks.append(
            Lack(
                kind="structure",
                text="Fewer points than the topper's answer.",
                mine=f"{my.structure.points} points",
                basis=f"{top.structure.points} points",
            )
        )
    body_quote = next((p for p in paragraphs(mine)[1:-1] if p.strip()), None)
    dot("structure", "Structure", structure_change, sentences(body_quote)[0] if body_quote else None)

    # Directive
    if my.directive.missing:
        lacks.append(
            Lack(
                kind="directive",
                text="The directive is not fully answered: " + " ".join(my.directive.missing),
                mine=f"{len(my.directive.met)} of "
                f"{len(my.directive.met) + len(my.directive.missing)} kinds of wording found",
                basis=f"“{' '.join(my.directive.names)}”" if my.directive.names else "the question",
            )
        )
        guidance.append(
            GuidanceStep(
                step="directive",
                change="Answer the directive word directly: " + " ".join(my.directive.missing),
            )
        )
        dot("directive", "Directive", " ".join(my.directive.missing), my.conclusion.quote or None)
    if my.directive.missing_question_terms:
        lacks.append(
            Lack(
                kind="directive-terms",
                text="Words of the question the answer never uses: "
                + ", ".join(my.directive.missing_question_terms),
                mine="not used",
                basis="in the question",
            )
        )

    # Facts
    if top:
        facts_change = (
            f"Carry points with facts at the topper's density: {top.facts.claims} fact sentences "
            f"({top.facts.per_100_words} per 100 words). Yours has {my.facts.claims} "
            f"({my.facts.per_100_words} per 100 words). Verify every figure yourself before use."
        )
    else:
        facts_change = (
            f"Add a figure, date, law or named report to carry a point. "
            f"{my.facts.claims} fact sentences were found. Verify every figure yourself."
        )
    guidance.append(GuidanceStep(step="facts", change=facts_change))
    if (top and my.facts.per_100_words < top.facts.per_100_words) or (not top and my.facts.claims == 0):
        lacks.append(
            Lack(
                kind="facts",
                text="Fact density is below the basis.",
                mine=f"{my.facts.claims} fact sentences, {my.facts.per_100_words} per 100 words",
                basis=(
                    f"{top.facts.claims} fact sentences, {top.facts.per_100_words} per 100 words"
                    if top
                    else "at least one figure, date or law"
                ),
            )
        )
    dot("facts", "Facts", facts_change, my.facts.examples[0] if my.facts.examples else None)

    # Diagram
    if top and top.diagram.mentioned and not my.diagram.mentioned:
        lacks.append(
            Lack(
                kind="diagram",
                text=f"The topper's answer uses a {', '.join(top.diagram.kinds)}; yours has none.",
                mine="none mentioned",
                basis=", ".join(top.diagram.kinds),
            )
        )
        guidance.append(
            GuidanceStep(
                step="diagram",
                change=f"Draw the {top.diagram.kinds[0]} the topper used, in the body where the "
                "point it carries is made, and label it in one line.",
            )
        )
        dot(
            "diagram",
            "Diagram",
            f"The topper's answer mentions a {', '.join(top.diagram.kinds)}. "
            "Nothing in your answer mentions one, so there is no place to pin this on the scan.",
            None,
        )
    elif my.diagram.mentioned:
        dot(
            "diagram",
            "Diagram",
            f"Your answer mentions a {', '.join(my.diagram.kinds)}. "
            "Typed text cannot show whether it is drawn well; check the scan.",
            my.diagram.quote,
        )

    # Conclusion
    if top:
        conclusion_change = (
            f"Close the topper's way: a {top.conclusion.style} conclusion of about "
            f"{top.conclusion.words} words. Yours is counted as {my.conclusion.style} "
            f"({my.conclusion.words} words)."
        )
    else:
        conclusion_change = (
            "Close with a judgement and a way forward in the last paragraph. "
            f"Yours is counted as {my.conclusion.style}."
        )
    guidance.append(GuidanceStep(step="conclusion", change=conclusion_change))
    if my.conclusion.style not in ("judgement", "way-forward"):
        lacks.append(
            Lack(
                kind="conclusion",
                text="The conclusion does not close with a judgement or way forward.",
                mine=my.conclusion.style,
                basis=top.conclusion.style if top else "judgement or way-forward",
            )
        )
    dot("conclusion", "Conclusion", conclusion_change, my.conclusion.quote or None)

    # Word count
    if my.word_band != "within":
        lacks.append(
            Lack(
                kind="word-count",
                text=f"The answer is {my.word_band} the word band for {my.marks} marks.",
                mine=f"{my.word_count} words",
                basis=f"{round(my.target_words * 0.8)}-{round(my.target_words * 1.1)} words",
            )
        )
        guidance.append(
            GuidanceStep(
                step="word-count",
                change=f"Write {my.target_words} words for {my.marks} marks "
                f"({round(my.target_words * 0.8)}-{round(my.target_words * 1.1)} is the band). "
                f"Yours is {my.word_count}.",
            )
        )
        over_quote = None
        if my.word_band == "over":
            seen = 0
            for piece in sentences(mine):
                seen += len(piece.split())
                if seen > round(my.target_words * 1.1):
                    over_quote = piece
                    break
        dot(
            "word-count",
            "Word count",
            f"{my.word_count} words for {my.marks} marks; the band is "
            f"{round(my.target_words * 0.8)}-{round(my.target_words * 1.1)}.",
            over_quote,
        )

    if my.long_sentences:
        longest = max(sentences(mine), key=lambda s: len(s.split()), default=None)
        dot(
            "language",
            "Long sentence",
            f"{my.long_sentences} sentence(s) run over {LONG_SENTENCE} words. Split the longest.",
            longest,
        )
    return lacks, guidance, dots


def _normalised_offsets(text: str) -> tuple[str, list[int]]:
    """Whitespace-only normalization with an exact raw-character provenance map."""
    parts: list[str] = []
    offsets: list[int] = []
    for token in re.finditer(r"\S+", text):
        if parts:
            parts.append(" ")
            offsets.append(token.start() - 1)
        parts.append(token.group())
        offsets.extend(range(token.start(), token.end()))
    return "".join(parts), offsets


def _pin_word(page: ocr.OcrPage, start: int, end: int) -> ocr.OcrWord | None:
    """All non-space characters must have exactly one actual, valid OCR word."""
    covering = sorted(
        (w for w in page.words if w.start < end and w.end > start),
        key=lambda w: (w.start, w.end),
    )
    used = [0] * (end - start)
    first = None
    for word in covering:
        x, y, width, height = word.box
        if (
            not 0 <= word.start < word.end <= len(page.text)
            or page.text[word.start:word.end] != word.text
            or min(x, y) < 0 or min(width, height) <= 0
            or (page.width > 0 and x + width > page.width)
            or (page.height > 0 and y + height > page.height)
        ):
            return None
        if word.start <= start < word.end:
            if first is not None:
                return None
            first = word
        for i in range(max(start, word.start), min(end, word.end)):
            used[i - start] += 1
    if first is None or any(
        count > 1 or (count != 1 and not char.isspace())
        for char, count in zip(page.text[start:end], used, strict=True)
    ):
        return None
    return first


def place_dots(
    dots: list[ReviewDot], pages: list[ocr.OcrPage], *, answer: str | None = None
) -> list[ReviewDot]:
    """Prove the intended full quote against the current complete OCR transcript.

    Corrected or different text, repeated quotes, cross-page quotes, and
    incomplete word coverage intentionally stay in the unplaced list.
    """
    unplaced = {
        "placed": False, "page": None, "box": None,
        "page_width": None, "page_height": None,
    }
    def empty(dot: ReviewDot) -> ReviewDot:
        return dot.model_copy(update=unplaced)
    if answer is None:
        return [empty(dot) for dot in dots]
    normalised, answer_offsets = _normalised_offsets(answer)
    scans: list[tuple[ocr.OcrPage, str, list[int], int]] = []
    cursor = 0
    for page in pages:
        text, offsets = _normalised_offsets(page.text)
        if text:
            scans.append((page, text, offsets, cursor))
            cursor += len(text) + 1
    if not normalised or normalised != " ".join(text for _, text, _, _ in scans):
        return [empty(dot) for dot in dots]
    if len({page.page for page, _, _, _ in scans}) != len(scans):
        return [empty(dot) for dot in dots]
    result = []
    for dot in dots:
        fallback = empty(dot)
        if not dot.quote or dot.char_start is None or dot.char_end is None:
            result.append(fallback)
            continue
        start, end = dot.char_start, dot.char_end
        needle, _ = _normalised_offsets(dot.quote)
        if not needle or not 0 <= start < end <= len(answer):
            result.append(fallback)
            continue
        if _normalised_offsets(answer[start:end])[0] != needle:
            result.append(fallback)
            continue
        at = normalised.find(needle)
        if (
            at < 0 or normalised.find(needle, at + 1) >= 0
            or answer_offsets[at] != start
            or answer_offsets[at + len(needle) - 1] != end - 1
        ):
            result.append(fallback)
            continue
        for page, text, offsets, base in scans:
            local = at - base
            if not 0 <= local or local + len(needle) > len(text):
                continue
            if text[local:local+len(needle)] != needle:
                break
            lo, hi = offsets[local], offsets[local + len(needle) - 1] + 1
            word = _pin_word(page, lo, hi)
            if word is not None:
                fallback = dot.model_copy(update={
                    "placed": True, "page": page.page, "box": word.box,
                    "page_width": page.width or None, "page_height": page.height or None,
                })
            break
        result.append(fallback)
    return result


# ------------------------------------------------------------ persistence


class TrainingIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    topic: str = Field(min_length=1, max_length=200)
    question: str = Field(min_length=1, max_length=6000)
    marks: int = Field(ge=1, le=100)
    user_name: str = Field(default="You", min_length=1, max_length=80)
    topper_label: str | None = Field(default=None, max_length=200)
    topper_copy_key: str | None = Field(default=None, max_length=64)
    topper_page: int | None = Field(default=None, ge=1, le=10_000)
    topper_copy_id: int | None = Field(default=None, ge=1)  # a saved topper-diff copy
    topper_text: str | None = Field(default=None, max_length=MAX_TEXT)


class TrainingAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    answer: str = Field(min_length=1, max_length=MAX_TEXT)


class TrainingScanIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=1, max_length=MAX_ENCODED)


class TrainingAcceptIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_scan_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    expected_training_updated_at: str = Field(min_length=1, max_length=64)


class ScanPageOut(BaseModel):
    page: int
    kind: str
    width: int
    height: int
    ocr_text: str
    confidence: float | None
    words: list[ocr.OcrWord]


class ScanOut(BaseModel):
    training_id: int
    revision: str
    ocr_status: Literal["read", "unavailable", "none"]
    limitations: str
    pages: list[ScanPageOut]


class TrainingOut(BaseModel):
    id: int
    topic: str
    question: str
    marks: int
    target_words: int
    user_name: str
    topper_label: str | None
    topper_copy_key: str | None
    topper_page: int | None
    topper_text: str | None
    user_answer: str
    status: Literal["draft", "analysed"]
    analysis: AnalysisReport | None
    scan: ScanOut | None
    created_at: str
    updated_at: str


class TrainingList(BaseModel):
    items: list[TrainingOut]


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _clean(text: str | None) -> str | None:
    if text is None:
        return None
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return None
    if any((ord(ch) < 32 and ch not in "\t\n") or 127 <= ord(ch) <= 159 for ch in cleaned):
        raise TrainingError("Text must be plain text without control characters.")
    return cleaned[:MAX_TEXT]


def _source_page_count(raw: bytes, kind: str) -> int:
    try:
        count = ocr.pdf_page_count(raw) if kind == "pdf" else 1
    except ValueError:
        raise TrainingError("Could not check all scan pages. Choose a readable PDF.") from None
    if not 1 <= count <= MAX_SCAN_PAGES:
        raise TrainingError("Choose a scan of at most three pages; no pages will be silently omitted.")
    return count


def _complete_scan(pages: list[ocr.OcrPage] | list[ScanPageOut], count: int) -> bool:
    """All real source pages must have bounded, nonempty OCR. No prefix acceptance."""
    if [p.page for p in pages] != list(range(1, count + 1)):
        return False
    texts = [p.text if isinstance(p, ocr.OcrPage) else p.ocr_text for p in pages]
    return (
        all(p.words and text.strip() for p, text in zip(pages, texts, strict=True))
        and len("\n\n".join(texts)) <= MAX_TEXT
    )


def _scan_out(conn: sqlite3.Connection, training_id: int) -> ScanOut | None:
    rows = conn.execute(
        "select * from topper_training_scan where training_id=? order by page", (training_id,)
    ).fetchall()
    if not rows:
        return None
    intact = all(
        len(row["content"]) == row["byte_size"]
        and hashlib.sha256(row["content"]).hexdigest() == row["sha256"]
        for row in rows
    )
    pages = [
        ScanPageOut(
            page=row["page"],
            kind=row["kind"],
            width=row["width"],
            height=row["height"],
            ocr_text=row["ocr_text"] if intact else "",
            confidence=row["confidence"] if intact else None,
            words=[ocr.OcrWord(**w) for w in json.loads(row["words_json"])] if intact else [],
        )
        for row in rows
    ]
    # An old database may hold only the prefix of a multi-page PDF. Validate
    # its saved bytes as well as every stored page before exposing OCR as read.
    read = False
    if intact and any(page.ocr_text or page.words for page in pages):
        try:
            count = _source_page_count(rows[0]["content"], rows[0]["kind"])
            read = (
                all(row["sha256"] == rows[0]["sha256"] and row["kind"] == rows[0]["kind"] for row in rows)
                and _complete_scan(pages, count)
            )
        except TrainingError:
            pass
    if not read:
        pages = [
            page.model_copy(update={"ocr_text": "", "confidence": None, "words": []})
            for page in pages
        ]
    revision = hashlib.sha256(json.dumps({
        "training_id": training_id,
        "scan_rows": [
            {k: row[k] for k in ("id", "page", "kind", "sha256", "byte_size", "width", "height",
                                "ocr_text", "words_json", "confidence", "created_at")}
            for row in rows
        ],
    }, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    return ScanOut(
        training_id=training_id,
        revision=revision,
        ocr_status="read" if read else "unavailable",
        limitations=(
            "Stored scan could not be checked against its saved source; upload it again."
            if not intact
            else "Local OCR machine reading; handwriting accuracy is unverified. "
            "Correct the text before trusting the counts."
            if read
            else "The scan is kept, but a complete, bounded local OCR transcript is unavailable. "
            "Type the full answer instead; partial OCR cannot be accepted or used for review dots."
        ),
        pages=pages,
    )


def _pages(scan: ScanOut | None) -> list[ocr.OcrPage]:
    return [
        ocr.OcrPage(
            page=p.page, text=p.ocr_text, confidence=p.confidence,
            width=p.width, height=p.height, words=p.words,
        )
        for p in scan.pages
    ] if scan and scan.ocr_status == "read" else []


def _legacy_partial_answer(conn: sqlite3.Connection, row: sqlite3.Row, scan: ScanOut | None) -> bool:
    if scan is None or scan.ocr_status == "read" or not row["user_answer"].strip():
        return False
    old_text = "\n\n".join(
        item["ocr_text"] for item in conn.execute(
            "select ocr_text from topper_training_scan where training_id=? order by page",
            (row["id"],),
        ) if item["ocr_text"].strip()
    ).strip()
    # Previous versions silently accepted this exact truncated transcript.
    # Without provenance we cannot distinguish it from identical typed text.
    return bool(old_text and row["user_answer"] == old_text[:MAX_TEXT])


def _out(conn: sqlite3.Connection, row: sqlite3.Row) -> TrainingOut:
    scan = _scan_out(conn, row["id"])
    incomplete = _legacy_partial_answer(conn, row, scan)
    analysis = (AnalysisReport.model_validate_json(row["analysis_json"])
                if row["analysis_json"] and not incomplete else None)
    if analysis is not None:
        # Old saved reports may predate the scan replacement fix. Re-prove pins
        # against the current answer and scan, without rewriting/rescoring.
        analysis = analysis.model_copy(update={
            "dots": place_dots(analysis.dots, _pages(scan), answer=row["user_answer"])
        })
    return TrainingOut(
        id=row["id"],
        topic=row["topic"],
        question=row["question"],
        marks=row["marks"],
        target_words=target_words(row["marks"]),
        user_name=row["user_name"],
        topper_label=row["topper_label"],
        topper_copy_key=row["topper_copy_key"],
        topper_page=row["topper_page"],
        topper_text=row["topper_text"],
        user_answer=row["user_answer"],
        status="draft" if incomplete else row["status"],
        analysis=analysis,
        scan=scan,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row(conn: sqlite3.Connection, training_id: int) -> sqlite3.Row:
    row = conn.execute("select * from topper_training where id=?", (training_id,)).fetchone()
    if row is None:
        raise KeyError(training_id)
    return row


def create_training(conn: sqlite3.Connection, body: TrainingIn) -> TrainingOut:
    topper_text = _clean(body.topper_text)
    label = (body.topper_label or "").strip() or None
    if body.topper_copy_id is not None:
        copy = conn.execute(
            "select title, reference_text from topper_copy where id=?", (body.topper_copy_id,)
        ).fetchone()
        if copy is None:
            raise KeyError(body.topper_copy_id)
        if topper_text is None:
            topper_text = copy["reference_text"]
        label = label or copy["title"]
    now = _now()
    cur = conn.execute(
        "insert into topper_training(topic,question,marks,user_name,topper_label,topper_copy_key,"
        "topper_page,topper_text,user_answer,status,analysis_json,created_at,updated_at) "
        "values (?,?,?,?,?,?,?,?,?,'draft',null,?,?)",
        (
            body.topic.strip(),
            body.question.strip(),
            body.marks,
            body.user_name.strip() or "You",
            label,
            body.topper_copy_key,
            body.topper_page,
            topper_text,
            "",
            now,
            now,
        ),
    )
    return _out(conn, _row(conn, cur.lastrowid))


def list_trainings(conn: sqlite3.Connection) -> TrainingList:
    rows = conn.execute("select * from topper_training order by id desc limit 100").fetchall()
    return TrainingList(items=[_out(conn, row) for row in rows])


def get_training(conn: sqlite3.Connection, training_id: int) -> TrainingOut:
    return _out(conn, _row(conn, training_id))


def save_answer(conn: sqlite3.Connection, training_id: int, body: TrainingAnswerIn) -> TrainingOut:
    _row(conn, training_id)
    answer = _clean(body.answer)
    if answer is None:
        raise TrainingError("Write your answer first.")
    conn.execute(
        "update topper_training set user_answer=?, status='draft', analysis_json=null, "
        "updated_at=? where id=?",
        (answer, _now(), training_id),
    )
    return _out(conn, _row(conn, training_id))


def analyse_training(conn: sqlite3.Connection, training_id: int) -> AnalysisReport:
    row = _row(conn, training_id)
    if not row["user_answer"].strip():
        raise TrainingError("Write or accept your scanned answer before the analysis.")
    scan = _scan_out(conn, training_id)
    if _legacy_partial_answer(conn, row, scan):
        raise TrainingError("Complete or correct the incomplete scan transcript before analysis.")
    report = compare_answers(
        question=row["question"],
        marks=row["marks"],
        mine=row["user_answer"],
        topper_text=row["topper_text"],
        topper_label=row["topper_label"],
    )
    report = report.model_copy(update={
        "dots": place_dots(report.dots, _pages(scan), answer=row["user_answer"])
    })
    conn.execute(
        "update topper_training set status='analysed', analysis_json=?, updated_at=? where id=?",
        (report.model_dump_json(), _now(), training_id),
    )
    return report


def _detect(title: str, raw: bytes) -> str:
    suffix = title.lower().rsplit(".", 1)[-1] if "." in title else ""
    kind = _KINDS.get("." + suffix)
    magic = (
        raw.startswith(b"%PDF-")
        if kind == "pdf"
        else raw.startswith(b"\x89PNG\r\n\x1a\n")
        if kind == "png"
        else raw.startswith(b"\xff\xd8\xff")
        if kind == "jpeg"
        else False
    )
    if kind is None or not magic:
        raise TrainingError("Choose a PDF, PNG or JPEG scan whose contents match its name.")
    return kind


def _read_scan(raw: bytes, kind: str) -> list[ocr.OcrPage]:
    """OCR every actual source page, or keep only the original scan."""
    count = _source_page_count(raw, kind)
    suffix = {"pdf": ".pdf", "png": ".png", "jpeg": ".jpg"}[kind]
    pages: list[ocr.OcrPage] = []
    with tempfile.TemporaryDirectory(prefix="jarvis-training-scan-") as directory:
        path = Path(directory) / f"scan{suffix}"
        path.write_bytes(raw)
        for page_number in range(1, count + 1):
            try:
                with ocr.preview_lease():
                    page = ocr.recognise(path, page=page_number, single_block=True, timeout=60)
            except (ocr.OcrUnavailable, ValueError):
                return []
            if page.page != page_number or not page.text.strip() or not page.words:
                return []
            pages.append(page)
    return pages if _complete_scan(pages, count) else []


def prepare_scan(body: TrainingScanIn) -> tuple[bytes, str, list[ocr.OcrPage]]:
    """Decode and OCR a scan. Slow, so callers run it outside the app lock."""
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
    except ValueError:
        raise TrainingError("Invalid file bytes.") from None
    if not 1 <= len(raw) <= MAX_BYTES:
        raise TrainingError("Choose a scan of 8 MB or less.")
    kind = _detect(body.title, raw)
    return raw, kind, _read_scan(raw, kind)


def store_scan(
    conn: sqlite3.Connection,
    training_id: int,
    raw: bytes,
    kind: str,
    pages: list[ocr.OcrPage],
) -> ScanOut:
    count = _source_page_count(raw, kind)
    if pages and not _complete_scan(pages, count):
        pages = []
    with transaction(conn):
        _row(conn, training_id)
        digest = hashlib.sha256(raw).hexdigest()
        conn.execute("delete from topper_training_scan where training_id=?", (training_id,))
        if pages:
            for page in pages:
                conn.execute(
                    "insert into topper_training_scan(training_id,page,kind,sha256,byte_size,content,"
                    "width,height,ocr_text,words_json,confidence,created_at) "
                    "values (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        training_id,
                        page.page,
                        kind,
                        digest,
                        len(raw),
                        raw,
                        page.width,
                        page.height,
                        page.text[:MAX_TEXT],
                        json.dumps([w.model_dump() for w in page.words if 0 <= w.start < w.end <= MAX_TEXT
                                    and page.text[w.start:w.end] == w.text]),
                        page.confidence,
                        _now(),
                    ),
                )
        else:
            for page in range(1, count + 1):
                conn.execute(
                    "insert into topper_training_scan(training_id,page,kind,sha256,byte_size,content,"
                    "width,height,ocr_text,words_json,confidence,created_at) "
                    "values (?,?,?,?,?,?,0,0,'','[]',null,?)",
                    (training_id, page, kind, digest, len(raw), raw, _now()),
                )
        conn.execute(
            "update topper_training set status='draft', analysis_json=null, updated_at=? where id=?",
            (_now(), training_id),
        )
        scan = _scan_out(conn, training_id)
        assert scan is not None
        return scan


class TrainingConflict(TrainingError):
    """The training changed while local OCR was reading; review it again."""


def scan_revision(conn: sqlite3.Connection, training_id: int) -> tuple:
    row = tuple(_row(conn, training_id))
    scans = tuple(tuple(item) for item in conn.execute(
        "select id,page,sha256,created_at from topper_training_scan where training_id=? order by page",
        (training_id,),
    ))
    return row, scans


def upload_scan(conn: sqlite3.Connection, training_id: int, body: TrainingScanIn) -> ScanOut:
    before = scan_revision(conn, training_id)
    raw, kind, pages = prepare_scan(body)
    if scan_revision(conn, training_id) != before:
        raise TrainingConflict("Training changed during OCR. Review and try again.")
    return store_scan(conn, training_id, raw, kind, pages)


def accept_scan_text(
    conn: sqlite3.Connection, training_id: int, body: TrainingAcceptIn
) -> TrainingOut:
    """Accept only the exact displayed OCR and training revision; never automatic."""
    with transaction(conn):
        row = _row(conn, training_id)
        scan = _scan_out(conn, training_id)
        if (
            scan is None or scan.revision != body.expected_scan_revision
            or row["updated_at"] != body.expected_training_updated_at
        ):
            raise TrainingConflict("The scan or training changed. Review the current OCR again.")
        if scan.ocr_status != "read":
            raise TrainingError("A complete OCR transcript is unavailable. Type the full answer instead.")
        text = _clean("\n\n".join(p.ocr_text for p in scan.pages if p.ocr_text.strip()))
        if text is None:
            raise TrainingError("A complete OCR transcript is unavailable. Type the full answer instead.")
        conn.execute(
            "update topper_training set user_answer=?, status='draft', analysis_json=null, "
            "updated_at=? where id=?",
            (text, _now(), training_id),
        )
        return _out(conn, _row(conn, training_id))


class ScanFileOut(BaseModel):
    revision: str
    kind: str
    media_type: str
    content_base64: str


def scan_file(conn: sqlite3.Connection, training_id: int, page: int) -> ScanFileOut:
    row = conn.execute(
        "select kind, content, sha256, byte_size from topper_training_scan where training_id=? and page=?",
        (training_id, page),
    ).fetchone()
    if row is None:
        raise KeyError((training_id, page))
    raw = bytes(row["content"])
    if len(raw) != row["byte_size"] or hashlib.sha256(raw).hexdigest() != row["sha256"]:
        raise TrainingError("The local scan could not be checked. Upload it again.")
    scan = _scan_out(conn, training_id)
    if scan is None:
        raise KeyError(training_id)
    return ScanFileOut(
        revision=scan.revision,
        kind=row["kind"],
        media_type=_MEDIA[row["kind"]],
        content_base64=base64.b64encode(raw).decode(),
    )


def delete_training(conn: sqlite3.Connection, training_id: int) -> None:
    if conn.execute("delete from topper_training where id=?", (training_id,)).rowcount == 0:
        raise KeyError(training_id)
