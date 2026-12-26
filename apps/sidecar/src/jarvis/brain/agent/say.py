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
    "comeback.text": {
        "hinglish": "Wapas aa gaye, achha laga. Pichhla hisaab chhodiye. Aaj bas ek chhota block kaafi hai.",
        "en": "Good to have you back. Leave the past days. One short block is enough for today.",
    },
    "comeback.why": {
        "hinglish": "Aap kuch din baad padhne aaye hain.",
        "en": "You are back to study after some days.",
    },
    "comeback.start": {"hinglish": "{minutes} minute shuru karein", "en": "Start {minutes} minutes"},
    "comeback.light": {"hinglish": "Aaj halka din rakhein", "en": "Keep today light"},
    "next.study": {
        "hinglish": "Abhi ka ek kaam: {topic}, {minutes} minute.",
        "en": "One thing now: {topic}, {minutes} minutes.",
    },
    "next.topic": {"hinglish": "Abhi ka ek kaam: {topic}.", "en": "One thing now: {topic}."},
    "next.review": {
        "hinglish": "Abhi ka ek kaam: {cards} revision card.",
        "en": "One thing now: {cards} review cards.",
    },
    "next.why_plan": {
        "hinglish": "Aapke aaj ke plan mein ye agla hai.",
        "en": "It is next in your plan for today.",
    },
    "next.why_risk": {
        "hinglish": "Iske {count} card bhoolne ke kareeb hain.",
        "en": "{count} of its cards are close to being forgotten.",
    },
    "next.why_time": {
        "hinglish": "PYQ mein iska hissa zyada hai, aur is mahine isko samay kam mila.",
        "en": "It has a larger share in past papers and got little time this month.",
    },
    "next.why_news": {
        "hinglish": "Ye news mein hai, par iski basic padhai abhi kam hui hai.",
        "en": "It is in the news, but its basic reading is still thin.",
    },
    "next.book": {"hinglish": "Kitab kholein, page {page}", "en": "Open the book, page {page}"},
    "next.focus": {"hinglish": "Focus shuru karein", "en": "Start focus"},
    "next.other": {"hinglish": "Doosra kaam do", "en": "Give me another"},
    "sure.text": {
        "hinglish": "{count} sawaal phir se dekhne laayak hain. Inme aap pakka the, par jawab alag nikla.",
        "en": "{count} questions deserve a second look. You were sure of them, but the answer was another.",
    },
    "sure.why": {
        "hinglish": "Pakke yakeen wali galti theek ho jaye to sabse achhi yaad rehti hai.",
        "en": "A mistake made while sure is remembered best once it is corrected.",
    },
    "sure.open": {"hinglish": "Phir se try karein", "en": "Try them again"},
    "mock.topics": {
        "hinglish": "Mock poora hua. Score ko abhi rehne dijiye. Pehle ye dekh lein: {topics}.",
        "en": "The mock is done. Leave the score for now. Look at these first: {topics}.",
    },
    "mock.text": {
        "hinglish": "Mock poora hua. Score ko abhi rehne dijiye. Pehle galat gaye topic dekh lein.",
        "en": "The mock is done. Leave the score for now. Look at the topics that went wrong first.",
    },
    "mock.why": {
        "hinglish": "Aapne abhi ek mock khatam kiya hai.",
        "en": "You have just finished a mock.",
    },
    "mock.open": {"hinglish": "Topic dekhein", "en": "See the topics"},
    "exam.confirm": {
        "hinglish": "UPSC {year} ka form {date} se khulega. Tareekhein ek baar dekh kar confirm kar lijiye, "
        "phir yaad samay par milegi.",
        "en": "The UPSC {year} form opens on {date}. Check the dates once and confirm them, "
        "then the reminders come in time.",
    },
    "exam.confirm_why": {
        "hinglish": "UPSC ke apne calendar mein ye tareekhein hain, aapne abhi confirm nahi ki.",
        "en": "UPSC's own calendar has these dates and you have not confirmed them yet.",
    },
    "exam.see": {"hinglish": "Tareekhein dekhein", "en": "See the dates"},
    "exam.opens": {
        "hinglish": "UPSC {year} ka form khul gaya hai. Aakhri din {date} hai.",
        "en": "The UPSC {year} form is open. The last day is {date}.",
    },
    "exam.soon": {
        "hinglish": "UPSC {year} ka form bharne mein {days} din baaki hain. Aakhri din {date} hai.",
        "en": "{days} days are left to fill the UPSC {year} form. The last day is {date}.",
    },
    "exam.near": {
        "hinglish": "UPSC {year} ka form {date} ko band hoga. Aaj bhar dena sabse surakshit rahega.",
        "en": "The UPSC {year} form closes on {date}. Filling it today is the safest.",
    },
    "exam.last": {
        "hinglish": "Aaj UPSC {year} ka form bharne ka aakhri din hai. Pehle ye, phir padhai.",
        "en": "Today is the last day to fill the UPSC {year} form. This first, then study.",
    },
    "exam.done": {"hinglish": "Form bhar diya", "en": "I have filled it"},
    "exam.eve": {
        "hinglish": "Kal Prelims hai. Admit card, photo ID aur pen abhi ek jagah rakh lijiye, "
        "aur aaj jaldi so jaiye.",
        "en": "Prelims is tomorrow. Put your admit card, photo ID and pen together now, "
        "and sleep early tonight.",
    },
    "exam.after": {
        "hinglish": "Prelims ho gaya. Thoda aaram kar lijiye. Mains {date} se hai, {days} din baaki. "
        "Planner ki tareekh Mains par kar dun?",
        "en": "Prelims is done. Take some rest. Mains begins on {date}, {days} days away. "
        "Should the planner count down to Mains?",
    },
    "exam.to_mains": {"hinglish": "Haan, Mains par karo", "en": "Yes, count to Mains"},
    "exam.why": {
        "hinglish": "Ye tareekhein aapne Settings mein confirm ki hain.",
        "en": "You confirmed these dates in Settings.",
    },
}

TIP_LANGUAGE = {
    "hinglish": " Write in simple Hinglish (Hindi in Roman letters).",
    "en": " Write in simple English.",
}


def say(key: str, language: str, **values: object) -> str:
    return TEXTS[key][language].format(**values)
