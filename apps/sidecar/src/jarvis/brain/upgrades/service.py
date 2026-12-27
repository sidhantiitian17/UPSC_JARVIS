"""The owner's app-change requests: draft, start, check, apply, roll back. One runs at a time.

Every step that runs a program or changes a file takes the digest of what the owner saw. The agent has no
way to give one: its action ends at a card, and the owner's tap on that card starts exactly that plan.

Lock order: `state.lock` first, then this service's own lock. The worker never holds its own lock while
it asks the app state anything.
"""

from __future__ import annotations

import atexit
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import threading
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import islice
from pathlib import Path
from secrets import token_hex
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.brain.agent import engine, plans
from jarvis.brain.agent.store import EngineName
from jarvis.brain.upgrades import opencode, opencode2, own_plan, source
from jarvis.brain.upgrades.opencode import Progress, RunError, Stopped
from jarvis.brain.upgrades.source import SourceError
from jarvis.llm.coach_router import load_saved_route
from jarvis.llm.config import is_literal_loopback_url
from jarvis.llm.policy import REASONS
from jarvis.mods.packages import EXAMPLES, MANIFEST_NAME, ModError, ModId, ModStore, Package, load_package
from jarvis.state import AppState

PLAN_VERSION = 6
LOCAL_START_TTL = 300
MAX_JOBS = 20
MOD_SECONDS = 15 * 60
SOURCE_SECONDS = 45 * 60
PREFIX = "jarvis-upgrade-"
GUIDE = Path(__file__).resolve().parents[2] / "mods" / "GUIDE.md"
EXAMPLE = EXAMPLES / "study-pulse"
INSTALL_HINT = (
    "OpenCode is not on this PC. Install it from opencode.ai (for example: npm install -g @opencode/cli), "
    "then check again. Nothing was downloaded."
)

Kind = Literal["mod", "source"]
JobState = Literal[
    "draft",
    "running",
    "ready",
    "review",
    "checking",
    "checked",
    "checks_failed",
    "applied",
    "rolled_back",
    "failed",
    "cancelled",
]
STARTABLE = ("draft", "failed", "cancelled", "ready", "review", "checked", "checks_failed", "rolled_back")
BUSY = ("running", "checking")


def _remove_tree(folder: Path) -> None:
    """Delete a workspace. Windows marks git objects read-only, so clear that flag and retry."""

    def retry(function, path, _error) -> None:
        try:
            os.chmod(path, os.stat(path).st_mode | stat.S_IWRITE)
            function(path)
        except OSError:
            pass  # left for the system's temp cleanup

    handler = "onexc" if sys.version_info >= (3, 12) else "onerror"
    shutil.rmtree(folder, **{handler: retry})


class UpgradeError(ValueError):
    """The text is safe to show."""

    def __init__(self, message: str, status: int = 409) -> None:
        super().__init__(message)
        self.status = status


class Config(BaseModel):
    model_config = ConfigDict(extra="forbid")
    engine: EngineName = "off"
    developer_mode: bool = False
    allow_local_mods: StrictBool = False
    allow_router_mods: StrictBool = False
    native_model: opencode2.NativeModel | None = Field(
        default=None,
        description="One of OpenCode's own free models writes the mod; `engine` then waits unused",
    )


@dataclass(frozen=True)
class NativeRoute:
    """One of OpenCode's own free models. It has no address and no key of the owner."""

    model: opencode2.NativeModel

    @property
    def destination(self) -> str:
        return opencode2.native_destination(self.model)


Route = engine.Route | NativeRoute


class CheckResult(BaseModel):
    name: str
    passed: bool
    output: str = ""


