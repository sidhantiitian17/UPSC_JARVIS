# Full FSRS review fit (experimental)

Recovery source checkpoint. This is bounded deterministic replay using the
installed py-fsrs scheduler; the optional official Optimizer imports Torch,
pandas and tqdm and is not installed. No optimizer parity or global optimum is
claimed. All 21 coordinates are considered, not necessarily changed.

Only intact prefixes starting with an unreviewed card state are eligible.
Prior recorded ratings drive state, not fabricated objective labels. Select
one delayed measured outcome per distinct card after four prior reviews.
Split earlier/later chronologically 70/30, timestamp ties stay together, and
deterministically bound the two cohorts to 700/300 cards. Require at least 30
of each outcome in both and diverse initial/subsequent ratings, short steps,
lapses and recoveries in training. Such support is necessary, not sufficient
to establish identifiability. Missing/inconsistent histories or little data
abstain.

A single train-only +/- sweep over all 21 coordinates uses package bounds,
small regularization toward defaults, max 43 train evaluations and at most 16
prior events per selected card. Time budget 20 seconds, checked per history
and replay; a slow or unavailable fit refuses. The held-out comparison is
never used to tune the candidate. Both held-out log loss and Brier score must
improve against both defaults and previous schedule by fixed margins.
Repeated retrospective fitting is not a prospective or sealed result.

Insights shows a separate preview panel, exact receipt and candidate scores.
Confirm is a separate owner action; no automatic fitting. The receipt binds
process nonce, AppState/connection identity, privacy revision, DB mutation
counters, exact selected histories, baseline and FSRS version. Any changed
receipt fails closed. No questions, notes, actual models or network are used.

Only the existing privacy-cleared personal schedule setting changes. Existing
card states and due dates are not rewritten. Future reviews use the validated
parameters. Rollback restores the previous eligible legacy decay setting or
defaults. The original Reset action explicitly clears all personal weights.
Retrospective replays from fresh histories are not a guarantee of immediate
prediction quality on cards whose state was previously created with another
scheduler. Real learner efficacy and native Windows acceptance remain unproven.
