"""Fixed local rules used when AI is off, unavailable or over its daily cap. English and Hinglish."""

from __future__ import annotations

import re

Step = tuple[str, dict]

SCREENS = {
    "today": r"today|home|dashboard|aaj",
    "study": r"study|library|books|kitab",
    "syllabus": r"syllabus",
    "pyq": r"pyqs?|pyq lab|previous year",
    "mains": r"mains",
    "ca": r"current affairs|ca|news",
    "interview": r"interview",
    "browser": r"browser|focus browser|lectures?",
    "insights": r"insights|progress",
    "mods": r"mods?|add-?ons?",
    "agent": r"agent",
    "settings": r"settings?",
}
_OPEN = r"(?:open|go to|show|kholo|dikhao|le chalo)"
_NUMBER = r"(\d{1,2}(?:\.\d)?)"

HELP = (
    "I can do these without AI: “plan 4 hours”, “show plan”, “start timer”, “take a break”, “stop timer”, "
    "“open mains”, “open <book name> page 12”, “search <words>”, "
    "“ask my books <question>”, “pyq <words>”, “due cards”, “weak subjects”, "
    "“headlines”, “bad day”, “status”."
)


_POLITE = r"(?:please |jarvis |aaj |mera |meri |my )*"


def _strip(words: str) -> str:
    return words.strip(" .,!?\"'“”")


def parse(message: str) -> list[Step]:
    """At most one step. The whole message must look like the command, so pasted text does not trigger one."""
    text = " ".join(message.split())
    low = _strip(text.casefold())
    if not low or len(low) > 200:
        return []

    def full(pattern: str) -> re.Match | None:
        return re.fullmatch(pattern, low)

    hours = rf"{_NUMBER} ?(?:hours?|hrs?|h|ghante)"
    planning = (
        rf"{_POLITE}(?:make a |make |banao )?plan(?: my| the)?(?: day| today)?(?: for)? {hours}(?: today)?",
        rf"{_POLITE}{hours}(?: ka| ki)? (?:plan|study plan)(?: bana(?:o| do| ?de)?)?",
    )
    for pattern in planning:
        if match := full(pattern):
            return [("plan.commit_today", {"free_hours": float(match[1])})]
    if full(r"(?:show |mera |my |today'?s |aaj ka )*plan(?: dikhao)?"):
        return [("plan.show", {})]
    if full(r"(?:start|shuru)(?: the| a| my)?(?: focus| study)?(?: timer| block)?(?: karo)?") or full(
        r"(?:focus |study )?timer (?:start|shuru|chalu)(?: karo)?"
    ):
        return [("timer.control", {"op": "start_focus"})]
    if full(r"(?:take a |start a |start )?break(?: lo| lena hai| time)?"):
        return [("timer.control", {"op": "start_break"})]
    for op, verbs in (("pause", "pause|roko"), ("resume", "resume"), ("stop", "stop|band")):
        if full(rf"(?:{verbs})(?: the)? timer|timer (?:{verbs})(?: karo)?"):
            return [("timer.control", {"op": op})]
    if full(r"status|(?:ab )?kya karu[nm]?|how am i doing") or full(
        r"what(?: should i (?:do|study))?(?: now| next| today)|what should i (?:do|study)"
    ):
        return [("app.status", {})]
    if full(r"(?:show |my )?(?:due|review)(?: cards?)?|revision"):
        return [("review.list", {})]
    if full(r"(?:show |my )?weak (?:subjects?|areas?)|kamzor subjects?"):
        return [("plan.weak_subjects", {})]
    if full(r"(?:show |latest |today'?s )?(?:headlines|news)"):
        return [("ca.headlines", {})]
    if match := full(r"(?:today is a |aaj )?bad day(?: mode)?(?: (on|off))?"):
        return [("guard.bad_day", {"active": match[1] != "off"})]
    if match := full(rf"(?:{_OPEN} )?(.+?)(?: screen)?(?: kholo| dikhao| pe chalo)?"):
        asked_to_open = low != match[1]
        for screen, names in SCREENS.items():
            if re.fullmatch(names, match[1]) and (asked_to_open or low == screen):
                return [("app.navigate", {"screen": screen})]
    if match := re.fullmatch(r"(?:search|find|dhundo)(?: for)? (.+)", low):
        return [("library.search", {"query": _strip(match[1])})]
    if match := re.fullmatch(r"ask (?:my |the )?books?:? (.+)", low):
        return [("library.ask", {"query": _strip(match[1])})]
    if match := re.fullmatch(r"pyqs?(?: on| about)? (.+)", low):
        return [("pyq.search", {"query": _strip(match[1])})]
    if match := re.fullmatch(rf"{_OPEN} (.+?)(?: (?:at |on )?page (\d{{1,5}}))?", low):
        args: dict = {"title": _strip(match[1])}
        if match[2]:
            args["page"] = int(match[2])
        if len(args["title"]) >= 2:
            return [("library.open", args)]
    return []
