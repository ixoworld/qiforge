---
'@ixo/common': patch
'@ixo/oracle-runtime-workers': patch
---

Require `@ixo/impactxclient-sdk` `^3.2.0` (tree-shakable namespaces; the version `@ixo/ixo-transaction` and `@ixo/oracles-chain-client` now need), so an oracle resolves one SDK copy. `@ixo/oracle-runtime-workers` also requires `@ixo/matrix-crdt` `^1.3.4` (side-effect-free build, WebRTC sync loaded on demand).
