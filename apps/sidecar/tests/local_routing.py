"""A deliberate local opt-in for tests that inject a scripted Ollama provider."""

import yaml

from jarvis.state import DEFAULT_ROUTING


def explicit_local_routing(tmp_path):
    config = yaml.safe_load(DEFAULT_ROUTING.read_text())
    config["providers"]["ollama"]["enabled"] = True
    target = tmp_path / "test-explicit-local-routing.yaml"
    target.write_text(yaml.safe_dump(config))
    return target
