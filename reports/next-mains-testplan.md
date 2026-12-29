# Mains coach test plan — M7.13 / M7.15 / M7.16 (branch spark/next-mains-coach)

Verified first, not rebuilt: diagram templates + timed sketch (M7.13/M7.18 trainer),
essay brainstorm map/outline/evaluator (M7.15), ethics worksheet stakeholders→decision (M7.16).
Remainders built: diagram template suggestion, essay brainstorm→outline→draft→check→rewrite
flow join, ethics practice decision rubric (range, not a point score; not official).

## Persistence decision (owner decision pending)
Transient-by-default, explicit-save-only: diagram labels/suggestion and essay draft/rewrite
are never auto-saved; timed sketches are never saved. Ethics case saves only via the existing
explicit consent flow. Flagged in PR for owner confirmation.

## Dependency note
M7.18 Excalidraw editor interface is absent (no excalidraw dependency); suggestion + timed
practice run on the existing SVG diagram-trainer interface.

## Coverage
- Restart: ethics case saved, app recreated on same data dir, case + rubric still work
  (`test_ethics_case_survives_restart_and_rubric_is_ai_off`).
- Long: draft >16,000 chars rejected, not truncated (`test_coach_wrong_and_long_inputs_rejected`).
- Wrong: wrong types, extra fields (incl. injected `score`), unconfirmed, unauthenticated → 4xx.
- AI-off: all new endpoints deterministic; tests run with no provider configured.
- N4 guard: malformed model shapes in `checked_remarks` drop+count, never raise/500
  (`test_checked_remarks_malformed_model_shape_never_raises`).
- N10 guard: CRLF essay drafts count paragraphs/changes identically to LF
  (`test_essay_flow_crlf_counts_same_as_lf`).
- Frontend: diagram suggestion applies transiently; existing essay-studio and
  ethics-case-panel suites still pass.

## Commands
- `cd apps/sidecar && uv run pytest tests/test_mains_coach.py tests/test_mains_ethics_case.py tests/test_essay_studio.py -q`
- `cd apps/desktop && vitest run src/renderer/src/mains/{diagram-trainer,essay-studio,ethics-case-panel}.test.tsx --testTimeout=60000`
  (raised timeout: shared-CPU environment, not test logic)
