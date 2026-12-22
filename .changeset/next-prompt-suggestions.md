---
'@ixo/oracle-runtime-workers': minor
---

Suggest the person's next message. With `NEXT_PROMPT_SUGGESTIONS=on` (default `off`) the small `routing` model writes one after each Portal reply, read with `GET /sessions/:id/next-prompt`, and one for a new chat from the person's memory and recent chats, read with `GET /next-prompt`. The calls are metered with the purpose `next-prompt`: the one after a reply with its turn, the new-chat one as the person's own. The runtime drops a suggestion that carries a URL, an address, an identifier or invisible characters, keeps the new-chat suggestion in storage until the day, language or chat list changes, and answers null, never an error, when one cannot be written. Both routes have their own rate-limit budget (`suggest`).
