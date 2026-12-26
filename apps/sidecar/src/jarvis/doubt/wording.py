"""What the checks of a hint and of a rewording share. Text is compared by its words, not its meaning."""

from __future__ import annotations

import re

# Latin letters and ordinary marks. Everything else could hide a word from the checks.
_PLAIN = re.compile(r"[\x20-;=?-Z_a-z\u00c0-\u024f‘’“”–—…₹]+")
_AMOUNT = re.compile(r"\d+(?:[.,]\d+)*|%|[^\W\d_]+")
CAPITALISED = re.compile(r"\b[A-Z][\w’'-]*")


def _table(rows: str) -> dict[str, str]:
    """The first word of every row stands for all of them."""
    return {word: row.split()[0] for row in rows.split("|") for word in row.split()}


# "do" and "ek" are left out: they are also everyday words.
NUMBERS = _table(
    "2 two|3 three teen|4 four char chaar|5 five panch paanch|6 six chhe chhah|7 seven saat|8 eight aath|"
    "9 nine nau|10 ten das|11 eleven gyarah|12 twelve barah|13 thirteen terah|14 fourteen chaudah|"
    "15 fifteen pandrah|16 sixteen solah|17 seventeen satrah|18 eighteen atharah|19 nineteen unnees|"
    "20 twenty bees|30 thirty tees|40 forty chalis|50 fifty pachas|60 sixty|70 seventy|80 eighty|90 ninety|"
    "100 hundred sau|1000 thousand hazar hazaar|lakh lakhs|crore crores karod|million millions|"
    "billion billions|% percent pratishat fisadi|half aadha aadhe aadhi|third thirds tihai|"
    "quarter quarters chauthai|double dugna dugni doguna"
)
UNITS = _table(
    "day days din dino dinon|week weeks hafte hafta hafto hafton|"
    "month months mahina mahine maheene mahino mahinon|"
    "year years saal saalo saalon varsh varshon|hour hours ghanta ghante ghanto ghanton"
)


def is_plain(text: str) -> bool:
    return bool(_PLAIN.fullmatch(text))


def amounts(text: str, table: dict[str, str]) -> list[str]:
    """Numbers, in digits or words, in the order they stand."""
    found = _AMOUNT.findall(text.casefold().replace("per cent", "percent"))
    return [table.get(w, w.replace(",", "")) for w in found if w in table or w[0].isdigit() or w == "%"]


def opens_sentence(text: str, at: int) -> bool:
    return not text[:at].rstrip(" \"'“‘(") or bool(re.search(r"[.?!:]\s*[\"'“‘(]*$", text[:at]))
