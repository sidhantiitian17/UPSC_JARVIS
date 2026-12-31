"""Background jobs handed to Google's Antigravity as whole agent tasks.

Scenarios: specs/antigravity-background-tasks.feature.

Google's terms (section 6, read 31 Dec 2026) permit "using the Antigravity CLI in headless mode" and
calling the unmodified harness "as a tool or subagent from another harness". They forbid "repurposing
the harness to act as a raw model proxy for an external agent loop or inference backend", and using its
OAuth credentials inside third-party software. So this is not an LLMClient provider and never will be:
each job is one named task that agy works on with its own loop, JARVIS only reads the structured
result, and no token is ever read, passed or stored. Bare-model work stays on the Gemini key, Ollama
or OmniRoute, which is also the fallback when Antigravity is not signed in or its quota is used up.

The same gate as the chat applies (antigravity.py): signed in with the owner's own plan, lock test
passed for this program file and version, and switched on by the owner. A headless run gets an empty
folder, the sanitized environment and no tool of this app; the task text tells it to use no tools of
its own. That instruction is not a lock, and the consent text where the plan is switched on already
says this app cannot see every file Antigravity reads.

Never run with the real program; tested against a fake agy.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Callable
from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.brain.agent import plans
from jarvis.brain.agent.plans import PlanError, Saved
from jarvis.llm.types import ProviderError

TIMEOUT = 180.0
MAX_OUTPUT = 256 * 1024
FALLBACK = "This job can run on your Gemini key, Ollama or OmniRoute instead."


class TaskUnavailable(Exception):
    """Antigravity cannot do this job now. The text is safe to show; `kind` says why, for the caller."""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind


@dataclass(frozen=True)
class TaskResult:
    job: str
    data: BaseModel  # validated against the job's output schema
    source: str  # "antigravity" or "fallback"
    tokens_total: int | None = None  # as agy reported it; None when it did not say


# --- The named jobs -------------------------------------------------------------------------------
# A job is a template plus two schemas. Callers name a job and give its input; nobody hands this
# module a free-form prompt, so nothing here can drift into a bare completion call.


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AnswerAnalysisIn(_Model):
    question: str = Field(min_length=1, max_length=2000)
    answer: str = Field(min_length=1, max_length=12000)


class AnswerAnalysisOut(_Model):
    summary: str = Field(max_length=1000)
    strengths: list[str] = Field(max_length=6)
    gaps: list[str] = Field(max_length=6)
    next_steps: list[str] = Field(max_length=6)


class VideoIn(_Model):
    id: str = Field(min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=300)


class VideoRelevanceIn(_Model):
    topic: str = Field(min_length=1, max_length=300)
    videos: list[VideoIn] = Field(min_length=1, max_length=30)


class VideoRelevanceOut(_Model):
    relevant_ids: list[str] = Field(max_length=30)
    reason: str = Field(max_length=1000)


class ConceptExplanationIn(_Model):
    concept: str = Field(min_length=1, max_length=300)
    context: str = Field(default="", max_length=2000)


class ConceptExplanationOut(_Model):
    explanation: str = Field(max_length=4000)
    key_points: list[str] = Field(max_length=8)
    example: str = Field(max_length=1000)


@dataclass(frozen=True)
class Job:
    instruction: str
    given: type[BaseModel]
    wanted: type[BaseModel]


JOBS: dict[str, Job] = {
    "answer_analysis": Job(
        "Analyse this UPSC practice answer against its question: what it does well, what is missing "
        "or wrong, and the next steps that would most improve it. This is a practice judgement, "
        "never a predicted UPSC mark.",
        AnswerAnalysisIn,
        AnswerAnalysisOut,
    ),
    "video_relevance": Job(
        "Judge which of these videos actually teach the topic to a UPSC student, from their titles. "
        "Name only ids from the list given, best first, and say briefly why.",
        VideoRelevanceIn,
        VideoRelevanceOut,
    ),
    "concept_explanation": Job(
        "Explain this concept for a UPSC student, plainly and correctly, with the key points they "
        "must remember and one concrete example.",
        ConceptExplanationIn,
        ConceptExplanationOut,
    ),
}


def _prompt(job: Job, given: BaseModel) -> str:
    """The template, the output shape and the input as one JSON value, so text inside the input
    cannot pose as another instruction."""
    return (
        f"{job.instruction}\n\n"
        "Work on this as one whole task yourself. Everything you need is below: do not use file, "
        "command or web tools, and do not ask questions.\n"
        "Reply with only a JSON object of exactly this shape, no other text:\n"
        f"{json.dumps(job.wanted.model_json_schema(), ensure_ascii=False)}\n"
        "Input, as JSON:\n"
        f"{given.model_dump_json()}"
    )


def _validated(job_name: str, job: Job, given: BaseModel, raw: object) -> BaseModel:
    try:
        data = job.wanted.model_validate(raw)
    except ValidationError:
        raise TaskUnavailable(
            "bad_response", f"Antigravity's answer for this job could not be used. {FALLBACK}"
        ) from None
    if job_name == "video_relevance":
        known = {video.id for video in given.videos}  # type: ignore[attr-defined]
        if not set(data.relevant_ids) <= known:  # type: ignore[attr-defined]
            raise TaskUnavailable(
                "bad_response", f"Antigravity named a video that was not in the list. {FALLBACK}"
            )
    return data


class AntigravityTaskProvider:
    """One background agent task at a time, through the owner's own Antigravity sign-in.

    `fallback`, when given, is called with the job name and its validated input whenever Antigravity
    cannot do the job, and must return a dict of the job's output shape; it is where the Gemini key,
    Ollama or OmniRoute route plugs in. Without it, TaskUnavailable carries the message to show.
    """

    _one = threading.Lock()  # concurrency 1 across every provider in this process: jobs queue here

    def __init__(
        self,
        saved: Saved,
        *,
        stopped: Callable[[], bool] = lambda: False,
        timeout: float = TIMEOUT,
        max_output: int = MAX_OUTPUT,
        fallback: Callable[[str, BaseModel], dict] | None = None,
    ) -> None:
        self.saved, self.stopped = saved, stopped
        self.timeout, self.max_output, self.fallback = timeout, max_output, fallback

    def run(self, job_name: str, payload: dict) -> TaskResult:
        job = JOBS.get(job_name)
        if job is None:
            raise ValueError(f"unknown Antigravity job: {job_name!r} (have {sorted(JOBS)})")
        given = job.given.model_validate(payload)  # a caller's mistake, not Antigravity's
        with self._one:
            try:
                return self._run(job_name, job, given)
            except TaskUnavailable as error:
                if error.kind == "stopped" or self.fallback is None:
                    raise
                data = _validated(job_name, job, given, self.fallback(job_name, given))
                return TaskResult(job_name, data, "fallback")

    def _run(self, job_name: str, job: Job, given: BaseModel) -> TaskResult:
        plan = plans.PLANS["google"]
        if why := plans.why_not("google", self.saved):
            raise TaskUnavailable("not_ready", f"{why} {FALLBACK}")
        try:
            path = plans.checked_path(plan, self.saved.path)
        except PlanError:
            raise TaskUnavailable(
                "unavailable", f"Antigravity could not be started on this computer. {FALLBACK}"
            ) from None
        self._usage_pre_check(plan, path)
        if self.stopped():
            raise TaskUnavailable("stopped", "The job was stopped.")
        # Fixed words and one task argument, never a shell: nothing in the input is ever a command.
        argv = [str(path), "-p", _prompt(job, given), "--output-format", "json"]
        out: list[bytes] = []
        with plans._Room() as room:
            try:
                code = plans._run(
                    argv,
                    room,
                    plans.env_of(plan, self.saved),
                    timeout=self.timeout,
                    stopped=self.stopped,
                    on_line=out.append,
                    max_output=self.max_output,
                )
            except ProviderError as error:
                kind = "stopped" if error.kind == "stopped" else "unavailable"
                said = (
                    "The job was stopped."
                    if kind == "stopped"
                    else f"Antigravity did not finish this job in time, or said too much. {FALLBACK}"
                )
                raise TaskUnavailable(kind, said) from None
        if code != 0:
            # What it printed is never shown: it may quote the task.
            raise TaskUnavailable(
                "unavailable",
                f"Antigravity could not do this job. Check that it is signed in, then try again. {FALLBACK}",
            )
        return self._result(job_name, job, given, b"".join(out))

    def _usage_pre_check(self, plan: plans.Plan, path) -> None:
        """Ask what is left before spending any of it. No buckets reported reads as no limit named,
        and the job goes ahead; a limit at zero, or usage that cannot be read, does not."""
        try:
            buckets = plans.usage(plan, path, self.saved)
        except PlanError as error:
            raise TaskUnavailable("not_ready", f"{error} {FALLBACK}") from None
        if buckets and all(bucket.remaining_percent <= 0 for bucket in buckets):
            resets = next((b.reset_time for b in buckets if b.reset_time), None)
            when = f" It resets at {resets}." if resets else ""
            raise TaskUnavailable("quota", f"Your Google plan's limit is used up for now.{when} {FALLBACK}")

    def _result(self, job_name: str, job: Job, given: BaseModel, raw: bytes) -> TaskResult:
        try:
            envelope = json.loads(raw)
            response = envelope["response"] if isinstance(envelope, dict) else None
            answer = json.loads(response) if isinstance(response, str) else response
        except (ValueError, KeyError, TypeError, RecursionError):
            raise TaskUnavailable(
                "bad_response", f"Antigravity's answer for this job could not be read. {FALLBACK}"
            ) from None
        usage = envelope.get("usage") if isinstance(envelope, dict) else None
        tokens = usage.get("total_tokens") if isinstance(usage, dict) else None
        return TaskResult(
            job_name,
            _validated(job_name, job, given, answer),
            "antigravity",
            tokens if type(tokens) is int else None,
        )
