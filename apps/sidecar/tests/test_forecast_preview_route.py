"""Synthetic-only preview route and pure projection tests."""
import json
import sqlite3
import unittest
from dataclasses import replace
from datetime import date
from fractions import Fraction
from threading import RLock
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from jarvis.forecast.blueprints import PAPER_IDS, PaperSpec, SectionSpec
from jarvis.forecast.preview_service import (
    PROFILE_SELECTION_KEY,
    UI_PAPER_IDS,
    build_preview,
)
from jarvis.routers.forecast_preview import build_router
from jarvis.security import make_token_dependency
from tests.test_forecast_evidence_adapter import TAXONOMY, adapt, exam, pin

TOKEN = "fixture-token-0000"
PATH = "/forecast/preview"
CUTOFF = date(2026, 12, 28)


class PreviewRouteTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:", check_same_thread=False)
        self.addCleanup(self.conn.close)
        self.conn.execute("create table setting(key text primary key,value_json text)")
        self.conn.commit()
        self.state = SimpleNamespace(
            conn=self.conn, lock=RLock(), _profile=lambda: "fixture-profile",
            llm=Mock(side_effect=AssertionError("model must not run")),
        )
        app = FastAPI()
        app.include_router(build_router(self.state), dependencies=[Depends(make_token_dependency(TOKEN))])
        self.client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})

    def test_isolated_openapi_contract_exposes_only_closed_read_only_query(self):
        schema = self.client.get("/openapi.json").json()
        operation = schema["paths"][PATH]["get"]
        self.assertEqual(set(schema["paths"][PATH]), {"get"})
        self.assertNotIn("requestBody", operation)
        self.assertEqual({p["name"] for p in operation["parameters"]}, {"paper", "target_year"})
        paper = next(p for p in operation["parameters"] if p["name"] == "paper")
        self.assertEqual(set(paper["schema"]["enum"]), set(PAPER_IDS))
        out = schema["components"]["schemas"]["ForecastPreviewOut"]
        self.assertIn("sourceTrust", out["required"])
        self.assertIn("coverage", out["required"])
        self.assertIn("backtest", out["required"])

    def get(self, **params):
        return self.client.get(PATH, params={"paper": "prelims_gs1", "target_year": "2027"} | params)

    def test_no_source_is_unavailable_read_only_and_unscoreable(self):
        changed = self.conn.total_changes
        out = self.get()
        self.assertEqual(out.status_code, 200, out.text)
        self.assertEqual(out.headers["cache-control"], "no-store")
        body = out.json()
        self.assertEqual(body["scope"]["id"], "prelims:gs1")
        self.assertEqual(body["sourceTrust"], "unavailable")
        self.assertEqual(body["leads"]["status"], "abstained")
        self.assertTrue(all(x["expected"] is None and x["examined"] == 0 for x in body["coverage"]))
        self.assertEqual(body["paper"]["sections"][0]["available"], 0)
        self.assertEqual(body["paper"]["sections"][0]["present"], 100)
        self.assertEqual(body["paper"]["sections"][0]["marksPerQuestion"], "2")
        self.assertFalse(body["paper"]["scoreable"])
        self.assertNotIn("answer", json.dumps(body))
        self.assertEqual(self.conn.total_changes, changed)
        self.state.llm.assert_not_called()

    def test_auth_and_closed_query(self):
        self.assertEqual(TestClient(self.client.app).get(PATH, params={
            "paper": "prelims_gs1", "target_year": "2027"
        }).status_code, 401)
        for kwargs in (
            {"paper": "prelims:gs1"}, {"target_year": "2027.0"}, {"subject": "sociology"},
            {"source": "fixture"}, {"coverage": "audited"}, {"verified": "true"},
        ):
            self.assertEqual(self.get(**kwargs).status_code, 422, kwargs)
        self.assertEqual(
            self.client.get(PATH + "?paper=prelims_gs1&paper=prelims_csat&target_year=2027").status_code, 422
        )
        self.assertEqual(self.client.request(
            "GET", PATH + "?paper=prelims_gs1&target_year=2027", json={"source": "fixture"}
        ).status_code, 422)
        self.assertEqual(set(UI_PAPER_IDS), PAPER_IDS)

    def test_ambiguous_profile_cannot_select_optional(self):
        self.conn.execute(
            "insert into setting values (?,?)",
            (PROFILE_SELECTION_KEY,
             '{"profile":"other","profile":"fixture-profile","optional_subject":"sociology"}'),
        )
        self.assertTrue(self.get(paper="mains_optional_i").json()["scope"]["selectionRequired"])

    def test_unknown_selections_are_not_displayed(self):
        self.conn.execute(
            "insert into setting values (?,?)",
            (PROFILE_SELECTION_KEY, json.dumps({
                "profile": "fixture-profile", "optional_subject": "oops", "qualifying_language": "zz",
            })),
        )
        for paper in ("mains_optional_i", "mains_optional_ii", "mains_qualifying_language"):
            self.assertTrue(self.get(paper=paper).json()["scope"]["selectionRequired"])

    def test_scopes_are_not_inferred_and_local_selection_is_profile_bound(self):
        self.assertTrue(self.get(paper="mains_qualifying_language").json()["scope"]["selectionRequired"])
        self.assertTrue(self.get(paper="mains_optional_i").json()["scope"]["selectionRequired"])
        self.conn.execute(
            "insert into setting values (?,?)",
            (
                PROFILE_SELECTION_KEY,
                json.dumps(
                    {
                        "profile": "foreign-profile",
                        "optional_subject": "sociology",
                        "qualifying_language": "hi",
                    }
                ),
            ),
        )
        self.assertTrue(self.get(paper="mains_optional_i").json()["scope"]["selectionRequired"])
        self.conn.execute(
            "update setting set value_json=? where key=?",
            (
                json.dumps(
                    {
                        "profile": "fixture-profile",
                        "optional_subject": "sociology",
                        "qualifying_language": "hi",
                    }
                ),
                PROFILE_SELECTION_KEY,
            ),
        )
        optional = self.get(paper="mains_optional_i").json()
        self.assertEqual(optional["scope"]["subject"], "sociology")
        self.assertFalse(optional["scope"]["selectionRequired"])
        self.assertNotIn("paper", optional)
        lang = self.get(paper="mains_qualifying_language").json()
        self.assertEqual(lang["scope"]["subject"], "hi")
        self.assertNotIn("paper", lang)
        self.assertNotIn("subject", self.get(paper="mains_gs1").json()["scope"])


