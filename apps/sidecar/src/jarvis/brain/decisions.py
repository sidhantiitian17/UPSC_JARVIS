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


def _literal_match(answer: str, quote: str) -> str:
    """Whole words in order, ignoring case, spacing and punctuation.

    A substring inside a longer word or number ("art" in "party", "21" in
    "210") is not support; with nothing word-like to compare, abstain.
    """
    wanted, found = words(answer), words(quote)
    if not wanted or not found:
        return "unsure"
    span = len(wanted)
    if any(found[i : i + span] == wanted for i in range(len(found) - span + 1)):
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
