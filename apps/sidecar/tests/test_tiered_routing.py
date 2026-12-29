"""M1.3 tiered routing (specs/llm-gateway.feature): code -> local -> cloud -> heavy.

Providers are fakes; no network. The tier floor is the cheapest tier allowed to
answer a task; local_only degrades any higher floor to local instead of refusing.
"""

import json
from pathlib import Path

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.llm.client import LLMClient
from jarvis.llm.config import RoutingConfig, TaskSpec, classify, load_routing
from jarvis.llm.local_setup import LocalSetupOut, effective_routing
from jarvis.llm.types import Message, ProviderError, ProviderResult
from jarvis.study.tagging import tag_passage_detailed

SCHEMA = {
    "type": "object",
    "required": ["answer"],
    "properties": {"answer": {"type": "integer"}},
    "additionalProperties": False,
}


class Fake:
    def __init__(self, name, script, kind="recurring_free"):
        self.name, self.kind, self.script, self.calls = name, kind, list(script), []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(model)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return ProviderResult(text=item, tokens_in=3, tokens_out=2, model=model)


def config(tier="local", task="t"):
    return RoutingConfig.model_validate(
        {
            "providers": {
                "local": {
                    "type": "openai_compat",
                    "kind": "local",
                    "base_url": "http://127.0.0.1:11434/v1",
                },
                "cloud": {"type": "openai_compat", "kind": "recurring_free", "base_url": "http://x/v1"},
            },
            "tasks": {
                task: {
                    "tier": tier,
                    "ladder": [
                        {"provider": "local", "model": "small"},
                        {"provider": "cloud", "model": "big"},
                    ],
                }
            },
        }
    )


@pytest.fixture
def conn():
    c = connect(":memory:")
    migrate(c)
    yield c
    c.close()


def msgs():
    return [Message("user", "hello")]


# --- classify(): the floor ---------------------------------------------------


@pytest.mark.parametrize(
    ("tier", "has_images", "local_only", "floor"),
    [
        ("local", False, False, "local"),  # default LLM task
        ("code", False, False, "code"),  # deterministic first
        ("code", False, True, "code"),  # code is already on this computer
        ("code", True, False, "local"),  # code cannot read an image
        ("cloud", False, False, "cloud"),
        ("heavy", False, False, "heavy"),
        ("cloud", False, True, "local"),  # local_only degrades to local
        ("heavy", True, True, "local"),
    ],
)
def test_classify_floor(tier, has_images, local_only, floor):
    spec = TaskSpec.model_validate({"tier": tier, "ladder": [{"provider": "p", "model": "m"}]})
    assert classify(spec, has_images=has_images, local_only=local_only) == floor


def test_step_tier_is_derived_from_provider_kind_unless_set():
    cfg = config()
    steps = cfg.tasks["t"].ladder
    assert steps[0].tier_for(cfg.providers["local"]) == "local"
    assert steps[1].tier_for(cfg.providers["cloud"]) == "cloud"
    heavy = RoutingConfig.model_validate(
        {
            "providers": {"g": {"type": "gemini", "kind": "recurring_free"}},
            "tasks": {"t": {"ladder": [{"provider": "g", "model": "m", "tier": "heavy", "vision": True}]}},
        }
    )
    step = heavy.tasks["t"].ladder[0]
    assert step.tier_for(heavy.providers["g"]) == "heavy"


def test_shipped_routing_declares_tiers_and_ladders_never_go_down():
    cfg = load_routing(Path(__file__).resolve().parents[3] / "config" / "routing.yaml")
    assert cfg.tasks["tag_chunk"].tier == "code"
    rank = {"code": 0, "local": 1, "cloud": 2, "heavy": 3}
    for name, task in cfg.tasks.items():
        tiers = [rank[s.tier_for(cfg.providers[s.provider])] for s in task.ladder]
        assert tiers == sorted(tiers), f"{name} ladder tiers go down: {tiers}"
    assert cfg.tasks["transcribe_image"].ladder[-1].tier_for(cfg.providers["omniroute"]) == "heavy"


def test_owner_local_setup_keeps_the_task_tier():
    base = load_routing(Path(__file__).resolve().parents[3] / "config" / "routing.yaml")
    setup = LocalSetupOut(
        revision="r",
        endpoint="http://127.0.0.1:11434/v1",
        model="llama3.2:3b",
        study_enabled=True,
        saved=True,
        manual_local_active=False,
    )
    assert effective_routing(base, setup).tasks["tag_chunk"].tier == "code"


# --- the floor in LLMClient --------------------------------------------------


def test_cloud_floor_skips_the_local_step(conn):
    local, cloud = Fake("local", ["local"], kind="local"), Fake("cloud", ["cloud"])
    r = LLMClient(conn, config("cloud"), {"local": local, "cloud": cloud}).complete("t", msgs())
    assert r.provider == "cloud" and local.calls == []


