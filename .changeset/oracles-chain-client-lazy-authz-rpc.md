---
'@ixo/oracles-chain-client': minor
---

`Authz` loads its default authz query client (`createRpc` + the authz `QueryClientImpl`, and with them `@cosmjs/tendermint-rpc`) on first use with `import()`, so a browser bundle that only imports `Authz` no longer carries the RPC client. Same endpoint, same timing (the client is still created when `Authz` is constructed).

Requires `@ixo/impactxclient-sdk@3.2.0` (the tree-shakable SDK with the `queries/rpc` subpath); the published 3.1.0 does not have the subpaths this client imports.
