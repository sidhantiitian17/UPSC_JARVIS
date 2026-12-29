"""M1.1: the Brain Context Pack must actually reach the model from production callers.

Ask, the Mains question generator and the application-question writer send it;
the blind application checker stays profile-free (it judges the text only).
Mains evaluation and current-affairs callers stay profile-free too; their own
suites assert that (test_mains_evaluation, test_ca_daily_digest).
"""

import json
import re

from jarvis.ask import service as ask_service
from jarvis.gate import application
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult
from jarvis.mains import question_generator
from jarvis.state import AppState

PASSAGE = "The Speaker certifies whether a bill is a money bill before it moves ahead."
RULE = "A money bill is introduced only in the Lok Sabha and the Speaker certifies it."


class Model:
    """One scripted provider for every task; records exactly what was sent."""

    name, kind = "gemini", "free_cloud"

    def __init__(self):
        self.calls = []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        system, user = messages[0].content, messages[-1].content
        if system.startswith("You check"):
            answers = [
                {"number": int(n), "answer_index": int(i)}
                for n, i in re.findall(r"Question (\d+)\n.*?\n(\d): follows from the rule", user, re.S)
            ]
            data = {"answers": answers}
        elif system.startswith("You write multiple-choice"):
            data = {
                "questions": [
                    {
                        "stem": "A district officer meets a new money bill case. What follows?",
                        "options": ["follows from the rule", "claim A", "claim B", "claim C"],
                        "answer_index": 0,
                        "source_quote": RULE,
                        "explanation": "The quoted rule settles it.",
                    }
                ]
            }
        elif system.startswith("You write one practice question"):
            data = {"question": "Discuss how fictional ward councils may use a budget well."}
        else:  # Ask-Jarvis wording
            data = {
                "status": "answered",
                "sentences": [
                    {
                        "text": "The Speaker certifies whether a bill is a money bill.",
                        "source": "S1",
                        "quote": "The Speaker certifies whether a bill is a money bill",
                    }
                ],
            }
        return ProviderResult(json.dumps(data), 1, 1, model)


def sent_with_profile(call) -> bool:
    return any("Student profile" in m.content and "STUDENT:" in m.content for m in call)


def test_production_callers_send_the_context_pack(tmp_path):
    model = Model()

    def build(routing, secrets):
        return {
            name: model
            for name, spec in routing.providers.items()
            if spec.is_enabled and (not spec.api_key_secret or secrets.has(spec.api_key_secret))
        }

    state = AppState.create(tmp_path, provider_builder=build)
    try:
        state.secrets.set("gemini_key", "value-of-gemini_key")
        state.rebuild_llm()
        policy.save(
            state.conn,
            policy.PolicyData(mode="online", consent=state.ai_policy.consent_digest()),
        )

        # Ask-Jarvis wording.
        result = {"status": "passages", "sentences": [], "dropped": 0, "notice": None, "model": None}
        ask_service._word_answer(state, "Who certifies a money bill?", [], [PASSAGE], result)
        assert result["status"] == "answered", result
        ask_call = model.calls[-1]
        assert sent_with_profile(ask_call), "ask caller did not send the context pack"

        # Mains question generator (needs one studied topic).
        conn = state.conn
        conn.executescript("delete from link; delete from syllabus_node;")
        conn.executemany(
            "insert into syllabus_node(id,parent_id,title,kind) values (?,?,?,'topic')",
            [("made", None, "Made-up governance"), ("made.councils", "made", "Fictional ward councils")],
        )
        conn.execute(
            "insert into document(id,sha256,path,title,added_at) values (1,'x','x','Reader','2026-01-01')"
        )
        sid = conn.execute(
            "insert into study_session(document_id,started_at,ended_at,status) "
            "values (1,'2026-01-01T08:00:00+00:00','2026-01-01T09:00:00+00:00','done')"
        ).lastrowid
        conn.execute("insert into link values ('session',?,'node','made.councils','tag',1)", (str(sid),))
        draft = question_generator.draft(
            state,
            question_generator.DraftIn(node_id="made.councils", directive="Discuss", marks=10),
        )
        assert draft.method == "ai", draft
        mains_call = model.calls[-1]
        assert sent_with_profile(mains_call), "mains-question caller did not send the context pack"

        # Application-question writer sends it; the blind checker must not.
        chunks = [{"id": 1, "text": RULE + " " + PASSAGE}]
        written = application.write_questions(state, chunks, want=1, seed=1)
        assert len(written) == 1, written
        write_call, check_call = model.calls[-2], model.calls[-1]
        assert write_call[0].content.startswith("You write multiple-choice")
        assert sent_with_profile(write_call), "application-write caller did not send the context pack"
        assert check_call[0].content.startswith("You check")
        assert not sent_with_profile(check_call), "blind checker must stay profile-free"
    finally:
        state.conn.close()
