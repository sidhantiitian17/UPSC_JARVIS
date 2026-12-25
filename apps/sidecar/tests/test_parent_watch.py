"""Spec: specs/sidecar-parent-watch.feature. The sidecar must stop when the app that started it is gone."""

import os
import subprocess
import sys
import threading

from jarvis.parent_watch import parent_alive, parent_pid_from_env, start_parent_watch


def _spawn_sleeper() -> subprocess.Popen[bytes]:
    return subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])


def test_a_running_process_is_alive_and_an_exited_one_is_not():
    child = _spawn_sleeper()
    try:
        assert parent_alive(child.pid)
        assert parent_alive(os.getpid())
    finally:
        child.kill()
        child.wait()
    assert not parent_alive(child.pid)


def test_watch_fires_once_the_watched_process_is_force_killed():
    watched = _spawn_sleeper()
    gone = threading.Event()
    start_parent_watch(watched.pid, gone.set, interval=0.05)
    assert not gone.wait(0.3), "must not fire while the parent is alive"
    watched.kill()
    watched.wait()
    assert gone.wait(5), "watch must notice the force-killed parent within a few seconds"


def test_missing_or_invalid_parent_id_means_no_watch():
    assert parent_pid_from_env({}) is None
    assert parent_pid_from_env({"JARVIS_PARENT_PID": ""}) is None
    assert parent_pid_from_env({"JARVIS_PARENT_PID": "not-a-pid"}) is None
    assert parent_pid_from_env({"JARVIS_PARENT_PID": "0"}) is None
    assert parent_pid_from_env({"JARVIS_PARENT_PID": "4321"}) == 4321
