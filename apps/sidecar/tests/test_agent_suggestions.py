"""WU-P01-820 to 822: suggestions that arrive, are not too many, and speak Hinglish."""

import string
from datetime import timedelta

import pytest

from jarvis.brain.agent import say, service, store
from jarvis.brain.agent.registry import UiState, build_registry
from tests.test_agent_control import App, Script, at, tick


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "_now", lambda: at("10:00"))
    made = App(tmp_path, Script())
    made.prefer(proactive=True)
    return made


def over(ended="10:00"):
    return {"timer": "expired", "timer_kind": "focus", "timer_ended_at": at(ended).isoformat()}


def is_break(wake):
    return wake is not None and wake["reason"].startswith("break:")


def answer(app, reason, used=False, status=200):
    return app.call("POST", "/agent/wake/answer", {"reason": reason, "used": used}, status)


# --- The break suggestion is not lost ---------------------------------------------------------


def test_a_break_arrives_while_the_agent_is_busy(app):
    agent = service.AgentService(app.state, build_registry())
    with agent._turn():  # the owner's own request is still running
        wake = agent.tick("focus_finished", UiState(**over()))
    assert wake.reason.startswith("break:") and wake.suggestions[0].action == "timer.control"


def test_act_for_me_only_offers_while_the_agent_is_busy(app):
    app.prefer(autonomy="act")
    agent = service.AgentService(app.state, build_registry())
    with agent._turn():
        wake = agent.tick("schedule", UiState())
    assert wake.reason == "plan" and wake.steps == []
    assert [s.action for s in wake.suggestions] == ["plan.commit_today", "app.navigate"]


def test_a_missed_break_arrives_at_the_next_minute_check(app):
    assert is_break(tick(app, "schedule", **over()))
    assert not is_break(tick(app, "schedule", **over()))
    assert not is_break(tick(app, "focus_finished", **over()))


def test_each_focus_block_gets_its_own_break(app):
    assert is_break(tick(app, "focus_finished", **over("09:50")))
    assert is_break(tick(app, "focus_finished", **over("10:00")))


@pytest.mark.parametrize(
    "ui",
    [
        over("09:40"),  # ended 20 minutes ago
        over("11:00"),  # a wrong clock
        {**over(), "timer_kind": "break"},
        {**over(), "timer": "idle"},
    ],
)
def test_no_break_for_an_old_or_other_block(app, ui):
    assert not is_break(tick(app, "schedule", **ui))


def test_breaks_do_not_use_up_the_daily_number(app):
    app.prefer(daily_wakes=1)
    for ended in ("09:46", "09:52", "09:58"):
        assert is_break(tick(app, "focus_finished", **over(ended)))
    assert tick(app)["reason"] == "plan"
    assert is_break(tick(app, "focus_finished", **over("10:00")))


# --- No waiting for a silent AI ----------------------------------------------------------------


def test_a_suggestion_never_waits_for_the_tip(app, monkeypatch):
    asked = []
    monkeypatch.setattr(service.engine, "daily_brief", lambda *_a, **_k: asked.append(1) or "A tip")
    wake = tick(app)
    assert wake["reason"] == "plan" and wake["ai_text"] is None and asked == []
    path = "/agent/wake/tip?reason=plan"
    assert app.call("POST", "/agent/wake/tip?reason=review")["text"] is None and asked == []
    assert app.call("POST", path)["text"] == "A tip"
    assert app.call("POST", path)["text"] is None and asked == [1]


def test_a_late_tip_is_dropped_when_the_work_is_done(app, monkeypatch):
    def slow(*_args, **_kwargs):
        app.chat("plan 3 hours")
        return "Late"

    monkeypatch.setattr(service.engine, "daily_brief", slow)
    assert tick(app)["reason"] == "plan"
    assert app.call("POST", "/agent/wake/tip?reason=plan")["text"] is None


# --- How many, and which -----------------------------------------------------------------------


def test_three_a_day_unless_the_owner_chooses(app):
    assert app.view()["preferences"]["daily_wakes"] == 3
    app.prefer(422, daily_wakes=0)
    app.prefer(422, daily_wakes=11)
    app.prefer(daily_wakes=2)
    conn, now = app.state.conn, at("10:00")
    assert [store.claim_wake(conn, now, r, 2) for r in ("gate", "break:1", "review", "evening")] == [
        True,
        True,
        True,
        False,
    ]
    assert tick(app) is None


def test_three_dismissals_in_a_row_silence_that_kind_for_14_days(app, monkeypatch):
    for _ in range(2):
        answer(app, "plan")
    answer(app, "plan", used=True)
    for _ in range(2):
        answer(app, "plan")
    assert app.view()["silenced"] == []
    state = answer(app, "plan")
    assert [s["kind"] for s in state["silenced"]] == ["plan"]
    assert tick(app) is None
    later = at("10:00") + timedelta(days=14, minutes=1)
    monkeypatch.setattr(service, "_now", lambda: later)
    assert tick(app)["reason"] == "plan"


def test_every_break_counts_as_one_kind_and_can_be_brought_back(app):
    for block in ("break:1", "break:2", "break:3"):
        state = answer(app, block)
    assert [s["kind"] for s in state["silenced"]] == ["break"]
    assert not is_break(tick(app, "focus_finished", **over()))
    assert app.call("POST", "/agent/wake/bring-back", {"kind": "break"})["silenced"] == []
    assert is_break(tick(app, "focus_finished", **over()))


def test_only_known_kinds_are_remembered(app):
    answer(app, "something private")
    assert app.setting(store.QUIET_KEY) is None


def test_damaged_dismissals_silence_nothing(app):
    store._put(app.state.conn, store.QUIET_KEY, '{"plan": 5}')
    assert tick(app)["reason"] == "plan"


def test_dismissals_never_travel_in_a_backup():
    from jarvis.study_backup import LOCAL_PATH_KEYS

    assert store.QUIET_KEY in LOCAL_PATH_KEYS


# --- Language ----------------------------------------------------------------------------------


def test_suggestions_are_in_hinglish_or_english(app):
    wake = tick(app, "focus_finished", **over())
    assert wake["text"] == "Focus block poora hua. Agle block se pehle chhota break le lijiye."
    assert wake["suggestions"][0]["label"] == "Break shuru karein"
    assert wake["why"] and wake["close"] == "Abhi nahi"
    app.prefer(language="en")
    wake = tick(app)
    assert wake["text"] == "Today has no plan yet. I can make one for 4 hours."
    assert wake["close"] == "Not now"


def test_every_message_exists_in_both_languages_with_the_same_numbers():
    def fields(text):
        return {name for _, name, _, _ in string.Formatter().parse(text) if name}

    for key, texts in say.TEXTS.items():
        assert set(texts) == {"hinglish", "en"}, key
        assert fields(texts["hinglish"]) == fields(texts["en"]), key
        for text in texts.values():
            assert text.isascii() and "  " not in text and len(text) <= 220, key
