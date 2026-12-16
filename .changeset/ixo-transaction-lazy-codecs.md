---
'@ixo/ixo-transaction': minor
---

`@ixo/ixo-transaction/react` no longer imports the SDK's `ixo`, `cosmos` and `cosmwasm` namespaces. A generated typeUrl → codec registry (`src/react/codecs.generated.ts`, `pnpm codecs:generate`) loads only the SDK module of the message being signed, through `import()`, so a bundle that mounts the signing hook carries no SDK code; a type outside the catalog still resolves by loading the full namespaces lazily. Breaking: `toEncodeObject`, `resolveProtoCodec` and `encodeAuthorization` now return Promises.
