# Read-only forecast integration checkpoint

Status: draft source-only; review required. Do not describe as a deployed feature.

- Isolated main-based integration of trend, paper, generated-practice, evidence adapter and preview lanes.
- New `GET /forecast/preview` extension uses the existing per-launch bearer and server profile lock. Client can choose only an explicit paper ID and target year. Missing subject/language selection abstains; no write path is provided.
- No authenticated historical archive resolver exists. Consequently production-shaped route returns unknown coverage, abstention, and available structural Prelims template only. Synthetic test snapshots exercise the projection, not real forecasts. No model, source transfer, score, or data mutation.
- Exact paper render metadata, source trust and explicit choice counts are wired through the new `ForecastPreviewWorkspace` authenticated bridge. The merge owner must mount it in the intended screen and regenerate app OpenAPI/shared API declarations. No shared screens or routes modified except the additive backend extension discovery shim.
- Focused HTTP integration uses actual token dependency in an isolated FastAPI harness; app startup, React runtime, native renderer/Windows, archive trust gateway and live-source forecast validation are not established.
