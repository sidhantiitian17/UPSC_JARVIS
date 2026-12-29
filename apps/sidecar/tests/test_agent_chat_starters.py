"""The questions that a new chat offers must work without AI (specs/agent-chat-look.feature)."""

import re
from pathlib import Path

from jarvis.brain.agent.intents import parse

WORDS = Path(__file__).parents[2] / "desktop/src/renderer/src/i18n/screens/agent-chat.ts"


def test_every_starter_is_a_question_the_fixed_rules_answer():
    text = WORDS.read_text(encoding="utf-8")
    english = text.split("hi: {")[0]
    found = {
        key: [name for name, _ in parse(re.search(rf"  {key}: '([^']+)'", english)[1])]
        for key in re.findall(r"message: en\.(\w+)", text)
    }
    assert found == {
        "startPlan": ["plan.commit_today"],
        "startCards": ["review.list"],
        "startWeak": ["plan.weak_subjects"],
        "startStatus": ["app.status"],
        "startTimer": ["timer.control"],
    }
