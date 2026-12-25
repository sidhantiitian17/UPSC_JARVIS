"""Read local usage metadata and keep reported study material out of practice."""

import json
import os
import re
from pathlib import Path
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from jarvis.db.migrate import transaction
from jarvis.llm import policy
from jarvis.pyq import sectional
from jarvis.state import AppState


class WrongItem(BaseModel):
    kind: Literal["pyq", "card", "digest", "answer"]
    target: str = Field(min_length=1, max_length=8192)


class PendingReport(WrongItem):
    id: int


class UsageRow(BaseModel):
    day: str
    provider: str
    task: str
    calls: int
    hits: int
    tokens: int


class PlatformStatus(BaseModel):
    usage: list[UsageRow]
    limits: dict[str, int]
    today: dict[str, int]
    reports: list[PendingReport]
    versions: dict[str, str]


def _openpets() -> str | None:
    if os.name != "nt":
        return None
    import winreg

    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, r"Software\Microsoft\Windows\CurrentVersion\Uninstall") as apps:
                for i in range(winreg.QueryInfoKey(apps)[0]):
                    try:
                        with winreg.OpenKey(apps, winreg.EnumKey(apps, i)) as app:
                            name = str(winreg.QueryValueEx(app, "DisplayName")[0])
                            if name.lower().split(" ")[0] == "openpets":
                                return str(winreg.QueryValueEx(app, "DisplayVersion")[0])
                    except OSError:
                        continue
        except OSError:
            continue
    return None


def _versions() -> dict[str, str]:
    found = {"OpenPets": _openpets()}
    if root := os.getenv("APPDATA"):
        manifest = Path(root) / "npm/node_modules/omniroute/package.json"
        try:
            found["OmniRoute"] = json.loads(manifest.read_text(encoding="utf-8"))["version"]
        except (OSError, ValueError, TypeError, KeyError):
            pass
    try:
        response = httpx.get("http://127.0.0.1:11434/api/version", timeout=0.6, trust_env=False)
        found["Ollama"] = response.raise_for_status().json()["version"]
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        pass
    return {k: v for k, v in found.items() if isinstance(v, str) and re.fullmatch(r"[\w.+-]{1,64}", v)}


_LOOKUP = {
    "answer": "select 1 from ask_turn where id=? and json_extract(result_json,'$.status')='answered'",
    "card": "select 1 from card where id=?",
    "digest": "select 1 from current_affairs_entry where url=?",
    "pyq": "select 1 from pyq where id=?",
}


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/platform")
    conn = state.conn

    @router.get("")
    def platform_status() -> PlatformStatus:
        versions = _versions()
        with state.lock:
            usage = conn.execute(
                "select date(ts,'localtime') day,provider,task,sum(1-cache_hit) calls,sum(cache_hit) hits,"
                "sum((1-cache_hit)*(coalesce(tokens_in,0)+coalesce(tokens_out,0))) tokens "
                "from llm_usage where date(ts,'localtime') is not null group by day,provider,task "
                "order by day desc,provider,task"
            )
            return PlatformStatus(
                usage=[UsageRow(**row) for row in usage],
                limits=policy.load(conn).daily_limits,
                today=policy.calls_today(conn),
                reports=[
                    PendingReport(**r) for r in conn.execute("select * from platform_report order by id")
                ],
                versions=versions,
            )

    @router.post("/reports")
    def report_wrong(item: WrongItem) -> PendingReport:
        with state.lock, transaction(conn):
            if item.kind in ("answer", "card") and not re.fullmatch("[1-9][0-9]*", item.target):
                raise HTTPException(422, "Invalid ID")
            if not conn.execute(_LOOKUP[item.kind], (item.target,)).fetchone():
                raise HTTPException(404, "Study item not found")
            args = (item.kind, item.target)
            conn.execute("insert or ignore into platform_report(kind,target) values (?,?)", args)
            if item.kind == "pyq":
                sectional.invalidate_reported(conn, item.target)
            row = conn.execute("select * from platform_report where kind=? and target=?", args).fetchone()
            return PendingReport(**row)

    @router.post("/reports/{report_id}/fixed")
    def mark_fixed(report_id: int) -> bool:
        with state.lock, transaction(conn):
            if not conn.execute("delete from platform_report where id=?", (report_id,)).rowcount:
                raise HTTPException(404, "Report not found")
            return True

    return router