def test_local_only_degrades_a_cloud_floor_to_local(conn):
    local, cloud = Fake("local", ["local"], kind="local"), Fake("cloud", ["cloud"])
    r = LLMClient(conn, config("cloud"), {"local": local, "cloud": cloud}).complete(
        "t", msgs(), local_only=True
    )
    assert r.provider == "local" and cloud.calls == []


def test_code_first_answers_without_calling_a_provider(conn):
    local = Fake("local", ["local"], kind="local")
    r = LLMClient(conn, config("code"), {"local": local}).complete(
        "t", msgs(), json_schema=SCHEMA, code_first=lambda: '{"answer": 7}'
    )
    assert (r.provider, r.data, r.cache_hit) == ("code", {"answer": 7}, False)
    assert local.calls == []
    rows = [dict(row) for row in conn.execute("select provider, status from llm_usage")]
    assert rows == [{"provider": "code", "status": "ok"}]
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0


def test_code_first_escalates_when_it_cannot_answer(conn):
    local = Fake("local", ['{"answer": 1}'], kind="local")
    r = LLMClient(conn, config("code"), {"local": local}).complete(
        "t", msgs(), json_schema=SCHEMA, code_first=lambda: None
    )
    assert r.provider == "local" and local.calls == ["small"]


def test_code_first_output_must_match_the_schema_or_escalate(conn):
    local = Fake("local", ['{"answer": 2}'], kind="local")
    r = LLMClient(conn, config("code"), {"local": local}).complete(
        "t", msgs(), json_schema=SCHEMA, code_first=lambda: '{"answer": "seven"}'
    )
    assert r.provider == "local" and r.data == {"answer": 2}


def test_code_first_never_runs_above_the_code_floor(conn):
    local = Fake("local", ["local"], kind="local")
    ran = []
    r = LLMClient(conn, config("local"), {"local": local}).complete(
        "t", msgs(), code_first=lambda: ran.append(1) or "from code"
    )
    assert r.provider == "local" and ran == []


def test_code_tier_needs_no_ai_consent(conn):
    class Off:
        def blocked(self):
            return "off"

    local = Fake("local", ["local"], kind="local")
    r = LLMClient(conn, config("code"), {"local": local}, policy=Off()).complete(
        "t", msgs(), code_first=lambda: "deterministic"
    )
    assert r.provider == "code" and local.calls == []


# --- tagging is keyword-first ------------------------------------------------


def tagging_client(conn, script):
    local = Fake("local", script, kind="local")
    cfg = config("code", task="tag_chunk")
    return LLMClient(conn, cfg, {"local": local}), local


@pytest.fixture
def syllabus(conn):
    conn.executemany(
        "insert into syllabus_node(id,title,kind) values (?,?,'microtheme')",
        [
            ("gs2.rights", "Fundamental rights and duties"),
            ("gs1.monsoon", "Monsoon rainfall patterns"),
            ("gs3.banking", "Banking regulation and supervision"),
        ],
    )
    return conn


def test_tagging_keyword_first_skips_the_model(syllabus):
    llm, local = tagging_client(syllabus, [json.dumps({"node_ids": ["gs1.monsoon"]})])
    ids, source = tag_passage_detailed(
        llm, syllabus, "Fundamental rights protect citizens; duties balance those rights."
    )
    assert (ids, source) == (["gs2.rights"], "keyword")
    assert local.calls == []


def test_tagging_unclear_passage_still_uses_the_local_model(syllabus):
    llm, local = tagging_client(syllabus, [json.dumps({"node_ids": ["gs3.banking"]})])
    ids, source = tag_passage_detailed(llm, syllabus, "Rights were discussed in the chapter.")
    assert (ids, source) == (["gs3.banking"], "llm")
    assert local.calls == ["small"]


def test_tagging_keyword_fallback_survives_a_model_failure(syllabus):
    llm, _local = tagging_client(syllabus, [ProviderError("unavailable", "down")])
    ids, source = tag_passage_detailed(llm, syllabus, "Rights were discussed in the chapter.")
    assert (ids, source) == (["gs2.rights"], "keyword")


def test_code_first_failure_escalates_instead_of_breaking_the_feature(conn):
    local = Fake("local", ["local"], kind="local")

    def boom():
        raise RuntimeError("keyword index broke")

    r = LLMClient(conn, config("code"), {"local": local}).complete("t", msgs(), code_first=boom)
    assert r.provider == "local"
    rows = [dict(row) for row in conn.execute("select provider, status from llm_usage order by id")]
    assert rows[0] == {"provider": "code", "status": "failed"}


def test_explicit_model_request_does_not_stop_at_confident_keyword(syllabus):
    llm, local = tagging_client(syllabus, [json.dumps({"node_ids": ["gs1.monsoon"]})])
    ids, source = tag_passage_detailed(
        llm, syllabus, "Fundamental rights protect citizens; duties balance those rights.",
        prefer_model=True,
    )
    assert (ids, source) == (["gs1.monsoon"], "llm")
    assert local.calls == ["small"]
