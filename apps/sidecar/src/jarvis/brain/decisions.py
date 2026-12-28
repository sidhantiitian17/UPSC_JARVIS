"""Advisory decisions only: never verify facts, assign tags or change grading."""

import re
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.mains.answer_checks import directives


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    prompt: str = Field(min_length=1, max_length=4000)
    topic: str = Field(default="", max_length=200)
    quote: str = Field(default="", max_length=4000)
    answer: str = Field(default="", max_length=1000)
    # Legacy input only. A request flag cannot approve a decision model.
    ai: StrictBool = False


class StudyDecision(BaseModel):
    value: str
    by: str = "rules"


def words(text: str) -> list[str]:
    return re.findall(r"\w+", unicodedata.normalize("NFC", text).casefold())


_NEGATIONS = {"no", "not", "never", "without", "neither", "nor", "cannot", "नहीं", "नही", "न", "मत", "बिना"}


def _literal_words(text: str) -> list[str]:
    # Keep vowel signs with their base letters and signs and separators inside amounts.
    text = unicodedata.normalize("NFC", text.casefold()).replace("’", "'").replace("n't", " not")
    chars = []
    for i, ch in enumerate(text):
        before_digit = i + 1 < len(text) and text[i + 1].isdigit()
        numeric = (
            (ch == "." and before_digit)
            or (ch == "," and before_digit and i > 0 and text[i - 1].isdigit())
            or (ch in "+-−" and (before_digit or re.match(r"\.\d", text[i + 1 : i + 3])))
        )
        if ch.isalnum() or ch == "_" or numeric or unicodedata.category(ch).startswith("M"):
            chars.append(ch)
        else:
            chars.append(" ")
    return [token for token in "".join(chars).split() if any(c.isalnum() for c in token)]


def _literal_match(answer: str, quote: str) -> str:
    """Whole words in order, ignoring case, spacing and punctuation.

    A substring inside a longer word or number ("art" in "party", "21" in
    "210") is not support; with nothing word-like to compare, abstain.
    """
    wanted, found = _literal_words(answer), _literal_words(quote)
    if not wanted or not found:
        return "unsure"
    span = len(wanted)
    if any(found[i : i + span] == wanted for i in range(len(found) - span + 1)):
        # A positive fragment in a denial is ambiguous. Do not infer scope from punctuation.
        if [w for w in found if w in _NEGATIONS] != [w for w in wanted if w in _NEGATIONS]:
            return "unsure"
        return "literal match"
    return "no literal match"


class DecisionClient:
    """Use rules until a model wins on independently reviewed held-out evidence."""

    def decide(self, body: DecisionInput) -> dict[str, StudyDecision]:
        prompt = words(body.prompt)
        topic = set(words(body.topic))
        overlap = topic.intersection(prompt)
        score = round(4 * len(overlap) / len(topic)) if topic else None
        relevance = StudyDecision(value=str(score) if score is not None else "unsure")
        traps = [word for word in prompt if word in {"always", "only", "never", "all", "none", "every"}]
        grounding = _literal_match(body.answer, body.quote)
        return {
            "syllabus_node": StudyDecision(value=body.topic if topic and overlap == topic else "unsure"),
            "grounded": StudyDecision(value=grounding),
            "directive": StudyDecision(value=next(iter(directives(body.prompt)), "unsure")),
            "trap_flag": StudyDecision(value=", ".join(dict.fromkeys(traps)) or "no extreme modifier"),
            "upsc_relevance": relevance,
        }
