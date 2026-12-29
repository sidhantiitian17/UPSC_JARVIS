import unittest

from batch_plan import build_plan
from pilot_guards import digest_bytes


def pin(s):
    return digest_bytes(s.encode())


def roster(n=99):
    out = []
    for i in range(n):
        family = f"family-{i // 11:02}"
        name = f"fiction-{i:03}"
        out.append({"id": name, "family": family, "format_sha256": pin(family),
                    "pins": {"source": pin(name), "runner": pin("runner"),
                             "manifest": pin("scope-"+name), "model_receipt": pin("model")}})
    return out


def proof(p):
    return {"id": p["id"], "format_sha256": p["format_sha256"],
            "pins": p["pins"], "preflight_sha256": pin("preflight-"+p["id"]),
            "source_ready": True, "format_ready": True}


def snapshot(p, state="pilot-passed-operator-review"):
    return {"id": p["id"], "pins": p["pins"], "state": state,
            "checkpoint_sha256": pin("checkpoint-"+p["id"])}


DEVICE = [{"id": "device-a", "available": 12000, "peak": 7000, "reserve": 1000},
          {"id": "device-b", "available": 12000, "peak": 7000, "reserve": 1000}]


class BatchPlanTests(unittest.TestCase):
    def setUp(self):
        self.rows = roster()
        self.proofs = {p["id"]: proof(p) for p in self.rows}
        self.leaders = {p["family"]: p["id"] for p in self.rows[::11]}

    def plan(self, journals=None, **kwargs):
        return build_plan(self.rows, self.leaders, self.proofs, journals or {},
                          kwargs.get("devices", DEVICE), kwargs.get("exclusive", True),
                          kwargs.get("parallel", False))

    def test_fictional_99(self):
        plan = self.plan()
        self.assertEqual(len(plan["papers"]), 99)
        self.assertEqual(len(plan["dispatch"]), 1)
        self.assertEqual(sum(p["state"] == "family-pilot-ready" for p in plan["papers"]), 9)
        self.assertEqual(sum(p["state"] == "await-family-pilot" for p in plan["papers"]), 90)

    def test_parallel_requires_distinct_capacity_and_exclusivity(self):
        self.assertEqual(len(self.plan(parallel=True)["dispatch"]), 2)
        self.assertEqual(len(self.plan(exclusive=False, parallel=True)["dispatch"]), 0)
        dev = [dict(DEVICE[0], available=20000), dict(DEVICE[1], available=2000)]
        self.assertEqual(len(self.plan(devices=dev, parallel=True)["dispatch"]), 1)

    def test_family_and_individual_hold_independent(self):
        journals = {self.rows[0]["id"]: snapshot(self.rows[0], "pilot-held"),
                    self.rows[11]["id"]: snapshot(self.rows[11]),
                    self.rows[12]["id"]: snapshot(self.rows[12], "pilot-held")}
        plan = self.plan(journals, parallel=True)
        by = {p["id"]: p["state"] for p in plan["papers"]}
        self.assertEqual(by[self.rows[1]["id"]], "held-family-pilot")
        self.assertEqual(by[self.rows[12]["id"]], "held-paper-pilot")
        self.assertEqual(by[self.rows[13]["id"]], "paper-pilot-ready")
        self.assertEqual(by[self.rows[22]["id"]], "family-pilot-ready")

    def test_preflight_and_tamper(self):
        p = self.rows[0]
        self.proofs[p["id"]] = {**proof(p), "pins": {**p["pins"], "source": pin("wrong")}}
        self.proofs.pop(self.rows[11]["id"])
        plan = self.plan()
        by = {p["id"]: p["state"] for p in plan["papers"]}
        self.assertEqual(by[p["id"]], "held-preflight")
        self.assertEqual(by[self.rows[11]["id"]], "held-preflight")
        self.assertEqual(by[self.rows[1]["id"]], "held-family-pilot")

    def test_resume_no_rerun(self):
        j = {self.rows[0]["id"]: snapshot(self.rows[0]),
             self.rows[1]["id"]: snapshot(self.rows[1], "manual-reconcile")}
        a = self.plan(j)
        self.rows.reverse()
        b = self.plan(j)
        self.assertEqual(a, b)
        by = {p["id"]: p["state"] for p in a["papers"]}
        self.assertEqual(by["fiction-000"], "operator-review")
        self.assertEqual(by["fiction-001"], "held-reconcile")
        self.assertNotIn("fiction-000", [r["paper"] for r in a["dispatch"]])
        self.assertNotIn("fiction-001", [r["paper"] for r in a["dispatch"]])

    def test_corrupt_projection_holds_only_affected_scope(self):
        p = self.rows[0]
        for bad in (None, {**snapshot(p), "state": []}, {**snapshot(p), "checkpoint_sha256": "bad"}):
            by = {q["id"]: q["state"] for q in self.plan({p["id"]: bad})["papers"]}
            self.assertEqual(by[p["id"]], "held-invalid-checkpoint")
            self.assertEqual(by[self.rows[1]["id"]], "held-family-pilot")
            self.assertEqual(by[self.rows[11]["id"]], "family-pilot-ready")

    def test_mixed_format_rejected(self):
        self.rows[1]["format_sha256"] = pin("different")
        with self.assertRaises(ValueError):
            self.plan()

    def test_unknown_checkpoint_rejected(self):
        with self.assertRaises(ValueError):
            self.plan({"unlisted": snapshot(self.rows[0])})


if __name__ == "__main__":
    unittest.main()
