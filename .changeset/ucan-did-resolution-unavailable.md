---
'@ixo/ucan': minor
---

Tell a DID lookup that could not be made apart from a DID that does not resolve. A resolver failure may now carry `unavailable: true` (new exported type `DIDKeyResolutionFailure`): the did:ixo and did:web resolvers set it when the lookup threw or timed out, the indexer answered an HTTP error or a GraphQL error (did:ixo), or the host answered 5xx or 429 (did:web); "not found", "no usable key" and another DID method stay definitive. `validateDelegation()` reports such a failure (and a custom resolver that throws) with the new error code `DID_RESOLUTION_UNAVAILABLE` instead of `INVALID_SIGNATURE` / `INVALID_FORMAT`, so a service can answer "try again" instead of blaming the token. `validate()` (invocations, through ucanto's `claim()`) is unchanged.
