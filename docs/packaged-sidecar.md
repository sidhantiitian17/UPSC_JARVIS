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
| Generic build hold | Pass | build:win and build:unpack refused with exit 1. The owner separately authorized one local unsigned build bound to the above revision, manifest and machine. |
| Per-user install | Pass | Silent NSIS 1.0.0 install exited 0. HKCU entry and shortcut appeared. All 210 files in the pinned inventory matched installed SHA-256 values. |
| Launch without Python/uv on PATH | Pass | Installed Electron reported isPackaged=true and sidecar ready with only Windows and System32 on PATH. Default profile also launched. |
| Backup | Pass | Both source Electron with frozen sidecar and installed Settings exported a ZIP with PK signature. Separate API inspection reported schema 30, 626688 database bytes. |
| Fresh profile restore | Pass | Both restored to a new external database from a second profile and refused repeat overwrite with identical file bytes. Separate API check returned HTTP 409 on repeat. |
| Relaunch | Pass | Installed desktop reported ready on the recovered profile. SQLite integrity_check returned ok and foreign_key_check returned no rows. |
| Upgrade | Not run | Only one version authorized. A same-version reinstall would not establish upgrade behavior. |
| Uninstall | Pass | Silent uninstall exited 0. Executable, shortcut and HKCU entry removed. Default and recovered database hashes unchanged. |

The tested commit was PR #7, including #3 and the default branch at 879cb78
(with #1 and #2 in its history). No other PR heads through #15 were included.
The unsigned installer SHA-256 was
18f51fd924b14a8df82770da6cd576f9d00c64ebadab19f2c8c7ae6312acdfaa.
The installed run adapted the Windows smoke script to the installed executable
and checked profile paths. Native file choosers and confirmation were simulated.
The installer, unpacked output, frozen stage and disposable profiles were deleted.
No exception was committed and no artifact was published.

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
signing and separate authorization for any further builds are still needed. Compare
installed resources to the reviewed manifest on a clean target. Verify offline
startup without development tools, real native dialogs, recovery with study
data and restart, in-place upgrade, then uninstall with study data preserved
and only the app-owned login entry removed. Owner approval remains required.
