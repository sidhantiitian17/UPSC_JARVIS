"""The central AI brain: every AI feature hands one named task to Antigravity.

Plan: Antigravity = UPSC JARVIS ka AI brain, Phase 2 (central provider) + Phase 3 (study features).
Scenarios: specs/antigravity-brain.feature.

Google's terms (section 6, read 31 Dec 2026) permit the unmodified Antigravity harness in headless
mode and calling it as a tool/subagent from another harness; they forbid repurposing it as a raw
model proxy for an external agent loop, and using its OAuth credentials in third-party software.
So this is not an LLMClient provider and never will be: each feature names a task template, agy
works on the whole task with its own loop, JARVIS only reads the structured result, and no token
is ever read, passed or stored. There is no app-side call-count limit here (the usage is the
owner's); a bounded queue only keeps the machine sane.

Selection and consent: the brain is selected when the Google plan is switched on in Settings
(`plans.Saved.on`, after sign-in and the lock test). That switch is the consent for study material
to go to Google through Antigravity, so the connect card must say so. The Study AI off switch and
the offline switch still stop every brain task. When the brain is selected there is NO silent
fallback to the old provider ladder: a failure is a clear message that asks whether to use another
AI or wait, and the ladder runs only on an explicit owner choice at the call site.

Exceptions, plainly: `transcribe_image` stays on the old vision ladder (headless agy has no
documented image input here, and a file path would need the file tools that stay locked), and
features whose screen promises an explicitly chosen local model stay local. Agent chat and mod
building keep their existing ACP route with locked own-tools; the registry names them so every AI
feature has one door.

Never run with the real program in tests; tested against a fake agy.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import jsonschema
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.brain.agent import antigravity_tasks, plans
from jarvis.brain.agent.plans import PlanError, Saved
from jarvis.llm.types import ProviderError

LABEL = "Powered by Antigravity"
TIMEOUT = 180.0
MAX_OUTPUT = 256 * 1024
MAX_MATERIAL = 120_000
ASK = "Nothing was sent to another AI. Use another AI instead, or wait and try again?"


class BrainUnavailable(Exception):
    """The brain cannot do this task now. The text is safe to show; `kind` says why.

    `ask_fallback` is true when the owner should be asked whether to use another AI;
    this provider never switches by itself.
    """

    def __init__(self, kind: str, message: str, *, ask_fallback: bool = True) -> None:
        super().__init__(message)
        self.kind, self.ask_fallback = kind, ask_fallback


@dataclass(frozen=True)
class BrainResult:
    task: str
    data: object  # dict when a caller schema was given, else the template's output model
    text: str  # the validated JSON, as text, for callers that keep LLMResult shape
    source: str = "antigravity"
    label: str = LABEL
    tokens_total: int | None = None


# --- Task templates -------------------------------------------------------------------------------
# A task is a named instruction plus input/output schemas. Callers name a task and give its input;
# nobody hands this module a free-form prompt, so nothing here can drift into a bare completion.


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MaterialIn(_Model):
    """One study feature's material as JSON text: its task specification and the data it works on.

    Study features already build that material (rubric, passage, answer, headlines); the template
    instruction below is what makes it one whole agent task for Antigravity's own loop.
    """

    material: str = Field(min_length=1, max_length=MAX_MATERIAL)


class TextOut(_Model):
    text: str = Field(max_length=20000)


class EvalOut(_Model):
    summary: str = Field(max_length=2000)
    strengths: list[str] = Field(max_length=8)
    gaps: list[str] = Field(max_length=8)
    next_steps: list[str] = Field(max_length=8)


class TopperAnswerIn(_Model):
    name: str = Field(min_length=1, max_length=120)
    rank: int | None = None
    text: str = Field(min_length=1, max_length=30000)


class TopperEvalIn(_Model):
    question: str = Field(min_length=1, max_length=4000)
    user_answer: str = Field(min_length=1, max_length=30000)
    topper_answers: list[TopperAnswerIn] = Field(min_length=1, max_length=5)


class TopperEvalOut(EvalOut):
    topper_patterns: list[str] = Field(
        max_length=8, description="How the toppers structured and argued, in their own approach"
    )


class GateMcqOut(_Model):
    question: str = Field(min_length=8, max_length=2000)
    options: list[str] = Field(min_length=4, max_length=4)
    answer_index: int = Field(ge=0, le=3)
    source_quote: str = Field(min_length=8, max_length=2000)
    explanation: str = Field(max_length=2000)


class BackgroundIn(_Model):
    job: Literal["answer_analysis", "video_relevance", "concept_explanation"]
    payload: dict


class AgentChatIn(_Model):
    material: str = Field(min_length=1, max_length=MAX_MATERIAL)


class BuildModIn(_Model):
    requirement: str = Field(min_length=1, max_length=8000)


class TranscribeImageIn(_Model):
    # No image bytes and no file path ever reach the brain; see the module docstring.
    note: str = Field(default="", max_length=500)


Route = Literal["headless", "acp", "background", "image_old_route"]


@dataclass(frozen=True)
class BrainTask:
    instruction: str
    given: type[BaseModel]
    wanted: type[BaseModel]
    route: Route = "headless"
    legacy: tuple[str, ...] = ()  # routing.yaml / study_llm task names this template serves


def _study(instruction: str, wanted: type[BaseModel] = TextOut, legacy: tuple[str, ...] = ()) -> BrainTask:
    return BrainTask(instruction, MaterialIn, wanted, "headless", legacy)


TASKS: dict[str, BrainTask] = {
    # 1. Agent chat: existing ACP route (app_action tool, locked own-tools), named here.
    "agent_chat": BrainTask(
        "Work as the app's agent over ACP, using only the app_action tool.",
        AgentChatIn, TextOut, "acp", ("agent_control",),
    ),
    # 2-20. Study features, headless whole tasks.
    "ask_jarvis": _study(
        "Answer this UPSC student's doubt from the material given, plainly and correctly, "
        "citing the material where it supports the answer and saying so where it does not.",
        legacy=("ask",),
    ),
    "mains_eval": _study(
        "Evaluate this UPSC Mains answer against its question and the rubric in the material: "
        "what it does well, what is missing or wrong, and the next steps that would most improve "
        "it. This is a practice judgement, never a predicted UPSC mark.",
        EvalOut, ("mains_eval", "mains_feedback"),
    ),
    "essay_eval": _study(
        "Evaluate this UPSC essay against its topic and the rubric in the material: structure, "
        "argument, examples and language, and the next steps that would most improve it. This is "
        "a practice judgement, never a predicted UPSC mark.",
        EvalOut, ("essay_eval",),
    ),
    "mains_method": _study(
        "Work on this Mains answer-writing drill (intro/conclusion or answer method) from the "
        "material given, following its steps exactly.",
        legacy=("mains_method",),
    ),
    "mains_question": _study(
        "Generate UPSC Mains practice questions from the material given, in the shape the "
        "material asks for, grounded only in it.",
        legacy=("mains_question",),
    ),
    "topper_eval": BrainTask(
        "Evaluate the student's answer by comparing it with how the named toppers answered the "
        "same or a similar question: their structure, argument and value addition, where the "
        "student matches or falls short, and the next steps. Never invent a topper's words; use "
        "only the topper text given. This is a practice judgement, never a predicted UPSC mark.",
        TopperEvalIn, TopperEvalOut, "headless", ("topper_eval",),
    ),
    "ca_digest": _study(
        "Make the current-affairs digest from the news material given: only what is in it, "
        "grouped and worded for a UPSC student, with no invented facts or dates.",
        legacy=("ca_digest",),
    ),
    "ca_quiz": _study(
        "Make the current-affairs quiz from the material given: questions answerable only from "
        "it, with the correct option and a short explanation each.",
        legacy=("ca_quiz",),
    ),
    "distractor_draft": _study(
        "Draft plausible but wrong options (distractors) for this PYQ from the material given; "
        "never change the question or the correct answer.",
        legacy=("distractor_draft",),
    ),
    "gate_mcq": _study(
        "Write one multiple-choice recall question for a UPSC aspirant from the passage in the "
        "material, using only facts stated in it, with exactly four distinct options, the "
        "zero-based index of the correct one, and source_quote copied verbatim from the passage.",
        GateMcqOut, ("gate_mcq", "application_mcq"),
    ),
    "interview_task": _study(
        "Work on this UPSC interview task from the material given (questions, evaluation, "
        "opinion draft or profile), following its instructions and inventing no facts about "
        "the candidate.",
        legacy=("interview_questions", "interview_eval", "opinion_draft"),
    ),
    "lecture_task": _study(
        "Judge or answer about these lectures from the material given: which videos actually "
        "teach the topic to a UPSC student, or the student's question on the lecture. Name only "
        "videos from the material.",
        legacy=("lecture_gate", "lecture_ask"),
    ),
    "flashcard_select": _study(
        "Pick the useful, distinct recall cards from the numbered material given, most useful "
        "first, by number only. Do not write cards, quotes or answers.",
        legacy=("session_flashcard_select",),
    ),
    "tag_chunk": _study(
        "Tag this study passage to the syllabus candidates in the material, by candidate id "
        "only, or say none fits. Never invent a candidate.",
        legacy=("tag_chunk",),
    ),
    "source_qa": _study(
        "Answer the question only from the source passage in the material, with the exact "
        "citation that supports it, or say the passage does not answer it.",
        legacy=("source_qa",),
    ),
    "subject_answer": _study(
        "Answer this subject question from the book material given, citing it where it supports "
        "the answer and saying so where it does not.",
        legacy=("subject_answer",),
    ),
    "weekly_review": _study(
        "Word this weekly review from the facts in the material given: only those facts, no "
        "invented numbers, plainly and encouragingly.",
        legacy=("weekly_review",),
    ),
    "decision_task": _study(
        "Help the student decide from the material given: the options, what each costs and "
        "gives, and a clear recommendation with its reason. Invent no facts about the student.",
        legacy=("decision_teacher", "candidate_hypothesis"),
    ),
    "telegram_check": _study(
        "Check this Telegram channel material for a UPSC student: is it study material worth "
        "keeping, and why, from the text given only.",
        legacy=("telegram_channel_check",),
    ),
    # 21. Mods: existing ACP route (hand_in_mod tool), named here.
    "build_mod": BrainTask(
        "Build the app mod over ACP, handing it in only through the hand_in_mod tool.",
        BuildModIn, TextOut, "acp", ("app_upgrade",),
    ),
    # 22-23. Background jobs: the existing named templates, through this one door.
    "background_task": BrainTask(
        "Run the named background job (answer analysis, video relevance or concept explanation).",
        BackgroundIn, TextOut, "background",
    ),
    "answer_analysis": BrainTask(
        antigravity_tasks.JOBS["answer_analysis"].instruction,
        antigravity_tasks.AnswerAnalysisIn, antigravity_tasks.AnswerAnalysisOut, "background",
    ),
    "video_relevance": BrainTask(
        antigravity_tasks.JOBS["video_relevance"].instruction,
        antigravity_tasks.VideoRelevanceIn, antigravity_tasks.VideoRelevanceOut, "background",
    ),
    "concept_explanation": BrainTask(
        antigravity_tasks.JOBS["concept_explanation"].instruction,
        antigravity_tasks.ConceptExplanationIn, antigravity_tasks.ConceptExplanationOut, "background",
    ),
    # 24. Image reading: the one named exception, old vision route, plainly.
    "transcribe_image": BrainTask(
        "Not run on the brain: no documented headless image input, and a file path would need "
        "the locked file tools. The old vision ladder answers this.",
        TranscribeImageIn, TextOut, "image_old_route", ("transcribe_image",),
    ),
}

# The plan's 24 features, in its order; background sub-templates sit under 22-23.
FEATURES: tuple[str, ...] = (
    "agent_chat", "ask_jarvis", "mains_eval", "essay_eval", "mains_method", "mains_question",
    "topper_eval", "ca_digest", "ca_quiz", "distractor_draft", "gate_mcq", "interview_task",
    "lecture_task", "flashcard_select", "tag_chunk", "source_qa", "subject_answer",
    "weekly_review", "decision_task", "telegram_check", "build_mod", "background_task",
    "concept_explanation", "transcribe_image",
)

LEGACY_TO_BRAIN: dict[str, str] = {
    legacy: name for name, task in TASKS.items() for legacy in task.legacy
}


def selected_saved(conn: sqlite3.Connection) -> Saved | None:
    """The Google plan when the owner switched the brain on, else None (old ladder may run)."""
    saved = plans.load(conn).get("google")
    return saved if saved is not None and saved.on else None


def _prompt(task: BrainTask, given: BaseModel, schema: dict) -> str:
    """Template, output shape and input as one JSON value, so text inside the input cannot pose
    as another instruction. Material entries marked system are this app's task specification for
    the feature; everything else in the material is data."""
    return (
        f"{task.instruction}\n\n"
        "Work on this as one whole task yourself. Everything you need is below: do not use file, "
        "command or web tools, and do not ask questions.\n"
        "Reply with only a JSON object of exactly this shape, no other text:\n"
        f"{json.dumps(schema, ensure_ascii=False)}\n"
        "Input, as JSON:\n"
        f"{given.model_dump_json()}"
    )


class BrainProvider:
    """One door for AI work when Antigravity is the brain. See the module docstring.

    `fallback` is never called by default: pass it only where the owner has explicitly chosen
    another AI for this call. Without it, BrainUnavailable carries the message to show.
    `acp_runner(task_name, input_dict) -> dict` plugs the existing ACP routes (agent chat,
    build_mod) in where a caller has one; without it those tasks say so plainly.
    """

    _queue = threading.Semaphore(2)  # bounded queue for the machine's sake; not a call limit

    def __init__(
        self,
        saved: Saved | None,
        *,
        stopped: Callable[[], bool] = lambda: False,
        timeout: float = TIMEOUT,
        max_output: int = MAX_OUTPUT,
        secrets: tuple[str, ...] = (),
        fallback: Callable[[str, BaseModel], dict] | None = None,
        acp_runner: Callable[[str, dict], dict] | None = None,
    ) -> None:
        self.saved, self.stopped = saved, stopped
        self.timeout, self.max_output, self.secrets = timeout, max_output, secrets
        self.fallback, self.acp_runner = fallback, acp_runner

    def run(
        self, task_name: str, payload: dict, *, output_schema: dict | None = None
    ) -> BrainResult:
        task = TASKS.get(task_name)
        if task is None:
            raise ValueError(f"unknown brain task: {task_name!r} (have {sorted(TASKS)})")
        given = task.given.model_validate(payload)  # a caller's mistake, not Antigravity's
        if any(secret and secret in given.model_dump_json() for secret in self.secrets):
            raise BrainUnavailable(
                "contains_secret",
                "The request contains one of your saved keys, so it was not sent.",
                ask_fallback=False,
            )
        try:
            if task.route == "image_old_route":
                raise BrainUnavailable(
                    "unsupported_image",
                    "Reading a photo does not run on Antigravity yet: it has no image input the "
                    "app can use without unlocking its file tools. " + ASK,
                )
            if task.route == "background":
                return self._background(task_name, given)
            if task.route == "acp":
                return self._acp(task_name, given)
            with self._queue:
                return self._headless(task_name, task, given, output_schema)
        except BrainUnavailable as error:
            if error.kind in ("stopped", "contains_secret") or self.fallback is None:
                raise
            data = self._validate(task_name, task, self.fallback(task_name, given), output_schema)
            return BrainResult(task_name, data, json.dumps(data, ensure_ascii=False), "fallback", "")

    # --- routes -----------------------------------------------------------------------------------

    def _background(self, task_name: str, given: BaseModel) -> BrainResult:
        job, payload = (
            (given.job, given.payload)  # type: ignore[attr-defined]
            if task_name == "background_task"
            else (task_name, given.model_dump())
        )
        try:
            result = antigravity_tasks.AntigravityTaskProvider(
                self._ready(), stopped=self.stopped, timeout=self.timeout,
                max_output=self.max_output,
            ).run(job, payload)
        except antigravity_tasks.TaskUnavailable as error:
            raise BrainUnavailable(error.kind, f"{error} {ASK}") from None
        data = result.data.model_dump()
        return BrainResult(task_name, data, json.dumps(data, ensure_ascii=False),
                           tokens_total=result.tokens_total)

    def _acp(self, task_name: str, given: BaseModel) -> BrainResult:
        if self.acp_runner is None:
            raise BrainUnavailable(
                "acp_route",
                "This runs as an Antigravity agent in the app (chat / mod builder), not as a "
                "background task. Open it there. " + ASK,
            )
        self._ready()
        answer = self.acp_runner(task_name, given.model_dump())
        data = self._validate(task_name, TASKS[task_name], answer, None)
        return BrainResult(task_name, data, json.dumps(data, ensure_ascii=False))

    def _ready(self) -> Saved:
        if self.saved is None:
            raise BrainUnavailable(
                "not_connected",
                "Connect Antigravity in Settings, AI accounts and chats first, so it can be "
                "the app's AI brain. " + ASK,
            )
        if why := plans.why_not("google", self.saved):
            raise BrainUnavailable("not_ready", f"{why} {ASK}")
        return self.saved

    def _headless(
        self, task_name: str, task: BrainTask, given: BaseModel, output_schema: dict | None
    ) -> BrainResult:
        saved = self._ready()
        plan = plans.PLANS["google"]
        try:
            path = plans.checked_path(plan, saved.path)
        except PlanError:
            raise BrainUnavailable(
                "unavailable", f"Antigravity could not be started on this computer. {ASK}"
            ) from None
        self._precheck(plan, path, saved)
        if self.stopped():
            raise BrainUnavailable("stopped", "The task was stopped.", ask_fallback=False)
        schema = output_schema or task.wanted.model_json_schema()
        # Fixed words and one task argument, never a shell: nothing in the input is a command.
        argv = [str(path), "-p", _prompt(task, given, schema), "--output-format", "json"]
        out: list[bytes] = []
        with plans._Room() as room:  # empty folder; sanitized env; no token, no app secrets
            try:
                code = plans._run(
                    argv, room, plans.env_of(plan, saved), timeout=self.timeout,
                    stopped=self.stopped, on_line=out.append, max_output=self.max_output,
                )
            except ProviderError as error:
                if error.kind == "stopped":
                    raise BrainUnavailable(
                        "stopped", "The task was stopped.", ask_fallback=False
                    ) from None
                raise BrainUnavailable(
                    "unavailable",
                    f"Antigravity did not finish this task in time, or said too much. {ASK}",
                ) from None
        if code != 0:
            # What it printed is never shown: it may quote the task.
            raise BrainUnavailable(
                "unavailable",
                f"Antigravity could not do this task. Check that it is signed in, then try "
                f"again. {ASK}",
            )
        return self._result(task_name, task, b"".join(out), output_schema)

    def _precheck(self, plan: plans.Plan, path, saved: Saved) -> None:
        """Sign-in and usage before spending anything: agy login --status, then agy usage --json.

        No buckets reported reads as no limit named and the task goes ahead; a limit at zero,
        a signed-out status, or usage that cannot be read does not.
        """
        try:
            with plans._Room() as room:
                code, _text = plans._text(
                    [str(path), *plan.status_args], room, plans.env_of(plan, saved),
                    timeout=plans.CHECK_TIMEOUT,
                )
        except ProviderError:
            raise BrainUnavailable(
                "not_ready",
                f"Antigravity did not answer its sign-in check. Start it once yourself, then "
                f"try again. {ASK}",
            ) from None
        if code != 0:
            raise BrainUnavailable(
                "signed_out",
                f"Sign in to Antigravity with your Google plan first, in Settings. {ASK}",
            )
        try:
            buckets = plans.usage(plan, path, saved)
        except PlanError as error:
            raise BrainUnavailable("not_ready", f"{error} {ASK}") from None
        if buckets and all(bucket.remaining_percent <= 0 for bucket in buckets):
            resets = next((b.reset_time for b in buckets if b.reset_time), None)
            when = f" It resets at {resets}." if resets else ""
            raise BrainUnavailable(
                "quota", f"Your Google plan's limit is used up for now.{when} {ASK}"
            )

    def _result(
        self, task_name: str, task: BrainTask, raw: bytes, output_schema: dict | None
    ) -> BrainResult:
        try:
            envelope = json.loads(raw)
            response = envelope["response"] if isinstance(envelope, dict) else None
            answer = json.loads(response) if isinstance(response, str) else response
        except (ValueError, KeyError, TypeError, RecursionError):
            raise BrainUnavailable(
                "bad_response", f"Antigravity's answer for this task could not be read. {ASK}"
            ) from None
        usage = envelope.get("usage") if isinstance(envelope, dict) else None
        tokens = usage.get("total_tokens") if isinstance(usage, dict) else None
        data = self._validate(task_name, task, answer, output_schema)
        return BrainResult(
            task_name, data, json.dumps(data, ensure_ascii=False),
            tokens_total=tokens if type(tokens) is int else None,
        )

    def _validate(
        self, task_name: str, task: BrainTask, answer: object, output_schema: dict | None
    ) -> dict:
        """Schema-validate or discard: a wrong-shaped answer is never guessed into shape."""
        if output_schema is not None:
            try:
                jsonschema.validate(answer, output_schema)
            except (jsonschema.ValidationError, jsonschema.SchemaError):
                raise BrainUnavailable(
                    "bad_response",
                    f"Antigravity's answer for this task could not be used. {ASK}",
                ) from None
            return answer  # type: ignore[return-value]
        try:
            return task.wanted.model_validate(answer).model_dump()
        except ValidationError:
            raise BrainUnavailable(
                "bad_response", f"Antigravity's answer for this task could not be used. {ASK}"
            ) from None
