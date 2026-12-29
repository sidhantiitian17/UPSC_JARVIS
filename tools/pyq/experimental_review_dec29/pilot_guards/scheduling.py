"""Sequential, review-only pilot scheduling primitives; no model invocation."""
import hashlib
import json
import os
import re
from pathlib import Path

HEX = re.compile(r"[0-9a-f]{64}\Z")
KEY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\Z")


def digest_file(p):
    with Path(p).open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify_files(pins):
    """Call with exact operator-pinned file paths before an independent pilot."""
    if not pins:
        raise ValueError("at least one immutable file required")
    for path, expected in pins.items():
        if not HEX.fullmatch(expected) or not Path(path).is_file() or Path(path).is_symlink():
            raise ValueError("invalid immutable input")
        if digest_file(path) != expected:
            raise ValueError("input hash disagreement")


def _write_once(path, value):
    """Exclusive creation; partial writes cause refusal on resume, never repair in place."""
    with path.open("x", encoding="utf-8") as f:
        json.dump(value, f, sort_keys=True, separators=(",", ":"))
        f.flush()
        os.fsync(f.fileno())


def _read(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("checkpoint not a regular file")
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def gate_result(expected, observed, required_per_mille):
    """Score each declared stratum independently; strict denominator and no rounding."""
    if not expected or expected.keys() != observed.keys():
        raise ValueError("gate roster mismatch")
    if type(required_per_mille) is not int or not 1 <= required_per_mille <= 1000:
        raise ValueError("invalid required threshold")
    for s, total in expected.items():
        count = observed[s]
        if type(total) is not int or type(count) is not int or total < 1 or not 0 <= count <= total:
            raise ValueError("invalid denominator")
    return all(observed[s] * 1000 >= total * required_per_mille for s, total in expected.items())


def workers_for(measured_available, measured_peak, reserved, no_other_active, allow_parallel):
    """Conservative capacity recommendation; never schedules or allocates a GPU."""
    if any(type(x) is not int or x < 0 for x in (measured_available, reserved)):
        raise ValueError("invalid measured memory")
    if type(measured_peak) is not int or measured_peak <= 0:
        raise ValueError("peak must be measured")
    if no_other_active is not True:
        return 0
    cap = max(0, measured_available - reserved) // measured_peak
    return min(cap, 2 if allow_parallel is True else 1)


class PilotJournal:
    """Single operator owns a private root and separate paper/attempt directories.

    An existing start without a terminal receipt blocks automatic continuation.
    This small helper does not arbitrate a shared GPU or authenticate operator data.
    """
    def __init__(self, root, paper, attempt, pinned, expected, threshold):
        if not KEY.fullmatch(paper) or not KEY.fullmatch(attempt):
            raise ValueError("invalid paper or attempt key")
        root = Path(root)
        if not root.is_dir() or root.is_symlink():
            raise ValueError("private root required")
        for name in ("source", "model_receipt", "runner", "manifest"):
            if not HEX.fullmatch(str(pinned.get(name, ""))):
                raise ValueError("missing immutable pin")
        if set(pinned) != {"source", "model_receipt", "runner", "manifest"}:
            raise ValueError("unexpected pin")
        gate_result(expected, dict.fromkeys(expected, 0), threshold)
        self.binding = {"paper": paper, "attempt": attempt, "pins": dict(pinned),
                        "expected": dict(expected), "threshold_per_mille": threshold}
        paperdir = root / paper
        paperdir.mkdir(mode=0o700, exist_ok=True)
        if paperdir.is_symlink() or not paperdir.is_dir():
            raise ValueError("invalid paper directory")
        self.path = paperdir / attempt
        self.path.mkdir(mode=0o700, exist_ok=True)
        if self.path.is_symlink() or not self.path.is_dir():
            raise ValueError("invalid attempt directory")
        plan = self.path / "plan.json"
        if plan.exists():
            if _read(plan) != self.binding:
                raise ValueError("attempt binding disagreement")
        else:
            if any(self.path.iterdir()):
                raise ValueError("unbound attempt output")
            _write_once(plan, self.binding)

    def state(self):
        if _read(self.path / "plan.json") != self.binding:
            raise ValueError("plan binding disagreement")
        start = self.path / "pilot-start.json"
        end = self.path / "pilot-end.json"
        if not start.exists() and not end.exists():
            return "pilot-pending"
        if _read(start) != self.binding:
            raise ValueError("start binding disagreement")
        if not end.exists():
            return "manual-reconcile"
        r = _read(end)
        if r.get("binding") != self.binding:
            raise ValueError("end binding disagreement")
        if not HEX.fullmatch(r.get("artifact_sha256", "")):
            raise ValueError("missing artifact digest")
        verify_files({self.path / "pilot-artifact": r["artifact_sha256"]})
        passed = gate_result(self.binding["expected"], r["observed"],
                             self.binding["threshold_per_mille"])
        if type(r["passed"]) is not bool or passed != r["passed"]:
            raise ValueError("gate receipt mismatch")
        return "pilot-passed-operator-review" if passed else "pilot-held"

    def begin(self):
        if self.state() != "pilot-pending":
            raise ValueError("attempt not pending")
        _write_once(self.path / "pilot-start.json", self.binding)

    def finish(self, observed, artifact_sha256):
        if self.state() != "manual-reconcile" or not HEX.fullmatch(artifact_sha256):
            raise ValueError("invalid completion")
        verify_files({self.path / "pilot-artifact": artifact_sha256})
        passed = gate_result(self.binding["expected"], observed,
                             self.binding["threshold_per_mille"])
        _write_once(self.path / "pilot-end.json",
                    {"binding": self.binding, "observed": observed, "passed": passed,
                     "artifact_sha256": artifact_sha256})
        return self.state()
