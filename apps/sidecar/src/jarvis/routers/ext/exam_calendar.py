"""The owner's exam cycle: UPSC's dates as a suggestion, and what the owner confirmed."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict

from jarvis.planner import exam_calendar
from jarvis.planner.last_sixty import ist_today
from jarvis.state import AppState


class FormIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    done: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/exam-calendar", tags=["exam-calendar"])

    def view() -> exam_calendar.ExamCalendarOut:
        return exam_calendar.snapshot(state.conn, ist_today())

    @router.get("", response_model=exam_calendar.ExamCalendarOut)
    def get_calendar() -> exam_calendar.ExamCalendarOut:
        with state.lock:
            return view()

    @router.put("", response_model=exam_calendar.ExamCalendarOut)
    def save_calendar(body: exam_calendar.SaveIn) -> exam_calendar.ExamCalendarOut:
        with state.lock:
            exam_calendar.save(state.conn, body, datetime.now(UTC))
            return view()

    @router.put("/form", response_model=exam_calendar.ExamCalendarOut)
    def form(body: FormIn) -> exam_calendar.ExamCalendarOut:
        with state.lock:
            try:
                exam_calendar.set_form_done(state.conn, body.done)
            except exam_calendar.Conflict as error:
                raise HTTPException(409, str(error)) from None
            return view()

    @router.delete("", response_model=exam_calendar.ExamCalendarOut)
    def forget() -> exam_calendar.ExamCalendarOut:
        with state.lock:
            exam_calendar.forget(state.conn)
            return view()

    return router
