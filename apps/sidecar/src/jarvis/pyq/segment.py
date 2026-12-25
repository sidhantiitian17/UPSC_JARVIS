"""Second, stricter look at Prelims text the first parser could not segment. Standard library only.

The offline tool (tools/pyq) and the app share this file, so both apply the same rules:
- text is only cut, never rewritten: no word, option or number is filled in,
- an option marker may be misread ("(ad)", "{b)") when its place among four markers is certain,
- a question whose own number was lost is numbered only when both neighbours leave exactly one number,
- anything else stays failed with its raw text.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

LETTERS = "abcd"
_POSITIONS = (
    frozenset({"a", "@", "8"}),
    frozenset({"b", "6", "h", "bh", "bo", "fb", "lb", "db"}),
    frozenset({"c", "¢", "e", "ec", "cc", "ce", "©", "o", ""}),
    frozenset({"d", "a", "q", "dq", "cl", "qd", "da", "ad", "@", "dl", ""}),
)
_MARKER = re.compile(
    r"^(?:[\s|.,:;'‘’\"~_\-—=>*°/]*|[^\W_]{1,2}[\s.:/|]+)"
    r"(?:[(\[{<]\s*(?P<in>[A-Za-z0-9@¢©]{0,2})\s*[)\]}j]|[fFjJ]?(?P<bare>[a-dA-D])[)\]}]"
    r"|\((?P<open>[@a-d])(?=\s))[.,]?(?=\s|$|[^)\s])\s*(?P<text>.*)$"
)
_INLINE = re.compile(r"\s+(?=\((?:b|bo|bh|c|ce|ec|cc|d|ad|da|dq|qd|dl|cl)\)\s)")
_STRAY_MARKER = re.compile(r"(?:^|\s)[a-z]{1,3}\)(?=\s|$)")
_CUT_SHORT = re.compile(r"\b(?:then|and|or|of|the|by|to|in|an|is|are|with|for)$")
_EMPTY_LABEL = re.compile(r"^\W*(?:Statement\W*[IVlT1-4]+|Question)\s*[:;.]?$")
_AFTER_LIST = re.compile(r"^\W*(?:Which|Select|How many)\b")
_INNER_MARKER = re.compile(r"(?:^|\s)\([a-d]{1,2}\)(?=\s)")
_NUMBER = re.compile(r"^\s*(?:[^\W\d_]{1,2}\s+|[|!'.,:;_\-]+\s*)?([0-9lO|oZ]{1,3})\s?[.,]\s+(\S.*)$")
_DIGITS = str.maketrans("lO|oZ", "11002")
_JUNK_LINE = re.compile(r"^[\s|_~.,;:'‘’\"“”`)(\-—>*°]*$")
_LEAD = r"^(?:\W{0,3}|\W{0,2}[^\W_]\s+\W{0,2})\s*"  # one stray character from the page margin
_STATEMENT = re.compile(_LEAD + r"([0-9]{1,2}|[lIL|])[.,;](?:\s+(.*))?$")
_ROMAN = re.compile(_LEAD + r"([IVXil1|L]{1,4})[.,](?:\s+(.*))?$")
_ROMANS = ("I", "II", "III", "IV", "V", "VI", "VII", "VIII")
_CONTEXT = re.compile(
    r"\bPassage\b|\bDirections?\b|\bRead the following\b|\bitems that follow\b", re.IGNORECASE
)
_STEM_WORDS = re.compile(
    r"\?|\b(?:consider the following|which (?:one )?of the|with reference to)\b", re.IGNORECASE
)
_CODE = re.compile(
    r"(?:only\s+)?\d(?:\s*,\s*\d)*(?:\s*,?\s*(?:and|or|&)\s*\d)?(?:\s*only)?|(?:both|either)\s*\d\s*(?:and|or)\s*\d"
    r"|neither\s*\d\s*(?:n?or)\s*\d(?:\s*n?or\s*\d)*",
    re.IGNORECASE,
)
_WORD_CODE = re.compile(r"\b(?:none|all|any|only (?:one|two|three|four)|no )\b", re.IGNORECASE)
_MAX_SPAN = 60
_MAX_OPTION = 500


@dataclass
class Block:
    """One failed record: its recorded number, page and raw text."""

    number: int
    page: int | None
    raw: str


@dataclass
class Segment:
    number: int
    page: int | None
    raw: str
    stem: str = ""
    options: list[str] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)

    @property
    def parsed(self) -> bool:
        return len(self.options) == 4


def _marker(line: str) -> tuple[str, str] | None:
    m = _MARKER.match(line)
    if not m:
        return None
    token = next(t for t in (m["in"], m["bare"], m["open"]) if t is not None)
    return token.lower(), m["text"].strip()


def _number(line: str) -> int | None:
    m = _NUMBER.match(line)
    return int(m[1].translate(_DIGITS)) if m else None


def _after_number(line: str) -> str:
    m = _NUMBER.match(line)
    return m[2] if m else line


def _trim(lines: list[str]) -> list[str]:
    """Drop punctuation-only lines at the edges. Anything inside stays: the source is kept intact."""
    lo, hi = 0, len(lines)
    while lo < hi and _JUNK_LINE.match(lines[lo]):
        lo += 1
    while hi > lo and _JUNK_LINE.match(lines[hi - 1]):
        hi -= 1
    return lines[lo:hi]


def _words(lines: list[str]) -> int:
    return len(re.findall(r"[A-Za-z]{3,}", " ".join(lines)))


def _groups(lines: list[str]) -> list[tuple[int, int, int, int]]:
    """Four option markers in order. Their place, not a misread letter, decides which option each one is."""
    out: list[tuple[int, int, int, int]] = []
    i = 0
    while i < len(lines):
        first = _marker(lines[i])
        if first is None or first[0] not in _POSITIONS[0]:
            i += 1
            continue
        found, tokens = [i], [first[0]]
        for j in range(i + 1, min(len(lines), i + _MAX_SPAN)):
            nxt = _marker(lines[j])
            if nxt is None:
                if _number(lines[j]) is not None:  # a numbered line is the next question
                    break
                continue
            if nxt[0] not in _POSITIONS[len(found)]:
                break
            found.append(j)
            tokens.append(nxt[0])
            if len(found) == 4:
                break
        exact = sum(t == letter for t, letter in zip(tokens, LETTERS, strict=False))
        unreadable = any(t in ("", "@") for t in tokens)
        if len(found) == 4 and exact >= (3 if unreadable else 2):
            out.append((found[0], found[1], found[2], found[3]))
            i = found[3] + 1
        else:
            i += 1
    return out


def _last_option(lines: list[str], group: tuple[int, int, int, int], limit: int) -> tuple[int, bool]:
    """(index after option d, whether that end is certain)."""
    a, b, c, d = group
    longest = max(b - a, c - b, d - c)
    j = d + 1
    while j < limit:
        line = lines[j]
        if not line.strip():
            rest = next((x for x in lines[j:limit] if not _JUNK_LINE.match(x)), "")
            # A lower-case line after the gap may be the rest of option (d).
            return j, not rest[:1].islower()
        if _number(line) is not None or _marker(line) is not None:
            return j, True
        if not _JUNK_LINE.match(line) and (_CONTEXT.search(line) or _STEM_WORDS.search(line)):
            return j, False
        j += 1
        if j - d > max(5, longest + 1):
            return j, False
    return j, True


def _choose_numbers(
    lines: list[str], windows: list[tuple[int, int]], lo: int, hi: int
) -> list[tuple[int, int] | None]:
    """Pick one printed number per option group so that the numbers strictly increase between lo and hi."""
    # state: (last number, group index it belongs to) -> (score, picks)
    states: dict[tuple[int, int], tuple[int, list]] = {(lo, -1): (0, [])}
    for k, (start, end) in enumerate(windows):
        # A number above some other question's options does not belong to this group.
        start = max((i + 1 for i in range(start, end) if _INNER_MARKER.search(lines[i])), default=start)
        found = [(i, n) for i in range(start, end) if (n := _number(lines[i])) is not None and lo < n < hi]
        nxt: dict[tuple[int, int], tuple[int, list]] = {}
        for (last, at), (score, picks) in states.items():
            options: list[tuple[tuple[int, int], int, tuple[int, int] | None]] = [((last, at), score, None)]
            for order, (i, n) in enumerate(found):
                if n - last >= k - at and hi - n >= len(windows) - k:
                    bonus = 60 if n == last + (k - at) else 0
                    options.append(((n, k), score + 100 + bonus - min(order, 20), (i, n)))
            for state, value, pick in options:
                if state not in nxt or value > nxt[state][0]:
                    nxt[state] = (value, [*picks, pick])
        states = nxt
    return max(states.values(), key=lambda s: s[0])[1]


def _plain(text: str) -> str:
    words = re.sub(r"[^\w+\-/=<>.%]+", " ", text.casefold()).split()
    return " ".join(w.rstrip(".") for w in words) or text.strip()


def _codes(option: str) -> list[int] | None:
    """Statement numbers in an option such as "1 and 3 only". OCR prints "1 only" as "lonly" and "1 and" as
    "land"; that is a known shape, not a missing word. The option text itself is never changed."""
    text = re.sub(r"(?:\s+[A-Za-z]|[^\w\s])+$", "", option.strip()).strip()
    text = re.sub(r"\b(both)\s*[lI](?=\s*and)", r"\1 1", text, flags=re.IGNORECASE)
    text = re.sub(r"(?<![A-HJ-Za-km-z])[lI|](?=\s*(?:only|and|,|$))", "1", text)
    return [int(n) for n in re.findall(r"\d", text)] if _CODE.fullmatch(text) else None


def _list_problem(lines: list[str]) -> tuple[str | None, int]:
    """(problem, length) of the numbered or Roman statement list in a stem."""
    # Count side-by-side Roman entries without rewriting the stored text.
    lines = [
        part
        for line in lines
        for part in (re.split(r"\s+(?=[IVXilL]{2,4}\.\s)", line) if _ROMAN.match(line) else [line])
    ]
    items = [(line, _STATEMENT.match(line), _ROMAN.match(line)) for line in lines]
    is_roman = any(r and len(r[1]) > 1 and not r[1].isdigit() for _, _, r in items)
    numbered: list[int] = []
    roman: list[str] = []
    solid = [line.strip() for line in lines if not _JUNK_LINE.match(line)]
    for line, following in zip(solid, solid[1:], strict=False):
        if _CUT_SHORT.search(line) and (_STATEMENT.match(following) or _AFTER_LIST.match(following)):
            return "empty-statement", 0
        if _EMPTY_LABEL.match(line) and re.match(r"\W*(?:Statement|Which)\b", following):
            return "empty-statement", 0
    for _, s, r in items:
        found = r if is_roman and r and not r[1].isdigit() else s
        if not found:
            continue
        if not re.search(r"\w", found[2] or ""):
            return "empty-statement", 0
        if found is r:
            roman.append(re.sub(r"[il1|L]", "I", found[1]))
        else:
            numbered.append(int(found[1]) if found[1].isdigit() else 1)
    if numbered != list(range(1, len(numbered) + 1)) or tuple(roman) != _ROMANS[: len(roman)]:
        return "statement-numbers", 0
    return None, max(len(numbered), len(roman))


def problem(stem_lines: list[str], options: list[str]) -> str | None:
    """Why this cut cannot be trusted, or None. Never tries to mend it."""
    first = next((x for x in stem_lines if not _JUNK_LINE.match(x)), "")
    # A lower-case start means that the words before it were not read.
    if _words(stem_lines) < 3 or re.match(r"\W*[a-z]{2,}", first):
        return "stem"
    if any(not re.search(r"\w", o) or len(o) > _MAX_OPTION for o in options):
        return "empty-option"
    if len({_plain(o) for o in options}) < 4:
        return "duplicate-options"
    letters = [m[0] for x in stem_lines if (m := _marker(x)) and m[0] in LETTERS]
    if (
        len(set(letters)) > 1
        or any(_INNER_MARKER.search(x) for x in (*options, *stem_lines))
        or any(_STRAY_MARKER.search(o) for o in options)
    ):
        return "merged"
    issue, listed = _list_problem(stem_lines[1:])
    if issue:
        return issue
    codes = [_codes(o) for o in options]
    coded = [c for c in codes if c]
    combined = any(
        re.search(r"\b(?:only|both|neither)|\dand|\band\b|only$", o, re.IGNORECASE) for o in options
    )
    if len(coded) >= 2 and combined:
        if any(c is None and not _WORD_CODE.search(o) for c, o in zip(codes, options, strict=True)):
            return "option-code"
        if max(n for c in coded for n in c) > listed:
            return "missing-statement"
    return None


def _option_texts(lines: list[str], group: tuple[int, int, int, int], end: int) -> list[str]:
    out = []
    for lo, hi in zip(group, (*group[1:], end), strict=True):
        head = _marker(lines[lo])
        body = _trim([head[1] if head else lines[lo], *lines[lo + 1 : hi]])
        out.append(" ".join(" ".join(body).split()))
    return out


def _join(blocks: list[Block]) -> tuple[list[str], list[int]]:
    """All lines of a failed run and the block each came from. The first parser repeats an unclear tail at the
    start of the next record, so an exact overlap is kept once."""
    lines: list[str] = []
    owner: list[int] = []
    for k, block in enumerate(blocks):
        new = [part for raw in block.raw.splitlines() for part in _split_inline(raw.rstrip())]
        overlap = next((n for n in range(min(8, len(new), len(lines)), 0, -1) if lines[-n:] == new[:n]), 0)
        if lines and not overlap:
            lines.append("")
            owner.append(k - 1)
        lines += new[overlap:]
        owner += [k] * (len(new) - overlap)
    return lines, owner


def _split_inline(line: str) -> list[str]:
    """Two options printed side by side, "(a) one (b) two", become two lines."""
    return _INLINE.split(line) if re.match(r"^\W{0,3}\(?[abc]\)\s", line) else [line]


def resegment(blocks: list[Block], lo: int, hi: int) -> list[Segment]:
    """Cut one run of consecutive failed records. Question numbers must lie strictly between lo and hi, the
    numbers of the questions already parsed on either side."""
    lines, owner = _join(blocks)
    if not lines:
        return []
    groups = _groups(lines)
    ends: list[tuple[int, bool]] = []
    for k, group in enumerate(groups):
        limit = groups[k + 1][0] if k + 1 < len(groups) else len(lines)
        ends.append(_last_option(lines, group, limit))
    windows = [(ends[k - 1][0] if k else 0, group[0]) for k, group in enumerate(groups)]
    picks = _choose_numbers(lines, windows, lo, hi)
    printed = [p[1] if p else None for p in picks]

    def page(at: int) -> tuple[int | None, bool]:
        k = owner[at]
        starts = at == 0 or owner[at - 1] != k
        nxt = blocks[k + 1].page if k + 1 < len(blocks) else None
        return blocks[k].page, starts or nxt == blocks[k].page

    found: list[tuple[int, int, Segment]] = []  # (first line, end line, segment)
    for k, group in enumerate(groups):
        before = printed[k - 1] if k else lo
        after = printed[k + 1] if k + 1 < len(groups) else hi
        flags: list[str] = []
        window_start, a = windows[k]
        if picks[k]:
            at, number = picks[k]
            if before != number - 1 and after != number + 1:
                flags.append("number-unconfirmed")
        elif before is not None and after == before + 2:
            at, number = -1, before + 1
            flags.append("number-from-position")
        else:
            continue
        end, certain = ends[k]
        if at >= 0:
            context = _trim(lines[window_start:at])
            body = [_after_number(lines[at]), *lines[at + 1 : a]]
        else:
            context = []
            body = _trim(lines[window_start:a])
            token = _NUMBER.match(body[0]) if body else None
            if token and str(number).endswith(token[1].translate(_DIGITS)):
                body[0] = token[2]
            elif not body or token or not re.match(r"[“‘\"'(]?[A-Z]", body[0]):
                body = []
        if k and not ends[k - 1][1]:
            certain = certain and at >= 0
        keep_context = bool(context) and bool(_CONTEXT.search("\n".join(context)))
        # Text above the number is a passage, the rest of an unclear question, or something we cannot place.
        other_question = any(_INNER_MARKER.search(x) for x in context)
        if other_question == keep_context and _words(context) >= 3:
            certain = False
        if keep_context and _words(context) < 30:  # most of the passage was not read
            certain = False
        first = window_start if (keep_context or at < 0) else at
        body = _trim(body)
        options = _option_texts(lines, group, end)
        raw = "\n".join(lines[first:end]).strip()
        if not certain or not body or problem(body, options):
            continue
        stem = "\n".join(body).strip()
        if keep_context:
            stem = "\n".join(context).strip() + "\n\n" + stem
        where, exact = page(at if at >= 0 else window_start)
        if not exact:
            flags.append("page-unconfirmed")
        found.append((first, end, Segment(number, where, raw, stem, options, flags)))
    return _with_leftovers(blocks, lines, owner, found, picks, lo, hi)


def _with_leftovers(blocks, lines, owner, found, picks, lo, hi) -> list[Segment]:  # noqa: ANN001
    """Everything not recovered stays failed. Each printed question start gets a record; no text is lost."""
    out = [seg for _, _, seg in found]
    used = {seg.number for seg in out}
    printed = {p[0]: p[1] for p in picks if p}
    edges = [(0, 0, lo), *((s, e, seg.number) for s, e, seg in found), (len(lines), len(lines), hi)]
    for (_, start, low), (end, _, high) in zip(edges, edges[1:], strict=False):
        cuts: list[tuple[int, int | None]] = [(start, None)]
        last = low
        for i in range(start, end):
            n = printed.get(i)
            if n is None and last >= 10 and _number(lines[i]) == last + 1:
                n = last + 1
            if n is not None and last < n < high and n not in used:
                cuts.append((i, n))
                last = n
        for (at, number), nxt in zip(cuts, [*(c[0] for c in cuts[1:]), end], strict=True):
            chunk = lines[at:nxt]
            if not _trim(chunk):
                continue
            text = "\n".join(chunk).strip()
            block = blocks[owner[min(at, len(owner) - 1)]]
            if number is None:
                ceiling = next((c[1] for c in cuts if c[0] > at and c[1]), high)
                free = [n for n in range(low + 1, ceiling) if n not in used]
                number = block.number if block.number in free else (free[0] if free else None)
            if number is None or (number in used):
                # No number is left for this text: keep it readable beside the question that follows it.
                target = min((s for s in out if s.number >= high), key=lambda s: s.number, default=None)
                target = target or max(out, key=lambda s: s.number, default=None)
                if target is not None:
                    target.raw = f"{text}\n\n{target.raw}"
                    continue
                number = block.number
            used.add(number)
            out.append(Segment(number, block.page, text))
    return sorted(out, key=lambda s: s.number)


NUMBER_FLAGS = frozenset({"number-unconfirmed", "number-from-position"})
# These stop a question from being verified, scored or keyed until the owner has compared it with the booklet.
HOLD_FLAGS = NUMBER_FLAGS | {"duplicate-options", "merged-question", "recovered"}

_NOISE_LINE = re.compile(r"^(?:[\s|_~.,;:'‘’`)\-—>*°]+|\w)$")
_NOISE_TEXT = re.compile(
    r"[|~¢©»«§]|(?<!\w)_|_(?!_)|\(\s*\)|\b(?:l|I)only\b|\b\d(?:only|and)\b|\bland\s*\d|\(?Contd|\s[.,;:](?=\s|$)"
)
_NEEDS_PASSAGE = re.compile(
    r"\b(?:the|above|given|this) passages?\b|\bthe author\b"
    r"|\b(?:following|given|above) (?:graph|chart|table|figure|diagram|map|pie)\b",
    re.IGNORECASE,
)


def text_flags(stem: str, options: list[str], raw: str | None = None) -> list[str]:
    """Reasons to compare a question with the booklet. Worked out from its text only; nothing is changed."""
    flags = []
    lines = stem.split("\n")
    plain = [_plain(o) for o in options]
    if len(set(plain)) < len(plain):
        flags.append("duplicate-options")
    markers = [t[0] for line in lines if (t := _marker(line)) and re.match(r"^\W*\([a-d]\)", line)]
    inner = any(re.search(r"(?:^|\s)\([a-d]\)\s", o) for o in options)
    if len(markers) >= 2 or (
        inner and any(_number(p) for o in options for p in re.split(r"(?=\b\d+\. )", o))
    ):
        flags.append("merged-question")
    issue = problem(lines, options) if len(options) == 4 else None
    if issue in (
        "statement-numbers",
        "empty-statement",
        "missing-statement",
        "option-code",
        "stem",
        "empty-option",
    ):
        flags.append("incomplete-text")
    if any(_NOISE_LINE.match(x) for x in lines if x.strip()) or any(
        _NOISE_TEXT.search(x) for x in (stem, *options)
    ):
        flags.append("ocr-noise")
    words = len(re.findall(r"\w+", stem))
    if _NEEDS_PASSAGE.search(stem) and words < 90 and not re.search(r"^\W*Passage", stem, re.MULTILINE):
        flags.append("missing-context")
    if raw and options:
        flags.append("recovered")
    return flags


def repair_paper(blocks: list[Block], fixed: set[int], total: int) -> list[Segment]:
    """Re-read every failed record of one paper. `fixed` holds the numbers of questions that are already
    parsed; they are never touched. Running it again on its own output changes nothing."""
    out: list[Segment] = []
    todo = sorted(blocks, key=lambda b: b.number)
    anchors = [0, *sorted(fixed), total + 1]
    for lo, hi in zip(anchors, anchors[1:], strict=False):
        run = [b for b in todo if lo < b.number < hi]
        if run:
            segments = resegment(run, lo, hi)
            if len(segments) < len(run):
                segments = [Segment(b.number, b.page, b.raw) for b in run]
            for index, seg in enumerate(segments):
                ceiling = segments[index + 1].number if index + 1 < len(segments) else hi
                out.extend([seg] if seg.parsed else _retry_printed(seg, ceiling))
    return out


_PRINTED = re.compile(r"^(?:[|\]]\s*|[a-z0-9] )?(\d{1,3})\.\s+([A-Z].*)$")


def _retry_printed(seg: Segment, ceiling: int) -> list[Segment]:
    """Isolate complete numbered records from damaged options in adjacent questions."""
    lines = seg.raw.splitlines()
    starts = [(0, seg.number)]
    for i, line in enumerate(lines[1:], 1):
        match = _PRINTED.match(line)
        if match and starts[-1][1] + 1 == int(match[1]) < ceiling and int(match[1]) > 10:
            if any(_marker(x) for x in lines[starts[-1][0] : i]):
                starts.append((i, int(match[1])))
    result = []
    for (start, number), end in zip(starts, [i for i, _ in starts[1:]] + [len(lines)], strict=True):
        raw = "\n".join(lines[start:end]).strip()
        match = _PRINTED.match(lines[start])
        candidate = Segment(number, seg.page, raw)
        if match and int(match[1]) == number:
            body = [f"{number}. {match[2]}", *lines[start + 1 : end]]
            cuts = resegment([Block(number, seg.page, "\n".join(body))], number - 1, number + 1)
            if len(cuts) == 1 and cuts[0].parsed:
                candidate = cuts[0]
                candidate.raw = raw
                if start:
                    candidate.flags.append("page-unconfirmed")
        result.append(candidate)
    return result if any(s.parsed for s in result) else [seg]
