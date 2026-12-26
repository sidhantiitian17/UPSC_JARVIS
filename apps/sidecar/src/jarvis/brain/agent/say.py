"""What the assistant says by itself, in the owner's language. Fixed text: no model writes any of it.

Hindi is not here yet; the Hindi lane adds a "hi" column and the choice in `store.Language`.
"""

from __future__ import annotations

TEXTS: dict[str, dict[str, str]] = {
    "close": {"hinglish": "Abhi nahi", "en": "Not now"},
    "break.text": {
        "hinglish": "Focus block poora hua. Agle block se pehle chhota break le lijiye.",
        "en": "Focus block finished. Take a short break before the next one.",
    },
    "break.why": {
        "hinglish": "Aapka focus timer abhi khatam hua hai.",
        "en": "Your focus timer has just ended.",
    },
    "break.start": {"hinglish": "Break shuru karein", "en": "Start break"},
    "gate.text": {
        "hinglish": "Ek recall gate baaki hai. Use paar karne par hi ye padhai ginti mein aayegi.",
        "en": "A recall gate is waiting. Your reading counts only after you pass it.",
    },
    "gate.why": {
        "hinglish": "Aapne padhai khatam ki, par uska recall abhi nahi hua.",
        "en": "You ended a study session whose recall is not done yet.",
    },
    "gate.open": {"hinglish": "Recall gate kholein", "en": "Open recall gate"},
    "plan.text": {
        "hinglish": "Aaj ka plan abhi nahi bana. {hours} ghante ka plan bana dun?",
        "en": "Today has no plan yet. I can make one for {hours} hours.",
    },
    "plan.why": {
        "hinglish": "{time} baj chuke hain aur aaj ka plan khaali hai.",
        "en": "It is past {time} and today's plan is empty.",
    },
    "plan.make": {"hinglish": "{hours} ghante ka plan banao", "en": "Plan {hours} hours"},
    "plan.self": {"hinglish": "Khud banana hai", "en": "Plan it myself"},
    "review.text": {
        "hinglish": "Revision ke liye {cards} card taiyaar hain.",
        "en": "{cards} review cards are ready.",
    },
    "review.one": {
        "hinglish": "Revision ke liye {cards} card taiyaar hai.",
        "en": "{cards} review card is ready.",
    },
    "review.why": {
        "hinglish": "In cards ko dohrane ka din aaj hai.",
        "en": "These cards are due today.",
    },
    "review.start": {"hinglish": "Revision shuru karein", "en": "Start review"},
    "evening.text": {
        "hinglish": "Aaj aapne {minutes} minute ki pakki padhai ki. "
        "Kal kis cheez se shuru karna hai, chun lijiye.",
        "en": "You studied {minutes} verified minutes today. Choose what tomorrow starts with.",
    },
    "evening.why": {
        "hinglish": "{time} baj chuke hain aur kal ka pehla kaam abhi tay nahi hai.",
        "en": "It is past {time} and tomorrow's first task is not chosen.",
    },
    "evening.set": {"hinglish": "Kal ka kaam chunein", "en": "Set tomorrow"},
}

TIP_LANGUAGE = {
    "hinglish": " Write in simple Hinglish (Hindi in Roman letters).",
    "en": " Write in simple English.",
}


def say(key: str, language: str, **values: object) -> str:
    return TEXTS[key][language].format(**values)
