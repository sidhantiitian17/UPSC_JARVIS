"""Advisory decisions only: never verify facts, assign tags or change grading."""

import re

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
    return re.findall(r"\w+", text.casefold())


class DecisionClient:
    """Use rules until a model wins on independently reviewed held-out evidence."""

    def decide(self, body: DecisionInput) -> dict[str, StudyDecision]:
        prompt = words(body.prompt)
        topic = set(words(body.topic))
        overlap = topic.intersection(prompt)
        score = round(4 * len(overlap) / len(topic)) if topic else None
        relevance = StudyDecision(value=str(score) if score is not None else "unsure")
        traps = [word for word in prompt if word in {"always", "only", "never", "all", "none", "every"}]
        grounding = "unsure"
        if body.answer and body.quote:
            grounding = "literal match" if body.answer in body.quote else "no literal match"
        return {
            "syllabus_node": StudyDecision(value=body.topic if topic and overlap == topic else "unsure"),
            "grounded": StudyDecision(value=grounding),
            "directive": StudyDecision(value=next(iter(directives(body.prompt)), "unsure")),
            "trap_flag": StudyDecision(value=", ".join(dict.fromkeys(traps)) or "no extreme modifier"),
            "upsc_relevance": relevance,
        }
