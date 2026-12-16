---
'@ixo/oracles-chain-client': patch
'@ixo/oracles-client-sdk': patch
'@ixo/oracle-runtime-workers': patch
---

Fewer bytes and round trips for browser clients. `@ixo/oracles-chain-client` adds the `GetEntityByIdLean` query (`id`, `service`, `linkedResource`), used by the settings-resource lookup (authz config, pricing, agent card); `@ixo/oracles-client-sdk`'s `useOraclesConfig` reads the oracle's services with it instead of the full entity document. `Entities.getEntityById` and `GetEntityById` are unchanged. The Workers shell answers CORS preflights with `Access-Control-Max-Age: 7200`, and `GET /models` is sent with `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.