class PreviewProjectionTests(unittest.TestCase):
    def test_synthetic_partial_history_keeps_scope_and_never_fabricates_probability(self):
        data = adapt(exam(2018), exam(2020), years=(2018, 2020))
        output = build_preview("prelims_gs1", 2027, CUTOFF, history=data)
        self.assertEqual(output["sourceTrust"], "synthetic_fixture")
        self.assertEqual(output["coverage"][0]["status"], "partial")
        self.assertEqual(output["leads"]["status"], "candidate")
        self.assertEqual(output["backtest"]["status"], "abstained")
        self.assertTrue(all(
            ref["kind"] == "pyq" and ref["availableOn"] < CUTOFF.isoformat()
            for lead in output["leads"]["topics"] for ref in lead["evidence"]
        ))
        self.assertNotIn("probability", json.dumps(output))

    def test_no_owner_authority_from_a_label(self):
        taxonomy = replace(TAXONOMY, theme_ids=(*TAXONOMY.theme_ids, "health", "art", "energy"))
        data = adapt(exam(2018), years=(2018, 2018), taxonomy=taxonomy)
        claimed = replace(data, provenance="owner_reviewed_snapshot")
        out = build_preview("prelims_gs1", 2027, CUTOFF, history=claimed)
        self.assertEqual(out["sourceTrust"], "unavailable")
        self.assertEqual(out["leads"]["status"], "abstained")
        self.assertEqual(out["backtest"]["status"], "abstained")

    def test_zero_folds_are_not_an_evaluation(self):
        taxonomy = replace(TAXONOMY, theme_ids=(*TAXONOMY.theme_ids, "health", "art", "energy"))
        data = adapt(exam(2018), years=(2018, 2018), taxonomy=taxonomy)
        out = build_preview("prelims_gs1", 2027, CUTOFF, history=data)
        self.assertEqual(out["sourceTrust"], "synthetic_fixture")
        self.assertEqual(out["backtest"]["status"], "abstained")

    def test_wrong_scope_and_late_review_abstain(self):
        data = adapt(exam(2018), years=(2018, 2018))
        wrong = build_preview("prelims_csat", 2027, CUTOFF, history=data)
        self.assertEqual(wrong["sourceTrust"], "unavailable")
        self.assertEqual(wrong["leads"]["status"], "abstained")
        e = exam(2018)
        q = e.questions[0]
        late = replace(q.review, version=pin("f", date(2027, 2, 1), "review:late"))
        late_history = adapt(replace(e, questions=(replace(q, review=late),)), years=(2018, 2018))
        out = build_preview("prelims_gs1", 2027, CUTOFF, history=late_history)
        self.assertEqual(out["leads"]["status"], "abstained")
        self.assertEqual(out["coverage"][0]["examined"], 0)

    def test_exact_choice_limits_and_marks_preview_not_score(self):
        spec = PaperSpec("mains_gs1", "fixture-v1", (
            SectionSpec("set-a", "Synthetic section", "written", 3, 1, Fraction(5, 2), max_attempt=2),
            SectionSpec("set-b", "Synthetic section B", "written", 3, 1, Fraction(5, 2), max_attempt=2),
        ), required_attempts=3)
        result = build_preview("mains_gs1", 2027, CUTOFF, blueprint=spec)
        self.assertEqual(result["paper"]["totalAttempts"], 3)
        self.assertEqual(result["paper"]["sections"][0]["attempt"], 1)
        self.assertEqual(result["paper"]["sections"][0]["maxAttempt"], 2)
        self.assertEqual(result["paper"]["sections"][0]["marksPerQuestion"], "5/2")
        self.assertEqual(result["paper"]["blueprint"], "fixture")
        self.assertFalse(result["paper"]["scoreable"])
        self.assertNotIn("paper", build_preview("mains_gs2", 2027, CUTOFF, blueprint=spec))
