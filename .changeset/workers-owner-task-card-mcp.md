---
'@ixo/oracle-runtime-workers': minor
---

Expose an opt-in MCP tool for reading the signed caller's task card through the Workers oracle's native owner and session checks: `createOracleWorker({ taskCardMcp: publishTaskCardMcp({ origins }) })` with `ACTION_INTERACTIONS_ENABLED=true` serves `get_task_card` at `POST /action-interactions/mcp`. A read that fails comes back as a fixed tool error with its code and request id and is logged, as are the MCP SDK's own refusals; the option without the flag logs a warning.
