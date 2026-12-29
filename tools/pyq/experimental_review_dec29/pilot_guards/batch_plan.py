"""Deterministic bulk pilot planning only; no GPU execution or import.

Caller must independently replay immutable per-paper journals and verify
preflight receipts. This module plans from their projections, not raw inputs.
"""
import json

from pilot_guards import SHA, digest_bytes
from scheduling import KEY, workers_for

PIN_KEYS = {"source", "runner", "manifest", "model_receipt"}
PASSED = "pilot-passed-operator-review"
STATES = {"pilot-pending", "manual-reconcile", "pilot-held", PASSED}


def _digest(value):
    return digest_bytes(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                  ensure_ascii=True).encode())


def _sha(value):
    return isinstance(value, str) and SHA.fullmatch(value) is not None


def _key(value):
    return isinstance(value, str) and KEY.fullmatch(value) is not None


def _same_scope(paper, receipt):
    return (isinstance(receipt, dict)
            and receipt.get("id") == paper["id"]
            and receipt.get("pins") == paper["pins"])


def _ready(paper, proof):
    return (_same_scope(paper, proof)
            and _sha(proof.get("preflight_sha256"))
            and proof.get("format_sha256") == paper["format_sha256"]
            and proof.get("source_ready") is True
            and proof.get("format_ready") is True)


def _state(paper, journal):
    if journal is None:
        return "pilot-pending"
    if (not _same_scope(paper, journal)
            or not isinstance(journal.get("state"), str)
            or journal.get("state") not in STATES
            or not _sha(journal.get("checkpoint_sha256"))):
        return "invalid"
    return journal["state"]


def _device_ids(devices, exclusive, parallel):
    if not isinstance(devices, list):
        raise ValueError("device roster")
    ids = set()
    ready = []
    for device in sorted(devices, key=lambda d: str(d.get("id"))):
        i = device.get("id")
        if not _key(i) or i in ids:
            raise ValueError("duplicate or invalid device")
        ids.add(i)
        cap = workers_for(device["available"], device["peak"], device["reserve"],
                          exclusive, False)
        if cap >= 1:
            ready.append(i)
    return ready[:2 if parallel is True else 1]


def build_plan(papers, family_leaders, preflight, journals, devices, exclusive=False, parallel=False):
    """Plan at most one pilot per eligible device, never remainder execution."""
    if not isinstance(papers, list) or not papers or len(papers) > 10000:
        raise ValueError("paper roster bounds")
    if not all(isinstance(x, dict) for x in (family_leaders, preflight, journals)):
        raise ValueError("receipt map schema")
    roster, families = {}, {}
    for paper in papers:
        if (not isinstance(paper, dict) or set(paper) != {"id", "family", "format_sha256", "pins"}
                or not _key(paper["id"]) or not _key(paper["family"])
                or not _sha(paper["format_sha256"]) or paper["id"] in roster
                or not isinstance(paper["pins"], dict) or set(paper["pins"]) != PIN_KEYS
                or not all(_sha(pin) for pin in paper["pins"].values())):
            raise ValueError("invalid paper binding")
        roster[paper["id"]] = paper
        group = families.setdefault(paper["family"], [])
        if group and (group[0]["format_sha256"] != paper["format_sha256"]
                      or any(group[0]["pins"][k] != paper["pins"][k]
                             for k in ("runner", "model_receipt"))):
            raise ValueError("mixed family format or runner")
        group.append(paper)
    if set(family_leaders) != set(families):
        raise ValueError("family leader roster")
    for fam, leader in family_leaders.items():
        if leader not in roster or roster[leader]["family"] != fam:
            raise ValueError("family leader mismatch")
    if set(preflight) - set(roster) or set(journals) - set(roster):
        raise ValueError("unexpected paper receipt")
    def state(i):
        if i in journals and journals[i] is None:
            return "invalid"
        return _state(roster[i], journals.get(i))
    def ready(i):
        return _ready(roster[i], preflight.get(i))
    rows = []
    for identity, paper in sorted(roster.items()):
        leader = family_leaders[paper["family"]]
        own, family = state(identity), state(leader)
        if not ready(identity):
            status = "held-preflight"
        elif own == "invalid":
            status = "held-invalid-checkpoint"
        elif own == "manual-reconcile":
            status = "held-reconcile"
        elif own == "pilot-held":
            status = "held-paper-pilot"
        elif not ready(leader) or family in ("invalid", "manual-reconcile", "pilot-held"):
            status = "held-family-pilot"
        elif identity == leader:
            status = "operator-review" if own == PASSED else "family-pilot-ready"
        elif family != PASSED:
            status = "await-family-pilot"
        else:
            status = "operator-review" if own == PASSED else "paper-pilot-ready"
        rows.append({"id": identity, "family": paper["family"], "state": status})
    available = _device_ids(devices, exclusive is True, parallel)
    # Prioritize independent family pilot gates, then individual scope pilots.
    queue = sorted((row for row in rows if row["state"] in
                    ("family-pilot-ready", "paper-pilot-ready")),
                   key=lambda row: (row["state"] != "family-pilot-ready", row["id"]))
    dispatch = [{"paper": item["id"], "device": device, "scope": "pilot-only"}
                for item, device in zip(queue, available)]
    # A snapshot digest is a comparison aid, not an authentication mechanism.
    snapshot = _digest({"roster": [roster[i] for i in sorted(roster)],
                        "leaders": family_leaders, "preflight": preflight,
                        "journals": journals,
                        "devices": sorted(devices, key=lambda d: d["id"]),
                        "exclusive": exclusive is True, "parallel": parallel is True})
    return {"snapshot_sha256": snapshot, "papers": rows, "dispatch": dispatch,
            "review_only": True, "can_execute_remainder": False,
            "owner_verified": False, "importable": False}