class Job(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    kind: Kind
    requirement: str
    mod_id: ModId | None = None
    state: JobState = "draft"
    message: str = ""
    created_at: str
    destination: str | None = None
    steps: int = 0
    refused: int = 0
    result_mod: str | None = None
    files: list[str] = Field(default_factory=list)
    diff_digest: str | None = None
    checks: list[CheckResult] = Field(default_factory=list)
    workspace: str | None = None


class Saved(BaseModel):
    format: Literal[1] = 1
    config: Config = Field(default_factory=Config)
    jobs: list[Job] = Field(default_factory=list)


class Plan(BaseModel):
    text: str
    digest: str
    problem: str | None


class JobView(BaseModel):
    id: str
    kind: Kind
    requirement: str
    mod_id: str | None
    state: JobState
    message: str
    created_at: str
    destination: str | None
    steps: int
    max_steps: int = Field(description="The most steps one run may take, so the owner can see progress")
    refused: int
    result_mod: str | None
    files: list[str]
    diff_digest: str | None
    checks: list[CheckResult]
    startable: bool
    plan: Plan


class UpgradesView(BaseModel):
    available: bool
    installed: bool
    program: str | None
    install_hint: str
    config: Config
    builder: str = Field(description="OpenCode, or the company plan that writes the mod")
    native_models: list[opencode2.NativeChoice] = Field(
        description="OpenCode's own free models the owner can choose"
    )
    engine_problem: str | None
    destination: str | None
    source_problem: str | None = Field(description="Why source changes are not possible here, if so")
    busy: bool
    jobs: list[JobView]


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else "…" + text[-limit:]


class UpgradeService:
    def __init__(self, state: AppState) -> None:
        self.state = state
        self.live_root = source.LIVE_ROOT
        self._folder = state.data_dir / "upgrades" if state.data_dir else None
        self._lock = threading.RLock()
        self._cancel: str | None = None
        self._process = None
        self._worker: threading.Thread | None = None
        self._start_tickets: dict[str, tuple[str, str, float]] = {}
        self._saved = self._load()
        atexit.register(self.close)

    # --- storage --------------------------------------------------------------------------------

    def _load(self) -> Saved:
        if self._folder is None:
            return Saved()
        try:
            saved = Saved.model_validate_json((self._folder / "state.json").read_bytes())
        except (OSError, ValueError):
            return Saved()  # nothing chosen, nothing allowed
        for job in saved.jobs:
            if job.state in BUSY:
                interrupted = job.state
                job.state = "failed" if interrupted == "running" else "review"
                job.message = "The app closed while this was running. Start it again."
                if interrupted == "running":
                    self._drop_workspace(job)
        return saved

    def _save(self) -> None:
        if self._folder is None:
            raise UpgradeError("App upgrades need an app data folder.", 503)
        try:
            self._folder.mkdir(parents=True, exist_ok=True)
            temp = self._folder / "state.json.tmp"
            temp.write_text(self._saved.model_dump_json(indent=1), encoding="utf-8")
            temp.replace(self._folder / "state.json")
        except OSError:
            raise UpgradeError("The upgrades folder could not be written.", 503) from None

    def _patch_file(self, job: Job) -> Path:
        assert self._folder is not None
        return self._folder / f"{job.id}.patch"

    def _patch(self, job: Job, digest: str) -> bytes:
        try:
            patch = self._patch_file(job).read_bytes()
        except OSError:
            raise UpgradeError("The saved diff is missing. Build the change again.") from None
        if hashlib.sha256(patch).hexdigest() != digest or job.diff_digest != digest:
            raise UpgradeError("The diff changed since you saw it. Open it again.")
        return patch

    def _job(self, job_id: str) -> Job:
        job = next((j for j in self._saved.jobs if j.id == job_id), None)
        if job is None:
            raise UpgradeError("That request does not exist.", 404)
        return job

    def _drop_workspace(self, job: Job) -> None:
        folder = Path(job.workspace) if job.workspace else None
        job.workspace = None
        # The path comes from a file, so only a folder this service could have made is deleted.
        if (
            folder
            and folder.name.startswith(PREFIX)
            and folder.parent == Path(tempfile.gettempdir()).resolve()
        ):
            _remove_tree(folder)

    # --- what the owner sees --------------------------------------------------------------------

    def _route(self) -> Route | str:
        native = self._saved.config.native_model
        chosen = self._saved.config.engine
        if chosen == "off" and native is None:
            return "Choose which AI builds it, under App upgrades on the Agent screen."
        # OpenCode runs as a subprocess; its network use cannot be bounded to this PC,
        # so the offline switch stops upgrades even on a local engine.
        if reason := self.state.ai_policy.blocked() or self.state.ai_policy.network_blocked():
            return REASONS[reason]
        # A chosen free model never falls back to the engine that was chosen before it.
        return NativeRoute(native) if native else engine.find_route(self.state, chosen)

    def _source_problem(self) -> str | None:
        return source.why_not(self.live_root)

    def _router_binding(self, route: engine.Route) -> tuple[str, int] | None:
        saved = load_saved_route(self.state.conn, self.state.secrets.values())
        if (
            saved is None
            or route.engine != "router"
            or route.spec.kind != "recurring_free"
            or route.spec.type != "openai_compat"
        ):
            return None
        if (route.spec.base_url, route.model, route.spec.api_key_secret) != (
            saved.route.base_url,
            saved.route.model,
            saved.secret_name,
        ):
            return None
        value = self.state.secrets.get(saved.secret_name)
        if not value or not re.fullmatch(r"[!-~]{1,512}", value):
            return None
        return saved.revision, self.state.secrets.generation(saved.secret_name)

    def _authority(self, route: Route | str) -> int | tuple[str, int] | None:
        """What the owner saved for this route; it changes with every save, so an old plan ends."""
        if isinstance(route, str | NativeRoute):
            return None
        if route.engine == "local":
            return self.state.local_model.revision
        return self._router_binding(route) if route.engine == "router" else None

    def _local_mod_problem(self, route: Route | str) -> str | None:
        if isinstance(route, str):
            return route
        if isinstance(route, NativeRoute):
            return self.mods_problem()
        if route.engine == "local":
            if (
                not self._saved.config.allow_local_mods
                or not route.spec.allows_local_only
                or not is_literal_loopback_url(route.spec.base_url)
                or route.spec.api_key_secret
            ):
                return "Mod generation requires your explicitly selected local loopback model."
        elif route.engine == "router":
            if not self._saved.config.allow_router_mods or self._router_binding(route) is None:
                return (
                    "Mod generation requires your explicitly approved configured router and its current key."
                )
        else:
            return "Only the configured local model or owner router is supported for mod generation."
        return self.mods_problem()

    def mods_problem(self) -> str | None:
        mods = self._mods().view()
        if mods.state_unreadable or not mods.available:
            return "Local Mods state is unavailable; repair it before generating a mod."
        if mods.safe_mode:
            return "Mod generation is disabled in Mods safe mode."
        return None

    def _own_plan(self) -> bool:
        """The owner's own Claude or ChatGPT plan writes the mod, without OpenCode."""
        return self._saved.config.native_model is None and self._saved.config.engine in plans.ACCOUNTS

    def _builder(self) -> str:
        return plans.plan_of(self._saved.config.engine).title if self._own_plan() else "OpenCode"

    def _local_mod_mode(self, kind: Kind) -> bool:
        config = self._saved.config
        if config.native_model is not None:
            return kind == "mod"
        return (
            kind == "mod"
            and opencode.isolation_problem() is not None
            and (
                (config.engine == "local" and config.allow_local_mods)
                or (config.engine == "router" and config.allow_router_mods)
            )
        )

    def plan(
        self,
        kind: Kind,
        requirement: str,
        mod_id: str | None,
        *,
        approved_old: Package | None = None,
        bound: tuple[Route | str, Path | None] | None = None,
    ) -> Plan:
        """The exact effect of a start. `digest` changes when anything in it does."""
        with self.state.lock, self._lock:
            route, exe = bound if bound is not None else (self._route(), opencode.find())
            if self._own_plan():
                return self._own_plan_plan(kind, requirement, mod_id, route, approved_old)
            local_mod = self._local_mod_mode(kind)
            native = isinstance(route, NativeRoute)
            identity = None
            old_digest = None
            problem = None
            if self._folder is None:
                problem = "App upgrades need an app data folder."
            elif kind == "source" and (why := self._source_problem()):
                problem = why
            elif kind == "source" and not self._saved.config.developer_mode:
                problem = "Turn on developer mode under App upgrades to change the app's source."
            elif exe is None:
                problem = INSTALL_HINT
            elif isinstance(route, str):
                problem = route
            elif local_mod:
                problem = self._local_mod_problem(route)
                if problem is None:
                    try:
                        identity = opencode.executable_identity(exe)
                        if mod_id:
                            old_digest = (approved_old or self._mods().files_of(mod_id)).digest
                    except (RunError, ModError):
                        problem = "Local mod input or executable could not be verified."
            elif native:
                problem = "OpenCode's own free models write mods only and never change the app's own source."
            elif why := opencode.isolation_problem():
                problem = why
            where = "the AI you choose" if isinstance(route, str) else route.destination
            if kind == "source":
                does = "change a copy of the app's committed source code"
                sent = "this request and the parts of the app's source code it reads"
                then = "You then see the exact diff. The running app changes only if you apply it."
            else:
                does = f"change your mod “{mod_id}”" if mod_id else "write a mod"
                sent = (
                    "this request, the mod guide and that mod's files"
                    if mod_id
                    else "this request and the mod guide"
                )
                then = "The mod then waits in Mods. It runs only after you install and allow it."
            text = (
                f"Start OpenCode on this PC to {does}: “{requirement}”. It sends {sent} to {where}, in many "
                f"requests that this app's daily limits do not count. No study data is sent. {then}"
            )
            if local_mod and problem is None:
                if isinstance(route, NativeRoute):
                    notice = opencode2.native_notice(route.model)
                elif not isinstance(route, str) and route.engine == "router":
                    notice = (
                        f"Exact router endpoint {route.spec.base_url}, model {route.model}. "
                        "The router may pass requests to other providers that may retain or train on them. "
                        "Only the selected router credential is provided to the actual OpenCode run. "
                    )
                else:
                    notice = ""
                text = (
                    f"Start the installed OpenCode on this PC to {does}: “{requirement}”. "
                    f"Only {sent} and the bundled example are provided to {where}; "
                    "nothing from your study library is added. "
                    f"{notice}"
                    "The installed OpenCode's file-tool policy must pass its self-check first. "
                    "This is not an operating-system sandbox: trust your installed CLI and selected model; "
                    "it runs with your PC rights. The app cannot enforce its network behavior or count "
                    "its internal model requests. No source, shell tool or checks are authorized. "
                    "The result waits unexecuted in Mods; install and separately Allow it yourself."
                )
            elif blocked := opencode.isolation_problem():
                text = f"Draft only: {requirement}. {problem or blocked}"
            if isinstance(route, str):
                spec = ""
            elif isinstance(route, NativeRoute):
                spec = route.model
            else:
                spec = route.spec.model_dump_json() + route.model
            fields = [PLAN_VERSION, kind, requirement, mod_id, text, spec, str(exe), problem]
            if local_mod:
                fields.extend(
                    [
                        identity,
                        old_digest,
                        self._authority(route),
                        self.state.interview_privacy_revision,
                        self._saved.config.allow_local_mods,
                        self._saved.config.allow_router_mods,
                    ]
                )
            digest = hashlib.sha256(json.dumps(fields).encode()).hexdigest()
            return Plan(text=text, digest=digest, problem=problem)

    def _own_plan_plan(
        self,
        kind: Kind,
        requirement: str,
        mod_id: str | None,
        route: engine.Route | str,
        old: Package | None,
    ) -> Plan:
        problem = (
            "App upgrades need an app data folder."
            if self._folder is None
            else own_plan.problem(self, kind, route)
        )
        if problem is None and mod_id and old is None:
            try:
                old = self._mods().files_of(mod_id)
            except ModError as error:
                problem = f"That mod cannot be changed: {error}"
        text = (
            f"Draft only: {requirement}. {problem}"
            if problem or isinstance(route, str)
            else own_plan.describe(requirement, mod_id, route)
        )
        fields = [kind, requirement, mod_id, text, problem]
        return Plan(text=text, digest=own_plan.digest(self, fields, route, old), problem=problem)

    def _one_use(self, kind: Kind) -> bool:
        """Whether a start needs a ticket that works once."""
        return self._own_plan() or self._local_mod_mode(kind)

    def _ticket_plan(self, job: Job, plan: Plan) -> Plan:
        """The owner-facing local start ticket is ephemeral, per-job and single use."""
        if not self._one_use(job.kind) or job.state not in STARTABLE or plan.problem:
            self._start_tickets.pop(job.id, None)
            return plan
        now = monotonic()
        ticket = self._start_tickets.get(job.id)
        if ticket is None or ticket[0] != plan.digest or now >= ticket[2]:
            digest = hashlib.sha256(json.dumps([plan.digest, job.id, token_hex(32)]).encode()).hexdigest()
            ticket = (plan.digest, digest, now + LOCAL_START_TTL)
            self._start_tickets[job.id] = ticket
        return plan.model_copy(update={"digest": ticket[1]})

    def _view(self, job: Job) -> JobView:
        plan = self._ticket_plan(job, self.plan(job.kind, job.requirement, job.mod_id))
        return JobView(
            **job.model_dump(exclude={"workspace"}),
            max_steps=own_plan.ROUNDS if self._own_plan() else opencode.MAX_STEPS,
            startable=job.state in STARTABLE and plan.problem is None,
            plan=plan,
        )

    def view(self) -> UpgradesView:
        with self.state.lock, self._lock:
            route, exe = self._route(), opencode.find()
            ready = not isinstance(route, str)
            return UpgradesView(
                available=self._folder is not None,
                installed=exe is not None,
                program=str(exe) if exe else None,
                install_hint=INSTALL_HINT,
                config=self._saved.config,
                builder=self._builder(),
                native_models=opencode2.CHOICES,
                engine_problem=(
                    self.mods_problem()
                    if self._own_plan()
                    else self._local_mod_problem(route)
                    if self._local_mod_mode("mod")
                    else opencode.isolation_problem()
                )
                if ready
                else route,
                destination=route.destination if ready else None,
                source_problem=opencode.isolation_problem() or self._source_problem(),
                busy=self._busy(),
                jobs=[self._view(j) for j in reversed(self._saved.jobs)],
            )

    def diff(self, job_id: str) -> str:
        with self._lock:
            job = self._job(job_id)
            if job.diff_digest is None:
                raise UpgradeError("There is no diff for this request.", 404)
            return self._patch(job, job.diff_digest).decode("utf-8", "replace")

    # --- owner's steps --------------------------------------------------------------------------

    def configure(self, config: Config) -> None:
        with self.state.lock, self._lock:
            if self._busy():
                raise UpgradeError("Cancel the running request first.")
            if config.developer_mode and (why := self._source_problem()):
                raise UpgradeError(why)
            self._saved.config = config
            self._start_tickets.clear()
            self._save()

    def draft(self, kind: Kind, requirement: str, mod_id: str | None = None) -> JobView:
        requirement = requirement.strip()
        with self.state.lock, self._lock:
            if any(secret in requirement for secret in self.state.secrets.values()):
                raise UpgradeError("The request contains one of your saved keys. Take it out first.", 422)
            if kind == "source" and mod_id:
                raise UpgradeError("Choose either a mod or the app's source.", 422)
            if mod_id:
                try:
                    self._mods().files_of(mod_id)
                except ModError as error:
                    raise UpgradeError(f"That mod cannot be changed: {error}", 404) from None
            if len(self._saved.jobs) >= MAX_JOBS:
                old = next((j for j in self._saved.jobs if j.state not in (*BUSY, "applied")), None)
                if old is None:
                    raise UpgradeError("There are too many requests. Remove one first.")
                self._forget(old)
            job = Job(
                id=token_hex(16),
                kind=kind,
                requirement=requirement,
                mod_id=mod_id,
                created_at=datetime.now(UTC).isoformat(timespec="seconds"),
            )
            self._saved.jobs.append(job)
            self._save()
            return self._view(job)

    def _mods(self) -> ModStore:
        return ModStore(self.state.data_dir)

    def _busy(self) -> bool:
        return any(j.state in BUSY for j in self._saved.jobs)

    def start(self, job_id: str, digest: str) -> None:
        with self.state.lock, self._lock:
            job = self._job(job_id)
            local_mod = self._local_mod_mode(job.kind)
            approved_old = None
            if self._one_use(job.kind) and job.mod_id:
                try:
                    # The same state lock serializes owner package mutations; capture exact bytes now.
                    approved_old = self._mods().files_of(job.mod_id)
                except ModError:
                    raise UpgradeError("The prior mod changed; review it again.") from None
            route, exe = self._route(), opencode.find()
            plan = self.plan(
                job.kind, job.requirement, job.mod_id, approved_old=approved_old, bound=(route, exe)
            )
            if self._busy():
                raise UpgradeError(f"{self._builder()} is already working on a request.")
            if job.state not in STARTABLE:
                raise UpgradeError("This request cannot be started now.")
            if plan.problem:
                raise UpgradeError(plan.problem)
            if self._one_use(job.kind):
                ticket = self._start_tickets.get(job.id)
                if (
                    ticket is None
                    or ticket[0] != plan.digest
                    or ticket[1] != digest
                    or monotonic() >= ticket[2]
                ):
                    raise UpgradeError(
                        "The local mod approval expired or changed. Read the fresh plan again."
                    )
                # Consume before file preparation, debug, or any process launch. Never persisted/revived.
                del self._start_tickets[job.id]
            elif plan.digest != digest:
                raise UpgradeError("The plan changed since you saw it. Read it again.")
            assert not isinstance(route, str) and (exe is not None or self._own_plan())
            secret = None if isinstance(route, NativeRoute) else route.spec.api_key_secret
            key = self.state.secrets.get(secret) if secret else None
            self._drop_workspace(job)
            self._patch_file(job).unlink(missing_ok=True)
            workspace = Path(tempfile.mkdtemp(prefix=PREFIX, dir=Path(tempfile.gettempdir()).resolve()))
            job.workspace = str(workspace)
            job.state, job.message = "running", f"{self._builder()} is working."
            job.destination, job.steps, job.refused = route.destination, 0, 0
            job.result_mod, job.files, job.diff_digest, job.checks = None, [], None, []
            if self._own_plan():
                self._begin(
                    job, lambda: self._build_own_plan(job, workspace, route, plan.digest, approved_old)
                )
            elif local_mod:
                self._begin(
                    job,
                    lambda: self._build_local_mod(job, workspace, exe, route, plan.digest, approved_old, key),
                )
            else:
                self._begin(job, lambda: self._build(job, workspace, exe, route, key))

    def _begin(self, job: Job, work: Callable[[], None]) -> None:
        self._cancel = None
        self._save()
        self._worker = threading.Thread(target=self._guard, args=(job, work), name="app-upgrade", daemon=True)
        self._worker.start()

    def cancel(self, job_id: str) -> None:
        with self._lock:
            if self._job(job_id).state not in BUSY:
                raise UpgradeError("This request is not running.")
        self.cancel_running("You cancelled it.")

    def cancel_running(self, reason: str) -> None:
        with self._lock:
            if self._busy() and self._cancel is None:
                self._cancel = reason

    def wait(self, seconds: float = 30) -> None:
        worker = self._worker
        if worker is not None:
            worker.join(seconds)

    def close(self) -> None:
        """When the app ends, nothing it started keeps running."""
        self.cancel_running("The app closed.")
        process = self._process
        if process is not None:
            opencode.end_tree(process)

    def run_checks(self, job_id: str, digest: str) -> None:
        with self._lock:
            job = self._job(job_id)
            if self._busy():
                raise UpgradeError("Another request is still running.")
            if job.state not in ("review", "checked", "checks_failed"):
                raise UpgradeError("There is nothing to check for this request.")
            if why := opencode.isolation_problem():
                raise UpgradeError(why)
            self._patch(job, digest)
            workspace = Path(job.workspace) if job.workspace else None
            if workspace is None or not (workspace / "source").is_dir():
                raise UpgradeError("The copy is gone. Build the change again.")
            try:
                plan = source.checks(job.files)
            except SourceError as error:
                raise UpgradeError(str(error)) from None
            job.state, job.message, job.checks = "checking", "Running the checks.", []
            self._begin(job, lambda: self._check(job, workspace, plan))

    def apply(self, job_id: str, digest: str) -> None:
        self._change_live(job_id, digest, undo=False)

    def roll_back(self, job_id: str, digest: str) -> None:
        self._change_live(job_id, digest, undo=True)

    def _change_live(self, job_id: str, digest: str, *, undo: bool) -> None:
        with self._lock:
            job = self._job(job_id)
            if undo and job.state != "applied":
                raise UpgradeError("This change is not applied.")
            if not undo and job.state != "checked":
                raise UpgradeError("Run the checks first. A change is applied only after they all pass.")
            if not undo and not self._saved.config.developer_mode:
                raise UpgradeError("Turn on developer mode first.")
            if not undo and (why := opencode.isolation_problem()):
                raise UpgradeError(why)
            if why := self._source_problem():
                raise UpgradeError(why)
            patch = self._patch(job, digest)
            try:
                source.change_live(self.live_root, patch, undo=undo)
            except SourceError as error:
                raise UpgradeError(str(error)) from None
            restart = "Restart the app to use it." if not undo else "Restart the app to finish."
            job.state = "rolled_back" if undo else "applied"
            job.message = f"{'Rolled back' if undo else 'Applied to the app source'}. {restart}"
            self._drop_workspace(job)
            self._save()

    def forget(self, job_id: str, *, keep_applied: bool = False) -> None:
        with self._lock:
            job = self._job(job_id)
            if job.state in BUSY:
                raise UpgradeError("Cancel it first.")
            if job.state == "applied" and not keep_applied:
                raise UpgradeError("Roll it back first, or choose to keep the change.")
            self._forget(job)
            self._save()

    def _forget(self, job: Job) -> None:
        self._start_tickets.pop(job.id, None)
        self._drop_workspace(job)
        self._patch_file(job).unlink(missing_ok=True)
        self._saved.jobs.remove(job)

    # --- the worker -----------------------------------------------------------------------------

    def _stopper(self, *, uses_ai: bool) -> Callable[[], str | None]:
        checked = [0.0]

        def stop() -> str | None:
            if self._cancel:
                return self._cancel
            if uses_ai and monotonic() - checked[0] > 1:
                checked[0] = monotonic()
                if reason := self.state.ai_policy.blocked() or self.state.ai_policy.network_blocked():
                    return REASONS[reason]
            return None

        return stop

    def _started(self, process) -> None:
        self._process = process

    def _clean(self, text: str) -> str:
        for secret in self.state.secrets.values():
            text = text.replace(secret, "[key]")
        return re.sub(r"[^\S\n]+", " ", re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text)).strip()

    def _guard(self, job: Job, work: Callable[[], None]) -> None:
        checking = job.state == "checking"
        try:
            work()
            return
        except Stopped as error:
            end, text = "cancelled", str(error)
        except (RunError, SourceError, ModError) as error:
            end, text = "failed", str(error)
        except Exception as error:  # a worker must never leave the request "running"
            end, text = "failed", f"Something went wrong ({type(error).__name__}). Nothing was changed."
        finally:
            self._process = None
        text = self._clean(text)
        with self._lock:
            if self._cancel:  # ending the program can look like its own failure first
                end, text = "cancelled", self._cancel
            # A stopped check leaves a diff the owner can still check again.
            job.state = "review" if checking else end
            job.message = text
            if not checking:
                self._drop_workspace(job)
            self._save()

    def _settle(self, job: Job, state: JobState, message: str) -> None:
        with self._lock:
            if self._cancel:
                raise Stopped(self._cancel)
            job.state, job.message = state, message
            if job.kind == "mod":
                self._drop_workspace(job)
            self._save()

    def _run(
        self,
        job: Job,
        exe: Path,
        prompt: str,
        cwd: Path,
        env: dict,
        limit: float,
        *,
        mod_launch: opencode.LocalModLaunch | None = None,
        stop: Callable[[], str | None] | None = None,
    ) -> None:
        before = job.steps, job.refused

        def note(progress: Progress) -> None:
            with self._lock:
                job.steps, job.refused = before[0] + progress.steps, before[1] + progress.refused

        opencode.run(
            exe,
            prompt,
            cwd,
            env,
            stop=stop or self._stopper(uses_ai=True),
            timeout=limit,
            on_progress=note,
            started=self._started,
            mod_launch=mod_launch,
        )

    def _build(self, job: Job, workspace: Path, exe: Path, route: engine.Route, key: str | None) -> None:
        opencode.require_isolation()
        env = opencode.child_env(workspace / "home", route.spec, route.model, key)
        if job.kind == "source":
            tree = source.copy(self.live_root, workspace)
            opencode.self_check(exe, tree, env)
            self._run(job, exe, _source_prompt(job.requirement), tree, env, SOURCE_SECONDS)
            found = source.diff(workspace)
            self._refuse_keys(found.patch.decode("utf-8", "replace"))
            with self._lock:
                self._patch_file(job).write_bytes(found.patch)
                job.files, job.diff_digest = found.files, found.digest
            self._settle(job, "review", "Read the diff. Nothing in the app has changed.")
            return

        room = workspace / "room"
        self._furnish(job, room)
        opencode.self_check(exe, room, env)
        self._run(job, exe, _mod_prompt(job.requirement, job.mod_id), room, env, MOD_SECONDS)
        try:
            self._check_mod(job, room / "mod")
        except ModError as error:
            fix = (
                f"The app refused the files in mod/: {error}\nCorrect them and follow GUIDE.md. "
                f"The request was:\n{job.requirement}"
            )
            self._run(job, exe, fix, room, env, MOD_SECONDS)
            self._check_mod(job, room / "mod")
        if self._cancel:
            raise Stopped(self._cancel)
        package = self._mods().propose(room / "mod", job.mod_id)
        manifest = package.manifest
        with self._lock:
            job.result_mod = manifest.id
        self._settle(
            job,
            "ready",
            f"{manifest.name} {manifest.version} is waiting in Mods. Install it there to use it.",
        )

    def say(self, job: Job, message: str, *, steps: int | None = None) -> None:
        """What the owner reads while it runs."""
        with self._lock:
            job.message = message
            if steps is not None:
                job.steps = steps

    def _build_own_plan(
        self, job: Job, workspace: Path, route: engine.Route, fingerprint: str, old: Package | None
    ) -> None:
        def current() -> str | None:
            with self.state.lock, self._lock:
                if self._cancel:
                    return self._cancel
                if reason := self.state.ai_policy.blocked() or self.state.ai_policy.network_blocked():
                    return REASONS[reason]
                if self.plan(job.kind, job.requirement, job.mod_id).digest != fingerprint:
                    return "Your AI plan, the mod or a setting changed after you started it."
            return None

        with self.state.lock:
            own = plans.load(self.state.conn).get(route.engine)
        if own is None:
            raise Stopped("Your AI plan was removed after you started it.")
        messages = own_plan.request(
            GUIDE.read_text("utf-8"), EXAMPLE, job.requirement, old, agent=route.is_agent
        )
        self._refuse_keys("\n".join(m.content for m in messages))
        package = own_plan.build(self, job, workspace, route, own, messages, current)
        with self.state.lock, self._lock:
            if reason := current():
                raise Stopped(reason)
            result = self._mods()._propose(package, job.mod_id)
            job.result_mod = result.manifest.id
            self._settle(
                job, "ready", f"{result.manifest.name} is waiting in Mods. It was not installed or run."
            )

    @staticmethod
    def _ordinary(path: Path, *, directory: bool = False) -> None:
        info = path.lstat()
        if (
            not (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode))
            or getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
            or (not directory and info.st_nlink != 1)
        ):
            raise ModError("Local mod output contained a linked or unexpected file.", 422)

    def _room_snapshot(self, room: Path) -> dict[str, str]:
        self._ordinary(room, directory=True)
        if set(p.name for p in islice(room.iterdir(), 4)) != {"GUIDE.md", "example", "mod"}:
            raise ModError("Local mod output changed unexpected files.", 422)
        self._ordinary(room / "example", directory=True)
        self._ordinary(room / "mod", directory=True)
        files = [room / "GUIDE.md", *sorted(islice((room / "example").iterdir(), 11))]
        if len(files) > 10:
            raise ModError("Local mod output changed unexpected files.", 422)
        result = {}
        for file in files:
            self._ordinary(file)
            if file.stat().st_size > 512_000:
                raise ModError("Local mod output changed unexpected files.", 422)
            result[file.relative_to(room).as_posix()] = hashlib.sha256(file.read_bytes()).hexdigest()
        return result

    def _mod_input_snapshot(self, folder: Path) -> dict[str, str]:
        self._ordinary(folder, directory=True)
        files = list(islice(folder.iterdir(), 4))
        if len(files) > 3:
            raise ModError("Local mod self-check changed the input files.", 422)
        result = {}
        for file in files:
            self._ordinary(file)
            if file.stat().st_size > 256 * 1024:
                raise ModError("Local mod input files exceeded the bound.", 422)
            result[file.name] = hashlib.sha256(file.read_bytes()).hexdigest()
        return result

    def _build_local_mod(
        self,
        job: Job,
        workspace: Path,
        exe: Path,
        route: Route,
        fingerprint: str,
        approved_old: Package | None,
        selected_key: str | None,
    ) -> None:
        if job.kind != "mod":
            raise RunError("Only local mod generation is permitted.")
        room = workspace / "room"

        def admit() -> None:
            with self.state.lock, self._lock:
                if self._cancel:
                    raise Stopped(self._cancel)
                plan = self.plan(job.kind, job.requirement, job.mod_id)
                if not self._local_mod_mode(job.kind) or plan.problem or plan.digest != fingerprint:
                    raise Stopped("Local mod approval, model or privacy settings changed.")
                self._refuse_keys(job.requirement)
                if job.mod_id:
                    old = self._mods().files_of(job.mod_id)
                    if approved_old is None or old.digest != approved_old.digest:
                        raise Stopped("The previous mod changed after approval.")
                    self._refuse_keys(
                        approved_old.manifest.model_dump_json() + approved_old.script + approved_old.style
                    )

        def stop() -> str | None:
            try:
                admit()
            except (Stopped, RunError, ModError):
                return "Local mod approval, model or privacy settings changed."
            return None

        with self.state.lock, self._lock:
            admit()
            self._furnish(job, room, approved_old=approved_old, captured=True)
        untouched = self._room_snapshot(room)
        mod_input = self._mod_input_snapshot(room / "mod")

        @contextmanager
        def dispatch_guard() -> Iterator[None]:
            # Owner-controlled model, key, privacy and settings mutations cannot interleave
            # with authorization and subprocess dispatch. Internal CLI calls are not brokered.
            with self.state.lock, self._lock:
                yield

        def check_environment(env: Mapping[str, str], actual_run: bool) -> None:
            # Called under the same dispatch locks at both admission points. Read
            # the current key set, not the values observed before the debug run.
            current = set(self.state.secrets.values())
            for secret_name in self.state.secrets.names():
                secret = self.state.secrets.get(secret_name)
                if not secret or secret not in current:
                    continue
                for name, value in env.items():
                    if secret in value and not (
                        actual_run
                        and isinstance(route, engine.Route)
                        and name == opencode.KEY_ENV
                        and route.engine == "router"
                        and secret_name == route.spec.api_key_secret
                        and secret == selected_key == value
                    ):
                        raise RunError("The generated process environment contains an unrelated saved key.")

        launch = opencode.LocalModLaunch(
            exe,
            room,
            None if isinstance(route, NativeRoute) else route.spec,
            route.model,
            admit,
            selected_key=selected_key,
            dispatch_guard=dispatch_guard,
            check_environment=check_environment,
        )
        with self.state.lock, self._lock:
            admit()
            check_environment(launch.env, True)
            check_environment(launch.debug_env, False)
        try:
            opencode.mod_self_check(launch, stop, self._started)
        finally:
            self._process = None
        if self._room_snapshot(room) != untouched or self._mod_input_snapshot(room / "mod") != mod_input:
            raise ModError("Local mod self-check changed the room.", 422)
        self._run(
            job,
            exe,
            _mod_prompt(job.requirement, job.mod_id),
            room,
            launch.env,
            MOD_SECONDS,
            mod_launch=launch,
            stop=stop,
        )
        with self.state.lock, self._lock:
            admit()
            if self._room_snapshot(room) != untouched:
                raise ModError("Local mod output changed the guide or example.", 422)
            folder = room / "mod"
            files = list(islice(folder.iterdir(), 4))
            names = {file.name for file in files}
            if len(names) > 3 or MANIFEST_NAME not in names:
                raise ModError("Local mod output included unexpected files.", 422)
            for file in files:
                self._ordinary(file)
            package = self._check_mod(job, folder)
            if names != {
                name for name in (MANIFEST_NAME, package.manifest.entry, package.manifest.style) if name
            }:
                raise ModError("Local mod output included unexpected files.", 422)
            result = self._mods()._propose(package, job.mod_id)
            job.result_mod = result.manifest.id
            self._settle(job, "ready", "A local mod draft is waiting in Mods. It was not installed or run.")

    def _furnish(
        self, job: Job, room: Path, *, approved_old: Package | None = None, captured: bool = False
    ) -> None:
        room.mkdir()
        shutil.copyfile(GUIDE, room / "GUIDE.md")
        shutil.copytree(EXAMPLE, room / "example", ignore=shutil.ignore_patterns("__pycache__"))
        (room / "mod").mkdir()
        if job.mod_id is None:
            return
        if captured and approved_old is None:
            raise ModError("The captured prior mod is unavailable.", 422)
        old = approved_old if captured else self._mods().files_of(job.mod_id)
        assert old is not None
        manifest = old.manifest
        (room / "mod" / MANIFEST_NAME).write_text(
            manifest.model_dump_json(indent=1, exclude_none=True), encoding="utf-8"
        )
        for name, text in ((manifest.entry, old.script), (manifest.style, old.style)):
            if name:
                (room / "mod" / name).write_text(text, encoding="utf-8", newline="")

    def _check_mod(self, job: Job, folder: Path) -> Package:
        package = load_package(folder)
        if job.mod_id and package.manifest.id != job.mod_id:
            raise ModError(f'mod.json: id must stay "{job.mod_id}"', 422)
        self._refuse_keys(package.manifest.model_dump_json() + package.script + package.style)
        return package

    def _refuse_keys(self, text: str) -> None:
        if any(secret in text for secret in self.state.secrets.values()):
            raise RunError("The result contained one of your saved keys, so it was thrown away.")

    def _check(self, job: Job, workspace: Path, plan: list[source.Check]) -> None:
        opencode.require_isolation()
        env = source.check_env(workspace)
        for check in plan:
            lines: list[bytes] = []

            def keep(line: bytes, lines=lines) -> None:
                lines.append(line[:2000])
                del lines[:-60]

            code = opencode.supervise(
                check.argv,
                workspace / "source" / check.folder,
                env,
                on_line=keep,
                stop=self._stopper(uses_ai=False),
                timeout=check.minutes * 60,
                started=self._started,
            )
            text = self._clean(b"".join(lines).decode("utf-8", "replace"))
            result = CheckResult(
                name=check.name, passed=code == 0, output="" if code == 0 else _clip(text, 3000)
            )
            with self._lock:
                job.checks = [*job.checks, result]
            if code != 0:
                self._settle(job, "checks_failed", f"{check.name} failed, so this cannot be applied.")
                return
        done = "All checks passed." if plan else "These files have no automatic checks."
        self._settle(job, "checked", f"{done} The app is still unchanged.")


