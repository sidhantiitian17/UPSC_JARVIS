"""Word search over a question's stem and options."""

from __future__ import annotations

import json
import re
from collections.abc import Callable

# Words that say nothing about the topic. A query made only of these is searched as written.
_CONNECTING = frozenset(
    "a an and are as at by for from in is it its of on or that the this to was were which with".split()
)
_EDGE = "\"'“”‘’.,;:!?()[]{}"
_SHORT = 3  # "art" must not find "article"


def _forms(word: str) -> str:
    """A pattern for one word: its singular and plural, and longer words that start with it."""
    if word.isalpha() and len(word) > _SHORT:
        if word.endswith("ies"):
            return rf"(?<!\w){word[:-3]}(?:y|ies)(?!\w)"
        if word.endswith("y"):
            return rf"(?<!\w){word[:-1]}(?:y|ies)"
        if word.endswith("s") and not word.endswith(("ss", "us", "is")):
            return rf"(?<!\w){word[:-1]}"
        return rf"(?<!\w){word}"
    start = r"(?<!\w)" if word[0].isalnum() else ""
    end = r"s?(?!\w)" if word.isalpha() else ""
    return f"{start}{re.escape(word)}{end}"


def matcher(query: str) -> Callable[[str | None, str | None], bool]:
    """A test for (stem, options_json): true when together they hold every word of the query."""
    query = " ".join(query.lower().split())
    words = [w for part in query.split() if (w := part.strip(_EDGE))]
    wanted = [w for w in words if w not in _CONNECTING]
    patterns = [re.compile(_forms(w)) for w in wanted] or [re.compile(re.escape(query))]

    def matches(stem: str | None, options_json: str | None) -> bool:
        try:
            options = json.loads(options_json or "[]")
        except ValueError:
            options = []
        texts = [stem or "", *(o for o in options if isinstance(o, str))] if isinstance(options, list) else []
        text = "\n".join(" ".join(t.lower().split()) for t in texts)
        return all(p.search(text) for p in patterns)

    return matches
