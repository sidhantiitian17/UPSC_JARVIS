"""Experimental fixed-cohort historical comparison gate for sealed evaluations.

A plan digest binds the comparison protocol. It does not authenticate the date
it was fixed, prove blindness, or establish an archive/label authority.
"""
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from hashlib import sha256
from itertools import islice
import json
import re

from jarvis.forecast.backtest import ExamAudit, MAX_AUDITS, run_backtest
from jarvis.forecast.contracts import check_date
from jarvis.forecast.scoring import MAX_EVIDENCE, METHODS, _check_scope

SHA = re.compile(r"[a-f0-9]{64}\Z")


@dataclass(frozen=True)
class EvaluationPlan:
    paper_id: str
    theme_ids: tuple[str, ...]
    folds: tuple[tuple[int, date], ...]
    k: int
    min_history_years: int
    calibration_min_samples: int
    taxonomy_sha256: str
    taxonomy_available_at: date
    algorithm_sha256: str
    policy_sha256: str

    def __post_init__(self):
        if not isinstance(self.theme_ids, tuple):
            raise ValueError("immutable theme roster required")
        roster = _check_scope(self.paper_id,date.min,self.theme_ids)
        if type(self.k) is not int or not 1 <= self.k <= len(roster):
            raise ValueError("fixed top-k")
        if type(self.min_history_years) is not int or not 1 <= self.min_history_years <= 50:
            raise ValueError("fixed history length")
        if type(self.calibration_min_samples) is not int or self.calibration_min_samples < 1:
            raise ValueError("fixed calibration size")
        if not isinstance(self.folds, tuple) or not 1 <= len(self.folds) <= MAX_AUDITS:
            raise ValueError("bounded immutable target roster")
        years=[]
        for item in self.folds:
            if not isinstance(item,tuple) or len(item)!=2:
                raise ValueError("invalid target")
            year, cutoff = item
            check_date(cutoff,"cutoff")
            if type(year) is not int or year != cutoff.year:
                raise ValueError("invalid cutoff year")
            years.append(year)
        if years != list(range(years[0],years[-1]+1)):
            raise ValueError("fixed contiguous target schedule required")
        check_date(self.taxonomy_available_at,"taxonomy_available_at")
        if self.taxonomy_available_at >= self.folds[0][1]:
            raise ValueError("taxonomy unavailable before earliest target cutoff")
        for pin in (self.taxonomy_sha256,self.algorithm_sha256,self.policy_sha256):
            if not isinstance(pin,str) or not SHA.fullmatch(pin):
                raise ValueError("immutable protocol pin required")

    @property
    def digest(self):
        core=["forecast-fixed-cohort-v1",self.paper_id, sorted(self.theme_ids),
              [(y,d.isoformat()) for y,d in self.folds],self.k,
              self.min_history_years,self.calibration_min_samples,
              self.taxonomy_sha256,self.taxonomy_available_at.isoformat(),self.algorithm_sha256,self.policy_sha256,
              list(METHODS),"uniform_expected_precision"]
        return sha256(json.dumps(core,separators=(",",":")).encode()).hexdigest()


def evaluate_plan(plan, expected_digest, evidence, audits, *, as_of):
    """Replay existing point-in-time backtest and compare the full fixed cohort.

    The caller must verify plan commitment and source/taxonomy/code pins
    independently. Incomplete target years suppress aggregate contrasts; a
    skipped fold never becomes a negative or silently changes the denominator.
    """
    if not isinstance(plan,EvaluationPlan) or expected_digest != plan.digest:
        raise ValueError("plan digest mismatch")
    check_date(as_of,"as_of")
    audits=tuple(islice(audits,MAX_AUDITS+1))
    evidence=tuple(islice(evidence,MAX_EVIDENCE+1))
    if len(audits)>MAX_AUDITS or len(evidence)>MAX_EVIDENCE:
        raise ValueError("oversized cohort")
    by_year={}
    for a in audits:
        if (not isinstance(a,ExamAudit) or a.paper_id != plan.paper_id
                or a.year > plan.folds[-1][0] or a.year in by_year):
            raise ValueError("audit scope or duplicate")
        by_year[a.year]=a
    # A calendar-date equality cannot prove availability strictly before as-of.
    known=tuple(a for a in audits if a.available_at < as_of)
    report=run_backtest(evidence,known,paper_id=plan.paper_id,theme_ids=plan.theme_ids,
                        k=plan.k,min_history_years=plan.min_history_years,
                        calibration_min_samples=plan.calibration_min_samples)
    eval_by_year={f.year:f for f in report.folds}
    skip_by_year={s.year:s.reason for s in report.skipped}
    targets=[]
    totals={m:Fraction(0) for m in METHODS}
    expected_no_signal=Fraction(0)
    roster=set(plan.theme_ids)
    for year,cutoff in plan.folds:
        a=by_year.get(year)
        fold=eval_by_year.get(year)
        if a is None:
            reason="missing_target"
        elif a.cutoff != cutoff:
            reason="cutoff_disagreement"
        elif a.available_at >= as_of:
            reason="target_not_available_as_of"
        elif a.issue:
            reason=a.issue
        elif fold is None:
            reason=skip_by_year.get(year,"missing_fold")
        elif fold.target_manifest_sha256 != a.manifest_sha256:
            reason="target_manifest_disagreement"
        else:
            reason=None
        if reason:
            targets.append({"year":year,"status":"held","reason":reason})
            continue
        expected_train=tuple(range(fold.training_years[0],year))
        if (fold.training_years != expected_train or len(expected_train)<plan.min_history_years
                or tuple(fold.training_manifest_sha256) != tuple((y,by_year[y].manifest_sha256) for y in expected_train)
                or any(by_year[y].available_at >= cutoff or by_year[y].issue for y in expected_train)):
            raise ValueError("noncontiguous or unavailable training manifest")
        metrics={m.method:m for m in fold.methods}
        if set(metrics)!=set(METHODS) or len(metrics)!=len(fold.methods):
            raise ValueError("baseline method mismatch")
        if fold.observed_theme_count != len(a.observed_theme_ids):
            raise ValueError("observed roster mismatch")
        for method,m in metrics.items():
            ids=m.predicted_theme_ids
            if len(ids)>plan.k or len(set(ids))!=len(ids) or not set(ids)<=roster:
                raise ValueError("invalid predicted roster")
            precision=Fraction(len(set(ids)&a.observed_theme_ids),plan.k)
            if float(precision)!=m.precision_at_k:
                raise ValueError("method metric mismatch")
            totals[method]+=precision
        # Analytic expectation for uniform random k distinct themes, not a
        # claimed run of a random model. Same denominator and target population.
        expected_no_signal += Fraction(len(a.observed_theme_ids),len(roster))
        targets.append({"year":year,"status":"evaluated","target_manifest_sha256":a.manifest_sha256,
                        "training_manifest_sha256":fold.training_manifest_sha256})
    evaluated=sum(x["status"]=="evaluated" for x in targets)
    contrasts=None
    if evaluated==len(plan.folds):
        n=len(plan.folds)
        contrasts={"trend_minus_frequency":str((totals["trend"]-totals["frequency"])/n),
                   "trend_minus_recency":str((totals["trend"]-totals["recency"])/n),
                   "trend_minus_uniform_expected":str((totals["trend"]-expected_no_signal)/n)}
    return {"plan_sha256":plan.digest,"expected_folds":len(plan.folds),
            "evaluated_folds":evaluated,"folds":targets,"paired_contrasts":contrasts,
            "no_signal_kind":"uniform_expected_precision","review_only":True,
            "prospective_proof":False,"verified":False}
