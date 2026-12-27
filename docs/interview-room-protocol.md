# Interview room: what the app asks of the server

The interview is a phone call with the owner's agent. The agent talks to a small server through MCP tools; the
app talks to the same server through the four requests below. This page is the contract between the two sides.
Version 1, 2026-12-26. Test data must be invented until the owner allows more.

| Agent's tool (MCP) | App's request | Meaning |
|---|---|---|
| `get_interview_setup` | `PUT /app/setup` | The app writes the setup, the agent reads it |
| `set_current_speaker(member, question)` | `GET /app/now` | The agent calls it just before each question, the app reads it every second |
| `save_interview_result` | `GET /app/result` | The agent writes the result once, the app reads it |
| | `DELETE /app/data` | The app removes everything of this interview |

Every request carries `Authorization: Bearer <code>`. The code is made by the server for one owner and is
entered in the app by that owner. Answers are JSON, at most 300 KB. The app follows no redirect. `404` means
"not there yet", `401` or `403` a wrong code.

The four requests start at the server's own address, without the `/mcp` of the agent's tools. The app drops that
ending when the owner enters it. The code must belong to the same owner as the one in the agent's connector, because
the server keeps each owner's interview apart by it.

## `PUT /app/setup`

```json
{
  "version": 1,
  "interview_id": "32 hex digits",
  "language": "follow | english | hindi | hinglish",
  "style": "board | friendly | stern",
  "minutes": 20,
  "topics": ["Panchayati Raj"],
  "candidate": "fake | own",
  "daf": {"name": "Asha Example", "home_state": "Bihar", "hobbies": ["Chess"]},
  "syllabus_coverage": {"overall_coverage_pct": 45, "source": "app_tracker", "subjects": [
    {"subject": "Polity", "coverage_pct": 60, "covered_topics": ["Parliament", "Judiciary: Appointments"],
     "last_revised": "2026-12-20", "revisions": 2}]},
  "preparation_level": {"level": "developing", "basis": {"coverage_pct": 45, "revision_score_pct": 40,
    "mock_score_pct": null, "mocks_taken": 0}},
  "profile": [{"about": "cadres", "line": "Kerala"}],
  "board": [{"member": "chair", "plate": "Chairperson", "voice": "male"}],
  "rubric": {"scale": "0 to 100", "criteria": [{"id": "facts", "title": "Facts and examples", "looks_at": "..."}]},
  "rules": ["Ask one question at a time."]
}
```

`candidate` is always there. `"fake"` marks a trial, which is what the app sends until the owner ends it in the
settings: the DAF, the study record and the level are invented, and only `daf.name` and `topics` are the owner's.
`"own"` means the owner's own interview. A trial server accepts only `"fake"`, answers anything else with `422` and
stores nothing of it. The app never switches between the two while an interview is on the server: the owner deletes
it first. Keep the name and the DAF out of logs, tests and code.

`daf` holds only the fields the owner filled, and is missing when there is none:

| Field | Type |
|---|---|
| `name`, `home_state`, `home_district`, `optional_subject` | text, up to 80 characters |
| `education` | up to 9 of `{"degree": text}`, one line each as the owner wrote it |
| `work_experience` | up to 8 of `{"role": text}`, one line each as the owner wrote it |
| `hobbies`, `achievements`, `service_preference` | up to 8 texts of 100, 160 and 50 characters, first choice first |
| `previous_attempts` | 0 to 10 |
| `motivation` | text, up to 1000 characters |

There is no field for a date of birth, address, phone, email, roll number or category. `profile` holds the lines
that `daf` has no field for, which are the cadre preferences.

`syllabus_coverage` and `preparation_level` are missing when the owner keeps their study record on the PC, and while
nothing is counted yet. Without them ask from the DAF and the topics alone, and never read it as "not prepared".
A part of the syllabus counts when a reading of it passed its recall check. At most 60 subjects, each name once,
with at most 100 lines of 200 characters in `covered_topics`. A line is a topic whose parts all count, or
`topic: part; part` for some of its parts, or `topic (read in part)` for a heading that was read as a whole. Such a
heading counts for no part, so `syllabus_coverage` can come with 0% and without a level. `revisions` counts the days
on which a due revision was done.

