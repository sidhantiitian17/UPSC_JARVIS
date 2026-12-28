# Read-only forecast integration checkpoint

Status: draft source-only; review required. Do not describe as a deployed feature.

- Isolated main-based integration of trend, paper, generated-practice, evidence adapter and preview lanes.
- New `GET /forecast/preview` extension uses the existing per-launch bearer and server profile lock. Client can choose only an explicit paper ID and target year. Missing subject/language selection abstains; no write path is provided.
- No authenticated historical archive resolver exists. Consequently production-shaped route returns unknown coverage, abstention, and available structural Prelims template only. Synthetic test snapshots exercise the projection, not real forecasts. No model, source transfer, score, or data mutation.
- Exact paper render metadata, source trust and explicit choice counts are wired through the new `ForecastPreviewWorkspace` authenticated bridge. The merge owner must mount it in the intended screen and regenerate app OpenAPI/shared API declarations. No shared screens or routes modified except the additive backend extension discovery shim.
- Focused HTTP integration uses actual token dependency in an isolated FastAPI harness; app startup, React runtime, native renderer/Windows, archive trust gateway and live-source forecast validation are not established.

## Privacy and local screen contract checkpoint

- Active profile changes follow the existing study-switch process relaunch (new renderer and per-launch bearer). No forecast data is persisted. The GateProvider's privacy pending, uncertainty, revision and annotation lock close/remount the preview, including requests for the same scope/year. Scope/year changes also remount the response holder; an in-flight completion cannot populate a replacement component.
- The closed-response adapter rejects wrong paper/year, future cutoff, incompatible selection or scoring flags, and source-unavailable responses that claim processed coverage or practice items.
- Added lazy `pyq.bottom.95.forecast-preview.tsx` slot with explicit open/close, all 11 paper scopes and next exam-year label. No shared route, screen, profile, or registry changed. Native runtime remains unverified.
- Exact full-app schema export attempted but failed on missing `sqlite_vec`; existing `vitest` unavailable (locked frontend dependencies not installed). Do not claim generated API parity or passing renderer tests. Merge owner must run the existing `gen:api` and native tests after locked dependencies are available. Isolated route OpenAPI contract and dependency-free transport boundary tests are checked separately.
- Current default inspected read-only at `9a14add94ee0ff4b8602d7c5292bbd18eaebafeb`: new slot path absent, route glob still discovers slots, gate privacy fields retained. This is a conflict check, not a successful rebase or full-app test.

### Review bridge coverage preservation (ready for review)
Source-bound, review-only question status is retained independently of the
candidate edges and preview manifest. Counts distinguish searched hits,
searched no-native-hit, and query-unprocessed slots. No forecast or negative
labels are produced. Real historical evaluation remains withheld pending
independently reviewed labels and dated archives.

### WU-P04-227 · Integration checks on the cumulative review-status preview

Regenerated both API contracts with the Topper changes in place. All paths and
schemas from each parent are present unchanged. Local checks passed for the
163 forecast cases, 73 subtests and 10 renderer cases. The CI follow-up binds
the test callbacks to each revocation case, names the immutable empty ledger
and applies scoped Python lint corrections. This remains a read-only preview.
The route has no independently authenticated archive resolver, real backtest or
reviewed labels and must abstain. No private indexes or answer data are included.
