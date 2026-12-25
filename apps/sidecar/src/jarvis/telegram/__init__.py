"""The owner's own Telegram account as a source of study files (specs/telegram-library.feature).

`port.py` is the only code that talks to Telegram, `judge.py` decides what is shown, `store.py` keeps it and
`service.py` ties them together. Nothing here can join a channel, post, or read protected content.

The Telegram *bot* (phone nudges, M13.8) lives in the main process and is not used here: a bot token cannot
search public channels. It can read `GET /telegram/inbox` to say how many files wait."""
