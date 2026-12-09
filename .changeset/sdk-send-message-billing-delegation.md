---
'@ixo/oracles-client-sdk': minor
---

`sendMessage` takes an optional fourth argument, `{ billingDelegation }`: a UCAN delegation sent as `x-ucan-billing-delegation` on that message's POST only (never on re-joins or other messages), naming who pays for the turn. An oracle's `400 billing_delegation_invalid` rejects the send at once with that `RequestError`, without renewing credentials; its `503 billing_delegation_unavailable` (`retryable: true`, `details.retryAfterSeconds`) rejects it the same way, as any retryable 503, and the message can be sent again after the delay. Existing calls are unchanged.