The level comes from one formula, which the app computes and the server only checks for its shape:

1. Score: the mean of coverage (weight 50), revision (25) and interview practice (25). A part that is `null` is
   left out and the other weights share its place.
2. Level: `foundation` below 35, `developing` from 35, `advanced` from 60, `board-ready` from 80.
3. Caps: below 25% covered at most `foundation`, below 50% `developing`, below 75% `advanced`. `board-ready` also
   needs a practice score of 60.

`revision_score_pct` is the share of covered topics revised in the last 45 days, out of those whose first revision
was due. `mock_score_pct` is the mean of the last five interviews saved in the app, trials left out.

The agent follows `rules` word for word. They also say how to speak: each member has their own voice, the change
is silent, a turn begins with the question itself, and nobody says a member number, a name, a role, a voice or a
stage direction aloud. The screen shows who is asking, from `set_current_speaker` alone.

`language` alone does not say how to speak it, so the app also puts it in `rules`: `hinglish` is Hindi in Roman
letters mixed naturally with English terms (technical terms stay English), greeting included, and the
`set_current_speaker` question is written the same way so the lips follow it; `hindi` is spoken Hindi with the
question in Devanagari; `english` is English only; `follow` matches the candidate turn by turn, Hinglish when
they mix. Mixing Hindi and English is never scored down.

Answer: any `2xx`. A new setup replaces the old one and removes the old speaker and result. Without an id,
`get_interview_setup` returns the newest setup that waits for the same owner, so the agent needs no id by voice.

## `GET /app/now?interview_id=…`

```json
{"interview_id": "…", "seq": 7, "member": "w1", "question": "Why is the Gram Sabha weak?", "age_ms": 420, "over": false}
```

- `seq` grows with each call of `set_current_speaker`. `member` is one of the board's ids, or `null` while the
  candidate answers. `question` holds at most 600 characters.
- `age_ms` is the time since the tool was called, measured by the server, because two clocks never agree.
- `over` turns true when the result was saved.
- The app cannot hear the phone. It moves the member's lips from the signal on for as long as the words of `question`
  take, at least 4 seconds, and 3 seconds more because the voice starts after the signal. A signal with `member: null`
  ends that at once. So send it when the candidate starts to answer, and put a greeting into `question` as well.
- Before the first question the answer may be `404`. The app then shows the panel listening and asks again.

## `GET /app/result?interview_id=…`

```json
{
  "version": 1,
  "interview_id": "…",
  "transcript": [{"member": "chair", "question": "…", "answer": "…"}],
  "scorecard": {"criteria": [{"id": "facts", "score": 62, "comment": "…"}], "summary": "…"},
  "assessment": {"assessed_preparation_level": "developing", "coverage_gaps": ["…"], "strong_areas": ["…"], "note": "…"}
}
```

All four criteria once: `facts`, `balance`, `ethics`, `structure`, each from 0 to 100. At most 60 turns, 500
characters for a question, 6000 for an answer, 600 for a comment and 1500 for the summary. Unknown fields are
refused. The app rounds a score like 62.5 and names an empty question as not noted, because a result is written only
once and a refusal would lose the interview. The agent's tool `save_interview_result` takes this same body, with the `interview_id` of the setup.

`assessment` says how prepared the answers showed the owner to be: one of the four levels, at most 20 gaps and 20
strong areas of 300 characters, and an optional note of 600. A gap or a strong area is a text, or an object of texts
with `subject` or `topic` and optionally `severity` and `next_step`, which the app shows as one line. The server asks for it when the setup had a
`preparation_level`; the app also takes a result without it. The app shows the scores as the agent's practice scores and treats every text as plain text.

## `DELETE /app/data?interview_id=…`

Removes setup, speaker and result. Answer: any `2xx`, also when there was nothing. Data nobody fetched should
also go by itself after a day.
