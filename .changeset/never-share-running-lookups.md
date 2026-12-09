---
'@ixo/ucan': patch
'@ixo/oracle-runtime-workers': patch
---

Never share a running lookup between requests. On Cloudflare Workers a request cannot wait on a promise another request started: once that request ends, the waiting one fails with "This promise was created by a request that has since ended, so it can never settle" (workerd since v1.20261113.1), and the shared entry's cleanup never runs, so every later request on the isolate failed the same way. Each request now runs its own lookup when the cache misses, and only the finished answer is shared through the cache: the did:web / did:ixo resolution cache (`cacheTtlMs`) in `@ixo/ucan`, and in the runtime the shell's UCAN invocation and delegation verification (`x-ucan-delegation` and `x-ucan-billing-delegation`), the channel key lookups, the OpenRouter `/models` listing and the Auth Hub outcome-callback key read (its once-a-minute read limit now counts from a finished read).
