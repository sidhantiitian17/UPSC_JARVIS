# Review-only fixed-target historical comparison

This independent prototype wraps the existing forecast backtest and fixes
target years/cutoffs, taxonomy and its asserted availability date, roster,
k, history/calibration settings, code and policy pins, and method set
under a canonical protocol digest. The digest is not proof of chronology
or a trusted signature. An external reviewer must independently establish
availability, exact source/algorithm/taxonomy pins and blind precommitment.

The analytic uniform no-signal comparison is expected precision on the
same frozen roster and target, not a random model execution. Unavailable,
incomplete, missing, cutoff-disagreeing or otherwise skipped target years
remain visible and suppress *all* aggregate paired contrasts; no changing
the evaluation denominator. Training manifests and point-in-time
availability are rechecked against the underlying backtest output.
No probability, significance, or prospective prediction claim is made.

Synthetic fixtures only. This is not an app route or historical authority
resolver. Do not present it as a validated forecast. Test with the exact
forecast implementation (PYTHONPATH to its sidecar src) and run
python -B -m unittest from this directory.
