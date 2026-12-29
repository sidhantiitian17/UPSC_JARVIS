"""What is worth showing. Plain rules over plain text, strict on purpose: a doubtful one is not shown.

Titles, descriptions and posts are only matched against word lists here. They are never followed."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta

from jarvis.telegram.port import Chat, Post

SUBJECTS: dict[str, frozenset[str]] = {
    title: frozenset(words.split())
    for title, words in {
        "Polity": "polity constitution constitutional parliament judiciary federalism preamble amendment "
        "fundamental supreme writ writs panchayati governor संविधान राजव्यवस्था",
        "Governance": "governance transparency accountability egovernance citizen charter welfare schemes",
        "Economy": "economy economic economics inflation fiscal monetary gdp budget banking rbi taxation "
        "अर्थव्यवस्था",
        "Agriculture": "agriculture agricultural irrigation cropping msp farmers कृषि",
        "Environment": "environment ecology biodiversity climate wetlands ramsar conservation पर्यावरण",
        "Science and technology": "science technology biotechnology space isro nanotechnology विज्ञान",
        "Geography": "geography geomorphology climatology oceanography monsoon mapping atlas भूगोल",
        "History": "history ancient medieval mughal harappan gandhi freedom struggle vijayanagara इतिहास",
        "Art and culture": "culture architecture temple temples paintings dance heritage संस्कृति",
        "Society": "society caste tribal tribes secularism regionalism urbanisation समाज",
        "International relations": "international relations diplomacy bilateral foreign treaty geopolitics",
        "Internal security": "security terrorism extremism insurgency cyber naxalism",
        "Disaster management": "disaster ndma cyclone earthquake",
        "Ethics": "ethics integrity aptitude attitude नीतिशास्त्र",
        "Sociology": "sociology sociological weber durkheim marx stratification",
        "Current affairs": "affairs pib editorial editorials yojana kurukshetra newspaper सामयिकी",
        "Previous papers": "pyq pyqs previous",
        "CSAT": "csat comprehension reasoning aptitude",
        "Essay": "essay essays निबंध",
    }.items()
}
_EXAM = re.compile(
    r"\b(upsc|ias|civil services?|csat|prelims?|mains|gs ?-?[1-4]|ncert|pyqs?)\b|यूपीएससी|सिविल सेवा", re.I
)
_COACHES = (
    "vision ias|visionias|forum ?ias|vajiram|drishti|insights ?ias|insightsonindia|shankar ias|next ?ias|"
    "unacademy|byju'?s?|sanskriti ias|khan sir|only ?ias|physics ?wallah|study ?iq|rau'?s ias|iasbaba|"
    "mrunal|sunya ias|levelup ias|chahal academy|sarrthi"
)
_SOLD = (
    r"test series|printed notes|class ?notes|full course|foundation (course|batch)|video (course|lectures?)|"
    r"recorded (classes|lectures?)|paid (batch|course|notes|content)|value added material|\bvam\b|batch"
)
# Sold books that go round as copies.
_BOOKS = re.compile(
    r"laxmi ?kant|lakshmi ?kant|ramesh singh|nitin singhania|spectrum.{0,30}(modern|history)|rajiv ahir|"
    r"g\.? ?c\.? ?leong|majid hus+ain|shankar ias.{0,20}environment|bipan chandra|haralambos|"
    r"savindra singh|poonam dalal|tata mcgraw|tmh\b|arihant|lexicon.{0,20}ethics",
    re.I,
)
_PIRACY = re.compile(
    r"paid.{0,25}(free|leak)|free.{0,20}paid|leaked (notes|pdf|test|course|batch|material)|cracked\b|"
    r"\bmod apk\b|premium.{0,25}free|free.{0,25}premium|all coaching|"
    r"coaching.{0,20}(material|notes|pdfs?).{0,20}free|pirat|"
    r"(dm|contact|message).{0,25}(to buy|for (paid|full) )|lowest price|"
    r"at (just|only) (rs|₹|inr)|z-?lib|libgen",
    re.I,
)
_SPAM = re.compile(
    r"\b(betting (tips|app|site)|casino|satta|crypto (trading|signals?|airdrop)|bitcoin (trading|profit)|"
    r"forex (trading|signals?)|(instant|personal) loan|earn (money|daily)|ipo tips|colou?r prediction|"
    r"onlyfans|giveaway|promo ?code|referral (code|link))\b",
    re.I,
)
_PROMO = re.compile(
    r"t\.me/(\+|joinchat)|join (now|fast|us|our)|subscribe now|hurry|limited (seats|offer)", re.I
)
_COACH = re.compile(rf"\b({_COACHES})", re.I)
_SELLS = re.compile(_SOLD, re.I)
_PLAIN = frozenset(
    "the and for with from into this that your free download notes note pdf upsc ias prelims mains exam "
    "study material complete important latest full part file set new best all docx epub hindi english medium "
    "class january february march april may june july august september october november december".split()
)

INACTIVE_DAYS = 30
MIN_MEMBERS = 500
MIN_POSTS = 8


def clean(text: str, limit: int) -> str:
    """One line of visible text: no control characters, and none that reorder or hide text."""
    spaced = (" " if c.isspace() else c for c in text)
    kept = " ".join("".join(c for c in spaced if unicodedata.category(c)[0] != "C").split())
    return kept if len(kept) <= limit else kept[: limit - 1].rstrip() + "…"


def words(text: str) -> set[str]:
    # Combining vowel signs belong to the word, so Devanagari is matched as whole runs.
    return set(re.findall(r"[a-z]{3,}|[\u0900-\u097f]{2,}", text.lower()))


def teachable(title: str) -> set[str]:
    """The words of a title that say what the file is about."""
    return {w for w in words(title) if len(w) >= 4 and w not in _PLAIN}


def refused(text: str) -> str | None:
    """Why material like this is never shown, or None."""
    if _PIRACY.search(text) or _BOOKS.search(text):
        return "piracy"
    if _COACH.search(text) and _SELLS.search(text):
        return "piracy"
    return "spam" if _SPAM.search(text) else None


def subject_of(text: str) -> tuple[str, set[str]] | None:
    found = words(text)
    best = max(((len(found & has), title) for title, has in SUBJECTS.items()), key=lambda s: s[0])
    return (best[1], found & SUBJECTS[best[1]]) if best[0] else None


@dataclass(frozen=True)
class FileVerdict:
    show: bool
    topic: str = ""
    reason: str = ""


def learned(decided: Iterable[tuple[str, str]]) -> set[str]:
    """Words the owner skipped at least twice more often than saved. Input: (title, status)."""
    score: Counter[str] = Counter()
    for title, status in decided:
        for word in teachable(title):
            score[word] += 1 if status == "skipped" else -1
    return {word for word, n in score.items() if n >= 2}


def judge_file(name: str, caption: str, disliked: set[str]) -> FileVerdict:
    title = re.sub(r"[_\-.+]+", " ", name)
    text = f"{title}\n{caption}"
    if refused(text):
        return FileVerdict(False)
    about = teachable(title)
    if about and len(about & disliked) * 2 >= len(about):
        return FileVerdict(False)
    subject = subject_of(title) or subject_of(caption)
    exam = _EXAM.search(text)
    # One subject word alone ("security.pdf") says too little.
    if subject is None or not (exam or len(subject[1]) >= 2):
        return FileVerdict(False)
    topic, hits = subject
    why = f"About {topic}: it mentions {', '.join(sorted(hits)[:3])}"
    return FileVerdict(True, topic, f"{why}, and it is marked “{exam[0]}”." if exam else f"{why}.")


@dataclass(frozen=True)
class ChannelVerdict:
    show: bool
    why_not: str = ""
    """protected, inactive, spam, piracy, off_topic or doubtful"""
    reason: str = ""


def topic_words(topic: str) -> set[str]:
    asked = words(topic) - {"upsc", "ias", "notes", "the", "and", "for"}
    for title, has in SUBJECTS.items():
        if words(title) & asked or has & asked:
            asked = asked | has
    return asked


def judge_channel(chat: Chat, about: str, posts: list[Post], topic: str, now: datetime) -> ChannelVerdict:
    def no(why: str) -> ChannelVerdict:
        return ChannelVerdict(False, why)

    if chat.flagged:
        return no("spam")
    if chat.protected:
        return no("protected")
    if not posts:
        return no("doubtful")
    if now - max(p.posted_at for p in posts) > timedelta(days=INACTIVE_DAYS):
        return no("inactive")
    face = f"{chat.title}\n{about}"
    texts = [f"{re.sub(r'[_.-]+', ' ', p.file_name or '')}\n{p.text}" for p in posts]
    if why := refused(face):
        return no(why)
    refusals = Counter(refused(t) for t in texts)
    if refusals["piracy"] >= 2 or len({m.lower() for t in texts for m in _COACH.findall(t)}) >= 3:
        return no("piracy")
    if refusals["spam"] >= 2 or sum(bool(_PROMO.search(t)) for t in texts) * 2 > len(texts):
        return no("spam")
    wanted = topic_words(topic)
    on_topic = sum(bool(words(t) & wanted) for t in texts)
    study = sum(bool(_EXAM.search(t) or subject_of(t)) for t in texts)
    in_face = bool(words(face) & wanted)
    if not on_topic or study * 2 < len(texts) or (on_topic < 3 and not in_face):
        return no("off_topic")
    exam = _EXAM.search("\n".join([face, *texts]))
    if len(posts) < MIN_POSTS or (chat.members or 0) < MIN_MEMBERS or not exam:
        return no("doubtful")
    if on_topic * 5 < len(texts) and not in_face:
        return no("doubtful")
    files = sum(p.file_name is not None for p in posts)
    said = "Its name or description matches your topic. " if in_face else ""
    return ChannelVerdict(
        True,
        reason=f"{said}{on_topic} of the last {len(posts)} posts are about it"
        + (f", {files} with a file." if files else ", none with a file."),
    )
