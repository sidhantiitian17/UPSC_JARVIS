"""Synthetic clock authority characterization, independent of paper format."""

import pytest

from jarvis.mains.paper_clock import ClockUnavailable, PaperClock, PaperIdentity

DURATION = 10_800_000


def setup():
    wall = [1_000_000]
    tick = [100.0]
    clock = PaperClock(lambda: wall[0], lambda: tick[0])
    return clock, wall, tick


def test_start_staged_until_commit_and_recovery_no_resume():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    identity = staged.identity
    assert c.runtime(identity, "timed") == ("recovered", None)
    c.activate(staged)
    assert c.runtime(identity, "timed") == ("timed", DURATION)
    restarted = PaperClock(lambda: wall[0], lambda: tick[0])
    assert restarted.runtime(identity, "timed") == ("recovered", None)
    assert restarted.runtime(identity, "recovered") == ("recovered", None)
    wall[0] = identity.deadline_ms
    assert restarted.runtime(identity, "timed") == ("expired", 0)


def test_earliest_wall_clamp_suspend_and_rollback_never_extend():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    identity = staged.identity
    tick[0] += 10
    wall[0] += 100_000
    assert c.runtime(identity, "timed") == ("timed", DURATION - 100_000)
    wall[0] -= 90_000
    tick[0] += 10
    assert c.runtime(identity, "timed") == ("timed", DURATION - 110_000)
    wall[0] = identity.deadline_ms
    assert c.runtime(identity, "timed") == ("expired", 0)
    wall[0] -= 1_000
    assert c.runtime(identity, "timed") == ("expired", 0)


def test_monotonic_rollback_after_observed_forward_tick_is_recovered():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    tick[0] = 160.0
    assert c.runtime(staged.identity, "timed")[0] == "timed"
    tick[0] = 130.0  # still after original start, but before the last observation
    assert c.runtime(staged.identity, "timed") == ("recovered", None)
    tick[0] = 180.0
    assert c.runtime(staged.identity, "timed") == ("recovered", None)


def test_identity_and_namespace_bound_and_exact_clear():
    c, _, _ = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    other = PaperIdentity("non-gs", "fixture", staged.identity.started_ms, staged.identity.deadline_ms)
    changed = PaperIdentity("gs", "fixture", staged.identity.started_ms + 1, staged.identity.deadline_ms + 1)
    assert c.runtime(other, "timed") == ("recovered", None)
    c.clear(other)
    assert c.runtime(staged.identity, "timed")[0] == "timed"
    assert c.runtime(changed, "timed") == ("recovered", None)
    assert c.runtime(staged.identity, "timed") == ("recovered", None)
    c.activate(c.sample_start("gs", "fixture", DURATION))
    c.clear(staged.identity)
    assert c.runtime(staged.identity, "timed") == ("recovered", None)
    assert c.runtime(staged.identity, "finished") == ("finished", None)


def test_bad_clock_samples_fail_closed_without_rearming():
    c, wall, tick = setup()
    wall[0] = -1
    with pytest.raises(ClockUnavailable):
        c.sample_start("gs", "fixture", DURATION)
    wall[0] = 1_000_000
    tick[0] = float("nan")
    with pytest.raises(ClockUnavailable):
        c.sample_start("gs", "fixture", DURATION)
    tick[0] = 100.0
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    tick[0] = float("inf")
    assert c.runtime(staged.identity, "timed") == ("recovered", None)
    tick[0] = 110.0
    assert c.runtime(staged.identity, "timed") == ("recovered", None)


def test_staged_sample_cannot_be_reactivated_or_used_by_other_clock():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    other = PaperClock(lambda: wall[0], lambda: tick[0])
    with pytest.raises(ClockUnavailable):
        other.activate(staged)
    c.activate(staged)
    wall[0] = staged.identity.deadline_ms
    assert c.runtime(staged.identity, "timed") == ("expired", 0)
    wall[0] -= 1000
    with pytest.raises(ClockUnavailable):
        c.activate(staged)
    assert c.runtime(staged.identity, "timed") == ("expired", 0)


def test_aborted_sample_and_clock_faults_never_revive_timing():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    c.discard_staged(staged)
    with pytest.raises(ClockUnavailable):
        c.activate(staged)

    def fail():
        raise OSError("read failed")

    broken = PaperClock(fail, lambda: tick[0])
    with pytest.raises(ClockUnavailable):
        broken.sample_start("gs", "fixture", DURATION)
    c = PaperClock(lambda: wall[0], lambda: tick[0] if tick[0] >= 0 else fail())
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    tick[0] = -1
    assert c.runtime(staged.identity, "timed") == ("recovered", None)
    tick[0] = 120
    assert c.runtime(staged.identity, "timed") == ("recovered", None)


def test_observed_expiry_is_terminal_even_if_clock_fails():
    c, wall, tick = setup()
    staged = c.sample_start("gs", "fixture", DURATION)
    c.activate(staged)
    wall[0] = staged.identity.deadline_ms
    assert c.runtime(staged.identity, "timed") == ("expired", 0)
    wall[0] -= 1000
    tick[0] = float("nan")
    assert c.runtime(staged.identity, "timed") == ("expired", 0)
