"""Developer mode: a copy of the committed source, its reviewed diff, the checks, and apply or roll back.

OpenCode never sees the live tree or any git data. The copy's git folder is kept beside it, because git
settings inside a folder the model can write would let it choose programs for us to run.
"""

from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from jarvis.brain.code_runner_contract import SourceFile
from jarvis.brain.upgrades import opencode
from jarvis.brain.upgrades.opencode import WINDOWS, owner_env

LIVE_ROOT = Path(__file__).resolve().parents[6]
MAX_PATCH = 400_000
MAX_FILES = 40
SCOPE = (
    "apps/sidecar/src, apps/sidecar/tests, apps/desktop/src, packages/shared/src, docs (.py, .ts, .tsx, "
    ".css, .md) and specs/*.feature"
)


class SourceError(Exception):
    """The text is safe to show."""


@dataclass(frozen=True)
class Diff:
    patch: bytes
    files: list[str]

    @property
    def digest(self) -> str:
        return hashlib.sha256(self.patch).hexdigest()


def _git(cwd: Path, *args: str, data: bytes | None = None, ok: tuple[int, ...] = (0,)) -> bytes:
    exe = shutil.which("git")
    if exe is None:
        raise SourceError("Git is not installed, and developer mode needs it.")
    fixed = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=.no-hooks", "-c", "core.autocrlf=false"]
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}
    try:
        done = subprocess.run(
            [exe, *fixed, *args],
            cwd=cwd,
            env=owner_env() | {"GIT_TERMINAL_PROMPT": "0"},
            input=data if data is not None else b"",
            capture_output=True,
            timeout=300,
            check=False,
            **flags,
        )
    except (OSError, subprocess.SubprocessError):
        raise SourceError("Git did not finish.") from None
    if done.returncode not in ok:
        raise SourceError("Git refused: " + done.stderr.decode("utf-8", "replace").strip()[:300])
    return done.stdout


def why_not(root: Path) -> str | None:
    if getattr(sys, "frozen", False) or not (root / ".git").exists():
        return "Source changes work only when the app runs from its git source folder."
    if not (root / "apps" / "sidecar" / "pyproject.toml").is_file():
        return "This folder is not the app's source."
    return None if shutil.which("git") else "Git is not installed, and developer mode needs it."


def copy(root: Path, workspace: Path) -> Path:
    """The last commit only: no uncommitted work, history, remotes or git data."""
    tree, git_dir = workspace / "source", workspace / "git"
    _git(
        workspace,
        "clone",
        "--quiet",
        "--no-checkout",
        "--no-tags",
        "--depth=1",
        f"--separate-git-dir={git_dir}",
        root.as_uri(),
        str(tree),
    )
    _in(workspace, "checkout", "--quiet", "--force", "HEAD")
    (tree / ".git").unlink()
    return tree


def _in(workspace: Path, *args: str) -> bytes:
    tree = workspace / "source"
    return _git(tree, f"--git-dir={workspace / 'git'}", f"--work-tree={tree}", *args)


def _in_scope(path: str) -> bool:
    if path.startswith("specs/") and path.endswith(".feature") and path.count("/") == 1:
        path = "docs/" + path[len("specs/") : -len("feature")] + "md"
    try:
        SourceFile(path=path, sha256="0" * 64)
    except ValueError:
        return False
    return True


def diff(workspace: Path) -> Diff:
    _in(workspace, "add", "--all")
    options = ("--cached", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color")
    fields = _in(workspace, "diff", *options, "--raw", "-z", "HEAD").decode("utf-8", "replace").split("\0")
    files, refused = [], []
    for info, path in zip(fields[::2], fields[1::2], strict=False):
        before, after = info.lstrip(":").split(" ")[:2]
        plain = (before == after and after in ("100644", "100755")) or (before, after) in (
            ("000000", "100644"),
            ("100644", "000000"),
        )
        files.append(path)
        if not plain or not _in_scope(path):
            refused.append(path)
    if refused:
        raise SourceError(
            f"It changed files that this app never takes from a bot: {', '.join(sorted(refused)[:5])}. "
            f"Allowed: {SCOPE}."
        )
    if not files:
        raise SourceError("OpenCode finished without changing anything.")
    patch = _in(workspace, "diff", *options, "--binary", "--full-index", "HEAD")
    if len(files) > MAX_FILES or len(patch) > MAX_PATCH:
        raise SourceError("The change is too large to review. Ask for a smaller one.")
    return Diff(patch, sorted(files))


@dataclass(frozen=True)
class Check:
    name: str
    argv: list[str]
    folder: str
    minutes: int = 30


def checks(files: list[str]) -> list[Check]:
    """The repository's checks for the parts that changed. They use installed tools and stay offline."""
    out = []
    if any(f.startswith("apps/sidecar/") for f in files):
        python = [sys.executable, "-m"]
        out += [
            Check("Python lint", [*python, "ruff", "check", "."], "apps/sidecar", 5),
            Check("Python tests", [*python, "pytest", "-q", "-x"], "apps/sidecar", 90),
        ]
    if any(f.startswith(("apps/desktop/", "packages/shared/")) for f in files):
        pnpm = shutil.which("pnpm")
        if pnpm is None:
            raise SourceError("pnpm is not installed, so the desktop checks cannot run.")
        out += [
            Check(
                "Desktop packages",
                [pnpm, "install", "--frozen-lockfile", "--offline", "--ignore-scripts"],
                ".",
                10,
            ),
            Check("Type check", [pnpm, "typecheck"], ".", 10),
            Check("Desktop lint", [pnpm, "lint"], ".", 10),
            Check(
                "Desktop tests",
                [pnpm, "--filter", "desktop", "exec", "vitest", "run", "--testTimeout=30000"],
                ".",
            ),
        ]
    return out


def check_env(workspace: Path) -> dict[str, str]:
    # The running Python has the live package installed; the copy must win.
    return owner_env() | {"PYTHONPATH": str(workspace / "source" / "apps" / "sidecar" / "src"), "CI": "1"}


def change_live(root: Path, patch: bytes, *, undo: bool = False) -> None:
    """All or nothing: git checks every file before it writes the first one."""
    if not undo and (why := opencode.isolation_problem()):
        raise SourceError(why)
    way = ("--reverse",) if undo else ()
    try:
        _git(root, "apply", "--check", "--whitespace=nowarn", *way, "-", data=patch)
    except SourceError as error:
        why = (
            "The files were edited after the change was applied, so nothing was rolled back."
            if undo
            else "The app's files changed in the same places since the copy was made, so nothing was applied."
        )
        raise SourceError(f"{why} {error}") from None
    _git(root, "apply", "--whitespace=nowarn", *way, "-", data=patch)
