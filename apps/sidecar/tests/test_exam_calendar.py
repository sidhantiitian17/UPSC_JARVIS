"""WU-P01-830: exam dates are confirmed first, the form is not missed, and exam days are silent."""

from datetime import date, datetime

import pytest

from jarvis.brain.agent import moments, service, store
from jarvis.planner import exam_calendar
from jarvis.planner.last_sixty import IST
from tests.test_agent_control import App, Script, tick

DATES = {
    "year": 2027,
    "form_opens": "2027-01-13",
    "form_closes": "2027-02-02",
    "prelims": "2027-05-23",
    "mains": "2027-08-20",
}

OFFICIAL = exam_calendar.OFFICIAL  # conftest.py empties the list for every other test


@pytest.fixture(autouse=True)
def _season(monkeypatch, _no_exam_season):
    monkeypatch.setattr(exam_calendar, "OFFICIAL", OFFICIAL)


@pytest.fixture
def app(tmp_path, monkeypatch):
    made = App(tmp_path, Script())

    def on(day, clock="14:00"):  # awake in India and on a UTC machine
        now = datetime.fromisoformat(f"{day}T{clock}:00").replace(tzinfo=IST)
        monkeypatch.setattr(service, "_now", lambda: now)

    made.on = on
    on("2026-12-27")
    made.prefer(proactive=True, plan_time="00:00", evening_time="23:59", daily_wakes=10)
    return made


def confirm(app, status=200, **changes):
    body = {**DATES, "reminders": True, "confirmed": True, **changes}
    return app.call("PUT", "/exam-calendar", body, status)


def exam(app):
    """The exam suggestion of this moment, if any."""
    wake = tick(app)
    return wake if wake and wake["reason"].startswith("exam:") else None


def test_the_official_dates_are_a_suggestion_with_a_source(app):
    official = exam_calendar.official(date(2026, 12, 27))
    assert official.model_dump(mode="json", include=set(DATES)) == DATES
    assert official.source.startswith("https://upsc.gov.in/") and official.as_on == date(2026, 5, 20)
    assert exam_calendar.official(date(2027, 5, 24)) is None
    assert app.call("GET", "/exam-calendar")["saved"] is None


@pytest.mark.parametrize(
    "changes",
    [
        {"confirmed": False},
        {"form_closes": "2027-01-01"},
        {"mains": "2027-05-01"},
        {"year": 2028},
        {"prelims": "2027-02-30"},
    ],
)
def test_wrong_or_unconfirmed_dates_are_refused(app, changes):
    confirm(app, 422, **changes)
    assert app.call("GET", "/exam-calendar")["saved"] is None


def test_nothing_reminds_before_the_dates_are_confirmed(app):
    asked = []
    for day in ("2027-01-13", "2027-01-15", "2027-01-20", "2027-01-27", "2027-02-02"):
        app.on(day)
        if wake := exam(app):
            asked.append((day, wake["reason"]))
            assert wake["suggestions"][0]["action"] == "app.navigate"
    assert asked == [
        ("2027-01-13", "exam:confirm"),
        ("2027-01-20", "exam:confirm"),
        ("2027-01-27", "exam:confirm"),
    ]


def test_the_form_is_said_four_times_and_stops_when_filled(app):
    confirm(app)
    said = {}
    for day in (
        "2027-01-12",
        "2027-01-13",
        "2027-01-14",
        "2027-01-26",
        "2027-01-27",
        "2027-01-31",
        "2027-02-02",
    ):
        app.on(day)
        if wake := exam(app):
            said[day] = wake["reason"]
            assert "Aakhri din 2 February" in wake["text"] or day in ("2027-01-31", "2027-02-02")
    assert said == {
        "2027-01-13": "exam:opens",
        "2027-01-26": "exam:soon",
        "2027-01-31": "exam:near",
        "2027-02-02": "exam:last",
    }
    app.on("2027-02-02", "18:00")
    step = app.chat_run("exam.form_done")["steps"][0]
    assert app.call("GET", "/exam-calendar")["saved"]["form_done"] is True
    app.undo(step)
    assert app.call("GET", "/exam-calendar")["saved"]["form_done"] is False


def test_a_filled_form_is_not_mentioned(app):
    confirm(app)
    app.call("PUT", "/exam-calendar/form", {"done": True})
    for day in ("2027-01-13", "2027-01-30", "2027-02-02"):
        app.on(day)
        assert exam(app) is None


def test_act_for_me_never_marks_the_form_as_filled(app):
    confirm(app)
    app.prefer(autonomy="act")
    app.on("2027-01-13")
    wake = exam(app)
    assert wake["steps"] == [] and wake["suggestions"][0]["tap"] is True
    assert app.call("GET", "/exam-calendar")["saved"]["form_done"] is False


def test_exam_reminders_are_switched_off_in_settings_not_by_dismissing(app):
    confirm(app)
    for _ in range(4):
        app.call("POST", "/agent/wake/answer", {"reason": "exam:opens", "used": False})
    app.on("2027-01-13")
    assert exam(app) and app.view()["silenced"] == [] and "exam" not in moments.kinds()
    confirm(app, reminders=False)
    app.on("2027-02-02")
    assert exam(app) is None


def test_the_day_before_exam_day_and_after(app):
    confirm(app)
    app.on("2027-05-22")
    assert exam(app)["reason"] == "exam:eve"
    for day in ("2027-05-23", "2027-08-20", "2027-08-29"):
        app.on(day)
        ended = {"timer": "expired", "timer_kind": "focus", "timer_ended_at": f"{day}T14:00:00+05:30"}
        assert tick(app, "focus_finished", **ended) is None
    app.on("2027-05-24")
    wake = exam(app)
    assert wake["reason"] == "exam:after" and "88 din" in wake["text"]
    assert app.setting("exam_date") is None
    app.chat_run(wake["suggestions"][0]["action"], **wake["suggestions"][0]["args"])
    assert app.call("GET", "/exam-calendar")["exam_date"] == "2027-08-20"


def test_the_planner_date_changes_only_when_asked(app):
    assert confirm(app)["exam_date"] is None
    assert confirm(app, use_as_exam_date=True)["exam_date"] == "2027-05-23"


def test_new_dates_start_new_reminders_and_the_same_dates_do_not(app):
    confirm(app)
    app.on("2027-01-13")
    assert exam(app)
    confirm(app)
    app.on("2027-01-14")
    assert exam(app) is None
    confirm(app, form_closes="2027-02-05")
    app.on("2027-01-15")
    assert exam(app)["reason"] == "exam:opens"


def test_damaged_dates_are_no_dates(app):
    exam_calendar._put(app.state.conn, exam_calendar.KEY, {"year": 2027})
    assert app.call("GET", "/exam-calendar")["saved"] is None
    app.call("PUT", "/exam-calendar/form", {"done": True}, 409)


def test_forgetting_removes_the_dates(app):
    confirm(app)
    assert app.call("DELETE", "/exam-calendar")["saved"] is None
    assert app.setting(exam_calendar.KEY) is None


def test_the_agent_answers_from_confirmed_dates_only(app):
    assert app.chat_run("exam.dates")["steps"][0]["status"] == "failed"
    confirm(app)
    assert "Prelims: 2027-05-23" in app.chat_run("exam.dates")["steps"][0]["lines"]


def test_one_new_module_is_all_a_moment_needs():
    for module in moments.modules():
        assert module.KIND.isalpha() and isinstance(module.RANK, int) and callable(module.look)
        assert module.KIND not in service.KINDS
    assert store.kind_of("exam:last") == "exam"
