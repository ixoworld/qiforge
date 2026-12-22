---
'@ixo/oracle-runtime-workers': minor
---

Suggest the person's next message. With `NEXT_PROMPT_SUGGESTIONS=on` (default `off`) the small `routing` model writes one after each Portal reply, read with `GET /sessions/:id/next-prompt`, and one for a new chat from the person's memory and recent chats, read with `GET /next-prompt`. The calls are metered with the purpose `next-prompt`.