def _mod_prompt(requirement: str, mod_id: str | None) -> str:
    task = (
        f'Change the existing mod in mod/. Keep its id "{mod_id}" and raise its version.'
        if mod_id
        else "Write one new mod in the folder mod/."
    )
    return (
        f"{task} It adds a feature to a desktop study app for its one user.\n"
        "Read GUIDE.md first: it is the complete contract. example/ is a working mod.\n"
        "Write only mod/mod.json, mod/mod.js and, if needed, mod/style.css. You have file tools only: no "
        "shell and no internet, and you cannot run or test anything.\n"
        "Ask for the fewest capabilities. If the feature needs something a mod cannot do, build the closest "
        "useful part and say in the description what is missing. Never fake study data.\n\n"
        f"The user's request:\n{requirement}\n"
    )


def _source_prompt(requirement: str) -> str:
    return (
        "This folder is a copy of the source of a desktop study app. Read CLAUDE.md, then make the smallest "
        "complete change for the request below, with tests.\n"
        f"Change only: {source.SCOPE}. No new packages, no database migrations, no changes to scripts, "
        "workflows or settings files. You have file tools only: no shell and no internet. The user reads "
        "your diff and runs the checks.\n\n"
        f"The user's request:\n{requirement}\n"
    )


def of(state: AppState) -> UpgradeService:
    with state.lock:
        if state.upgrades is None:
            state.upgrades = UpgradeService(state)
        return state.upgrades
