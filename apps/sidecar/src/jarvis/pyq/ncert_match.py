"""Conservative native-script lexical tokenization only; no semantic claim."""

import unicodedata as ud

STOP = set(
    "the and for are was were with which what when where from that this have has been into about "
    "following question correct statements तथा और या का की के में से है हैं कौन क्या लिए द्वारा".split()
)


def terms(text: str) -> tuple[str, set[str]]:
    tokens = []
    current = ""
    scripts = set()
    for ch in ud.normalize("NFKC", text).casefold():
        if ch.isalpha():
            name = ud.name(ch, "")
            scripts.add("hi" if "DEVANAGARI" in name else "en" if "LATIN" in name else "other")
        if ch.isalpha() or ud.category(ch).startswith("M"):
            current += ch
        elif current:
            tokens.append(current)
            current = ""
    if current:
        tokens.append(current)
    terms = {t for t in tokens if len(t) >= 2 and t not in STOP}
    lang = next(iter(scripts)) if len(scripts) == 1 else "unsupported"
    return lang, terms


def choose(stem: str, chunks: list[dict]) -> tuple[str, dict | None]:
    """Select one strong, unique native-script lexical candidate or abstain."""
    lang, query = terms(stem)
    if lang not in ("en", "hi") or len(query) < 3:
        return "unprocessed", None
    scored = []
    for chunk in chunks:
        if not 0 < len(chunk["text"]) <= 900:
            continue
        script, words = terms(chunk["text"])
        if script == lang and len(words) >= 3:
            scored.append((len(query & words), chunk["id"], chunk))
    scored.sort(key=lambda item: (-item[0], item[1]))
    if not scored or scored[0][0] == 0:
        return "unprocessed", None
    best, _, candidate = scored[0]
    if best < 3 or (len(scored) > 1 and scored[1][0] == best):
        return "uncertain", None
    if sum(chunk["text"] == candidate["text"] for chunk in chunks) > 1:
        return "uncertain", None
    return "suggested", candidate
