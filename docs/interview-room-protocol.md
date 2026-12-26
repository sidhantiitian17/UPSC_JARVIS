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
  "daf": {"name": "the owner's name, or empty"},
  "profile": [{"about": "hobbies", "line": "Chess"}],
  "board": [{"member": "chair", "plate": "Chairperson", "voice": "male"}],
  "rubric": {"scale": "0 to 100", "criteria": [{"id": "facts", "title": "Facts and examples", "looks_at": "..."}]},
  "rules": ["Ask one question at a time."]
}
```

`candidate` is always there. `"fake"` means that `profile` describes an invented person, which is what the app
sends until the owner ends the trial in its settings. `"own"` means the owner's own interview, with their profile
lines if they chose to send them. `daf.name` is the owner's real name in both cases, because the board calls them by it; it is `""` when the owner
wrote none. `topics` are always the owner's words. Keep both out of logs, tests and code. A trial server accepts only `"fake"`,
answers anything else with `422` and stores nothing of it.

The agent follows `rules` word for word. They also say how to speak: each member has their own voice, the change
is silent, a turn begins with the question itself, and nobody says a member number, a name, a role, a voice or a
stage direction aloud. The screen shows who is asking, from `set_current_speaker` alone.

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
- Before the first question the answer may be `404`. The app then shows the panel listening and asks again.

## `GET /app/result?interview_id=…`

```json
{
  "version": 1,
  "interview_id": "…",
  "transcript": [{"member": "chair", "question": "…", "answer": "…"}],
  "scorecard": {"criteria": [{"id": "facts", "score": 62, "comment": "…"}], "summary": "…"}
}
```

All four criteria once: `facts`, `balance`, `ethics`, `structure`, each from 0 to 100. At most 60 turns, 500
characters for a question, 6000 for an answer, 600 for a comment and 1500 for the summary. Unknown fields are
refused. The agent's tool `save_interview_result` takes this same body, with the `interview_id` of the setup. The app shows the scores as the agent's practice scores and treats every text as plain text.

## `DELETE /app/data?interview_id=…`

Removes setup, speaker and result. Answer: any `2xx`, also when there was nothing. Data nobody fetched should
also go by itself after a day.
