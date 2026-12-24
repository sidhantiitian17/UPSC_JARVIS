from fastapi import APIRouter, HTTPException

from jarvis.db.migrate import transaction
from jarvis.planner import mock_calendar as calendar
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mock-calendar", tags=["mock-calendar"])

    def action(work, *, write: bool = False):
        with state.lock:
            try:
                if write:
                    with transaction(state.conn):
                        return work()
                return work()
            except calendar.Conflict as exc:
                raise HTTPException(409, str(exc)) from exc
            except calendar.Invalid as exc:
                raise HTTPException(422, str(exc)) from exc
            except KeyError as exc:
                raise HTTPException(404, "Event not found") from exc

    @router.get("", response_model=calendar.MockCalendarSnapshot)
    def read() -> calendar.MockCalendarSnapshot:
        return action(lambda: calendar.load(state.conn))

    @router.post("", response_model=calendar.MockCalendarSnapshot)
    def add(body: calendar.MockCalendarSave) -> calendar.MockCalendarSnapshot:
        return action(lambda: calendar.save(state.conn, body), write=True)

    @router.put("/{event_id}", response_model=calendar.MockCalendarSnapshot)
    def update(event_id: calendar.Revision, body: calendar.MockCalendarSave) -> calendar.MockCalendarSnapshot:
        return action(lambda: calendar.save(state.conn, body, event_id), write=True)

    @router.delete("/{event_id}", response_model=calendar.MockCalendarSnapshot)
    def delete(
        event_id: calendar.Revision, body: calendar.MockCalendarRemove
    ) -> calendar.MockCalendarSnapshot:
        return action(lambda: calendar.remove(state.conn, event_id, body), write=True)

    return router
