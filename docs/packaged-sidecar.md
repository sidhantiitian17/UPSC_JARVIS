# Windows package rehearsal — not an installer

Use the [source app](../README.md). The Windows build refuses unverified
artifacts by design. Do not distribute the staging directory or treat its
own manifest digest as independent approval.

## Windows Server 2022 x64, 2026-12-25

Tested installer branch revision 0fc833cac1986fa737e8c34ad63ef270925d865a.
This was a build VM with Python and uv installed, not a clean Windows 10/11
owner device. The frozen executable was launched from a temporary directory
with only Windows and System32 on PATH, using absolute staged configuration
paths, disposable data directories and fresh runtime credentials.

| Check | Result | Observation |
| --- | --- | --- |
| Freeze and static inventory | Pass | Locked Python 3.12 stage produced jarvis.exe and windows-candidate.json (SHA-256 e69ae4bede92f31c3340df3da90a4cf072ef6194ef1dfad785d572433f3115f3). |
| Installer build | Blocked as designed | pnpm --filter desktop build:win exited 1; beforePack separately threw “UPSC JARVIS packaging is not verified.” |
| Per-user install | Not run | No NSIS executable was emitted. |
| Launch without Python/uv on PATH | Pass, sidecar only | Authenticated GET /health returned ok, version 0.1.0. Installed desktop untested. |
| Source Electron + frozen sidecar | Pass | Windows backup smoke reported private ZIP export, fresh profile restore and byte-for-byte overwrite refusal with simulated dialogs. Neither an unpacked nor installed desktop was launched. |
| Backup | Pass, sidecar API | POST /privacy/backup returned saved; inspection reported schema 30, 626688 database bytes. |
| Fresh profile restore | Pass, sidecar API | Second profile restored to a new external jarvis.db. Repeat returned HTTP 409 with identical file bytes. |
| Relaunch | Pass, sidecar only | Started with the recovered directory as profile; health ok, SQLite integrity_check ok, foreign_key_check empty. |
| Upgrade | Not run | No installed baseline or candidate installer. |
| Uninstall | Not run | No installation or uninstaller; preservation of user data not established. |

## Reproduction and remaining release checks

Follow the [Windows staging job](../.github/workflows/windows-stage.yml)
in a fresh checkout. It builds a source desktop against the frozen sidecar
and simulates file selection and confirmation, not an installed app.
For the API checks above, use separate original, fresh and recovered
directories. Export from original, inspect the ZIP from fresh, restore to
recovered using that preview, then start the executable with recovered as
JARVIS_DATA_DIR. Check the database after stopping the process.

Before any release, follow the [Phase 10 hold](../agents/roadmap/PHASE_10.md):
independent payload, source and manifest review, full redistribution notices,
signing and an authorized installer rehearsal path are still needed. Compare
installed resources to the reviewed manifest on a clean target. Verify offline
startup without development tools, real native dialogs, recovery with study
data and restart, in-place upgrade, then uninstall with study data preserved
and only the app-owned login entry removed. Owner approval remains required.
