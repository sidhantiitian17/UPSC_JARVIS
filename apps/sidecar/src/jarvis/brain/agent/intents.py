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
    "“headlines”, “bad day”, “light theme”, “undo theme”, “status”."
)


_POLITE = r"(?:please |jarvis |aaj |mera |meri |my )*"


# Ordinary ways to ask for something to be shown: "what are my due cards", "show me my plan for today".
_ASK = (
    r"(?:(?:show|list|tell|give|read|get)(?: me)?|(?:let me|i want to) see|what(?:'s|s| is| are| all)?|which"
    r"|how many|do i have|are there|is there)"
)
_WHOSE = r"(?:(?:my|the|any|all|today'?s|current|latest|upcoming|mera|meri|mere|aaj (?:ka|ke|ki)) )*"
_REST = r"(?: (?:for|due|are|is|ready|left|there|do i have|i have|today|now|right now|aaj|batao|dikhao))*"
_MINUTES = r"(\d{1,3})[ -]?(?:minutes?|mins?|min|m)"


def _strip(words: str) -> str:
    return words.strip(" .,!?\"'“”")


def parse(message: str) -> list[Step]:
    """One step, or a timer stop and a new start. The whole message must look like the command, so pasted
    text does not trigger one."""
    text = " ".join(message.replace("’", "'").split())
    low = _strip(text.casefold())
    if not low or len(low) > 200:
        return []
    low = re.sub(r"^(?:(?:hey|hi|ok|okay|please|jarvis|can you|could you|will you),? )+", "", low)
    low = _strip(re.sub(r"(?:,? (?:please|for me|jarvis|thanks))+$", "", low))

    def full(pattern: str) -> re.Match | None:
        return re.fullmatch(pattern, low)

    def asks_for(things: str) -> re.Match | None:
        return full(rf"(?:{_ASK} )?{_WHOSE}(?:{things}){_REST}")

    if match := full(r"(?:stop|end)(?: the| my)? timer(?:,| and| then)+ (.+)"):
        after = parse(match[1])
        if [name for name, _ in after] == ["timer.control"] and after[0][1]["op"].startswith("start"):
            return [("timer.control", {"op": "stop"}), *after]
        return []

    hours = rf"{_NUMBER} ?(?:hours?|hrs?|h|ghante)"
    planning = (
        rf"{_POLITE}(?:make a |make |banao )?plan(?: my| the)?(?: day| today)?(?: for)? {hours}(?: today)?",
        rf"{_POLITE}{hours}(?: ka| ki)? (?:plan|study plan)(?: bana(?:o| do| ?de)?)?",
    )
    for pattern in planning:
        if match := full(pattern):
            return [("plan.commit_today", {"free_hours": float(match[1])})]
    if asks_for(r"(?:study |day )?(?:plan|schedule|timetable)"):
        return [("plan.show", {})]
    if full(r"(?:start|shuru)(?: the| a| my)?(?: focus| study)?(?: timer| block)?(?: karo)?") or full(
        r"(?:focus |study )?timer (?:start|shuru|chalu)(?: karo)?"
    ):
        return [("timer.control", {"op": "start_focus"})]
    for pattern in (
        rf"(?:(?:start|begin|set) )?(?:a |an |my )?{_MINUTES}(?: ka| ki)? "
        r"(?:(?:focus|study) )?(?:timer|block)(?: (?:start|shuru|chalu|laga)(?: ?karo| ?do)?)?",
        rf"(?:start|begin|set)(?: the| a| my)?(?: focus| study)?(?: timer| block)(?: for| of)? {_MINUTES}",
    ):
        if match := full(pattern):
            return [("timer.control", {"op": "start_focus", "minutes": int(match[1])})]
    if match := full(rf"(?:(?:take|start|give me) )?(?:a |an )?{_MINUTES}(?: ka)? break(?: lo| do)?") or full(
        rf"(?:(?:take|start) )?(?:a )?break (?:for |of )?{_MINUTES}"
    ):
        return [("timer.control", {"op": "start_break", "minutes": int(match[1])})]
    if full(r"(?:take a |start a |start )?break(?: lo| lena hai| time)?"):
        return [("timer.control", {"op": "start_break"})]
    for op, verbs in (("pause", "pause|roko"), ("resume", "resume"), ("stop", "stop|band")):
        if full(rf"(?:{verbs})(?: the| my)?(?: focus| break)? timer|timer (?:{verbs})(?: karo)?"):
            return [("timer.control", {"op": op})]
    if (
        full(r"status|(?:ab )?kya karu[nm]?|how am i doing(?: today)?")
        or full(
            r"(?:how (?:much|long)|what) (?:have i|did i|i have) (?:studied|study|done|do)"
            r"(?: so far)?(?: today)?"
        )
        or full(r"what(?: should i (?:do|study))?(?: now| next| today)|what should i (?:do|study)")
    ):
        return [("app.status", {})]
    if asks_for(
        r"(?:(?:due|review|revision|pending) )*(?:flash ?)?cards?(?: to review)?|due"
        r"|(?:due |pending )?reviews?|revision"
    ):
        return [("review.list", {})]
    if asks_for(r"(?:weak(?:est)?|kamzor) (?:subjects?|areas?|topics?)") or full(
        r"(?:where|(?:which|what) (?:subjects?|topics?|areas?)) am i weak(?:est)?(?: in)?"
    ):
        return [("plan.weak_subjects", {})]
    if asks_for(r"(?:news )?headlines|news"):
        return [("ca.headlines", {})]
    if full(rf"(?:show|list|what|which)(?: me| are)?(?: all)?(?: my| the)? books{_REST}(?: in my library)?"):
        return [("library.list", {})]
    if asks_for(r"mocks?|mock tests?"):
        return [("mock.list", {})]
    if match := full(
        r"(?:(?:use|switch to|change to|turn on|set|go) )?(?:the )?(light|dark)(?: (?:mode|theme|look))"
    ):
        return [("look.update", {"mode": match[1]})]
    if full(r"undo (?:the |my )?(?:last )?(?:theme|look)(?: change)?"):
        return [("look.undo", {})]
    if match := full(r"(?:today is a |aaj )?bad day(?: mode)?(?: (on|off))?"):
        return [("guard.bad_day", {"active": match[1] != "off"})]
    if match := full(rf"(?:{_OPEN} )?(?:(?:me|the|my) )*(.+?)(?: screen)?(?: kholo| dikhao| pe chalo)?"):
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
    if match := re.fullmatch(rf"{_OPEN} (?:(?:me|the|my) )*(.+?)(?: (?:at |on )?page (\d{{1,5}}))?", low):
        args: dict = {"title": _strip(match[1])}
        if match[2]:
            args["page"] = int(match[2])
        if len(args["title"]) >= 2:
            return [("library.open", args)]
    return []
