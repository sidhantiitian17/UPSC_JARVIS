# Conservative English lexical review priority, version 2

This module wraps the original baseline without changing its code. It
requires exact case-preserving acronyms and whitespace-normalized,
punctuation-preserving quoted/name anchors. Observed term frequencies
weight anchor coverage; missing frequencies are neutral, not evidence of
rarity. Every substantive stem clause is evaluated separately against
local source units; matching one clause is not the same as covering all.
Numeric/roman answer-choice combinations are excluded from textual-option
overlap. Textual-option overlap is a local review feature, never an answer.

For lexically aligned clauses, conflicting dates, quantities, polarity and
directional words cause a conservative priority cap and conflict/abstain
status. No contradiction or entailment inference is guaranteed: lexical
signals can over-abstain or miss conflicts, lack semantic role reasoning,
and cannot establish association of a quantity to the correct entity.
Full-clause-review means lexical coverage only. Review every source and
keep owner verification separate.

This is a bounded English heuristic, not a trained or calibrated model.
Fixed coefficients are synthetic-only engineering defaults. No real data,
held-out labels, tuning, retrieval pipeline, import, network, or
model execution is included. Before evaluation, independently seal the
exact algorithm, and compare the same candidates and denominators against
the frozen baseline. Do not adjust thresholds after held-out exposure.

Run python -B -m unittest test_evidence_ranker test_evidence_ranker_v2.
All fixtures are invented.
