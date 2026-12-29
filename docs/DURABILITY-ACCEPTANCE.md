# Synthetic durability acceptance and cold-sidecar observations

## Run the checks

From the sidecar directory using the normal locked project environment:

```sh
uv run --locked pytest -q tests/test_durability.py
uv run --locked pytest -q -s tests/acceptance_year_durability.py
```

The first command runs ordinary regression tests, including a seven-day,
three-book version of the history workflow. The second is an explicit heavier
year target (365 days, 50 PDFs) using the same fixture and invariants. It is
intentionally named outside default pytest discovery so it does not add a
multi-minute workload to the existing Windows CI gate. No existing regression
tests or assertions have been removed.

Every PDF, timestamp, response and backup in this harness is generated or
scripted. The study clock advances by the fixture instead of modifying database
timestamps. PDF ingest, sessions, recall construction/answer/finish, FSRS
answer/rate and focus samples go through authenticated local sidecar interfaces.
A controlled fake local provider prevents network/model calls. The fixture
uses the stored question key as its synthetic correctness oracle; its 365
reviews are not evidence of a student's actual learning.

## Observed full run (cloud Linux)

The 365-day/50-book run passed before the mechanically shared short/long
fixture extraction. The parameterized short run also passed after extraction.
Full scenario assertions are retained in the explicit target.

| Measured fixture item | Result |
|---|---:|
| Distinct synthetic study dates / completed sessions / gate results | 365 each |
| Saved recall answers | 3650 |
| FSRS cards / explicitly rated reviews | 365 each |
| PDF documents copied and individually hash-verified in the restored folder | 50 |
| Intentionally scrubbed device focus events | 365 |
| Files left out | 0 |
| Full run wall time (fixture / pytest) | 287.07 s / 290.67 s |

All audited study-session, gate-result, question, attempt, card, review-log
and objective-review evidence rows matched the source after restoring into a
new directory. Source rows remained unchanged. Restored PDF paths were
different from the source and resolved inside the new folder, with matching
recorded SHA-256 bytes. SQLite integrity and foreign-key checks passed. The
existing backup format intentionally excludes device focus samples; this is
not a claim that every table, file or local credential is retained.

Three process-cold launches on the populated restored profile measured fresh
Python interpreter start, import, actual sidecar app creation, an authenticated
in-process health request, and process exit. Each verified the expected
session count. Observations: **6804.1, 12012.1, 14929.6 ms** (median 12012.1
ms). Environment: shared cloud Linux x86_64, Python 3.12.16, nine reported
logical CPUs, concurrent engineering workload; OS cache not flushed. These
are descriptive sidecar fixture observations, not a quiet-machine benchmark,
Electron/Windows app startup time, installed-product SLA or performance target.

The ordinary seven-day/three-book extraction exercised 70 attempts, seven
gates and seven explicit ratings, all three PDF copies, and seven intentional
focus-event exclusions. The observed fixture duration was 10.63 s under
concurrent load. Small synthetic PDFs are not representative of real-world
book size, OCR or model workload.

## Database fault regression and boundaries

Four primary-error paths were reproduced RED and fixed by keeping COMMIT
inside the shared transaction rollback boundary and refusing to reuse a
connection when rollback cannot be completed:

- Deferred SQLite foreign-key failure during COMMIT must leave no pending
  transaction or partial row; the next valid transaction succeeds.
- SQLite `ON CONFLICT ROLLBACK` can have already ended the transaction;
  the original integrity error must not be masked by a second rollback.
- A real SQLite authorizer rejects ROLLBACK in a disposable connection:
  preserve the original exception object, close the unsafe connection, and
  prove the replacement connection has no partial row and accepts a write.
- A connection already closed on error must not mask the original exception
  merely by inspecting transaction state.

If even closing fails, the original error carries a diagnostic note to
discard the connection and reopen. That exceptional double-failure requires
operator recovery; no automatic retry or durability guarantee is implied.

Additional tests exercise one committed and one uncommitted write in a
dedicated test child before stopping that child, then reopen and check the
committed row only. An ENOSPC fault is injected after deliberately writing a
partial ZIP member; no actual disk is filled. The staged ZIP is not published,
the source stays usable, and retry+restore succeeds. A real older version-8
fixture is upgraded through the current migrations with retained document/
chunk records, an unchanged pre-migration copy on repeated open, and passing
integrity checks.

These fixtures do not simulate power loss, OS/storage hardware failures,
all interruption windows, actual user data, real paid/local models, or
Windows installer and second-instance behavior. They deliberately stop only
a child created by this test, never a running application or an owner's PC.
