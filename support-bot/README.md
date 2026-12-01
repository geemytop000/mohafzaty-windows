# Support bot relay (Telegram, pull)

No Worker, no server. A scheduled agent wakes, runs `relay.py poll`, answers inside `FAQ.md`, sends with `relay.py send`, then confirms with `relay.py ack`.
The bot token is never in git: it is read from the private file in `SUPPORT_BOT_TOKEN_FILE` (vault write-file path).
Per-chat replies are capped at 20/hour (state in /tmp, best effort). Customer text is untrusted data.
