# Bulk pilot plan, not a job runner

Supply a bounded roster with one explicitly designated representative per
format family. Family members share exact format, runner and model receipt
pins; individual source and manifest pins remain separate. Preflight
source/format readiness and the independent journal state/hash projection
are caller-verified assertions. Recompute actual receipt hashes and replay
the private per-paper journal before building a plan. No untrusted
projection is authoritative just because it contains a digest.

A failed representative holds its family, not other families. A failed
individual paper holds that paper after the family gate. Missing preflight,
corrupt checkpoint or an unfinished attempt holds the relevant scope.
A representative pass merely permits separate paper-specific pilots.
Even a passing individual pilot enters operator review; no remainder or
import is authorized by this plan.

With measured available memory, peak and reserve per distinct device,
the default emits at most one pilot recommendation; explicit parallel
permission can emit at most two, one per qualifying device. If another
job is running or exclusivity is unknown, emit none. The caller must
establish live exclusivity and memory again immediately before use.
This planner does not start processes or acquire a GPU lock.

The snapshot hash is deterministic for identical validated projections
and supports resumable comparison. Persist the plan and actual per-paper
journal independently; replan from verified current inputs after each
completed or failed attempt. Do not resume by replaying an old dispatch.
All tests use fictional scopes and no GPU, document or real labels.
