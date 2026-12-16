---
'@ixo/oracles-chain-client': patch
---

Use `@ixo/impactxclient-sdk@3.2.0` through exact-module imports instead of its root namespaces, so bundlers keep only the codecs the client uses and an app with SDK 3.2.0 holds one copy. `Authz` builds only the authz query module by default (`createRpc` + the authz `QueryClientImpl`; the full `QueryClient` is still accepted) and loads the full Msg registry only to decode an unknown authorization type.
