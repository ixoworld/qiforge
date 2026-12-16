# @ixo/ixo-transaction

The runtime-neutral half of QiForge's IXO wallet-signing plugin: the IXO message
catalog (checked against `@ixo/impactxclient-sdk@3.2.0`), intent routing, strict
validation with the risk and mainnet gates, and the `sign_transaction` action
contract. The oracle side is `IxoTransactionPlugin` in
`@ixo/oracle-runtime-workers`; the Portal side is the hook below.

The root export depends on `zod` only and can neither sign nor broadcast.

## Entry points

`@ixo/ixo-transaction`:

- **Catalog** — `MESSAGE_CATALOG` (the entity, iid, claims, token and
  smart-account modules), `QUERY_ONLY_MODULES`, `DEFERRED_MODULES`,
  `findMessageByRoute`, `findMessageByTypeUrl`, `routeForMessageName`.
- **Intent routing** — `parseSlashCommand`, `classifyIntent`, `resolveIntent`.
- **Validation** — `validateMessage`, `validateTransactionDraft`,
  `describeValidationError`, and the strict Zod schemas for every message
  field (`TransactionDraftSchema`, `ITrxMsgSchema`, …).
- **The `sign_transaction` action contract** — `SIGN_TRANSACTION_ACTION_NAME`,
  `SignTransactionActionArgsSchema`, `SignTransactionActionResultSchema`,
  `buildSignTransactionActionArgs`, `normalizeWalletSignResult`,
  `signIxoTransactionWithWallet`, `ChainIdSchema`, `DEFAULT_CHAIN_IDS`.
- **Batches** — `TransactionBatchSchema`, `validateTransactionBatch`,
  `buildBatchSignTransactionActionArgs`, `BatchIntentSchema`,
  `MAX_BATCH_MESSAGES` (16): several catalogued messages signed in one wallet
  transaction (the POD Creator's create path). The args carry
  `intent.source: 'batch'`; risks are every message's, the level the
  highest. Conversational drafts stay one message.

`@ixo/ixo-transaction/react`: `useIxoTransactionSigningAction({ chainId })`,
plus `createSignTransactionHandler` and the proto-JSON helpers
(`toEncodeObject`, `encodeAuthorization`, `resolveProtoCodec`, all async) it
is built from. The codecs come from a generated typeUrl → loader registry
(`src/react/codecs.generated.ts`: every catalog message and allowlisted
authorization) that `import()`s only the SDK module of the message being
signed, so mounting the hook adds no SDK code to the page bundle; any other
`ixo.*` / `cosmos.*` / `cosmwasm.*` type is resolved by loading the SDK's full
namespaces on demand. After a catalog change run `pnpm codecs:generate`
(`tests/codec-registry.test.ts` fails while the registry is stale).

## 0.4.0: lazy codecs (breaking for direct users of the proto helpers)

**What changed.** Up to 0.3.x, `@ixo/ixo-transaction/react` imported the SDK's `ixo`, `cosmos` and `cosmwasm` namespaces when it loaded, and looked up codecs by walking them. Any page that mounted the signing hook therefore carried the whole SDK proto tree. In 0.4.0 the codecs come from a generated typeUrl → loader map (`src/react/codecs.generated.ts`). It `import()`s only the SDK module of the message being signed, at signing time. Types outside the catalog still resolve, by loading the full SDK namespaces on demand. If a codec module fails to load (e.g. a chunk download fails), the request stops before the wallet is called. It fails with `CodecLoadError`, whose message is `CODEC_LOAD_ERROR_MESSAGE`: nothing was signed, reload and try again.

**Who needs to change code.** Only code that calls `toEncodeObject`, `resolveProtoCodec` or `encodeAuthorization` directly: the three now return Promises. `useIxoTransactionSigningAction` and `createSignTransactionHandler` keep their API.

```ts
// 0.3.x
const encoded = messages.map(toEncodeObject);
const codec = resolveProtoCodec(typeUrl);
const any = encodeAuthorization(authorization);

// 0.4.0
const encoded = await Promise.all(messages.map(toEncodeObject));
const codec = await resolveProtoCodec(typeUrl);
const any = await encodeAuthorization(authorization);
```

Peer: `@ixo/impactxclient-sdk` `^3.2.0` (`package.json`).

**Regenerating the codec registry.** The registry is generated from the built catalog. Rerun it after any change to `MESSAGE_CATALOG` or to the allowlisted authorizations, and after an SDK update:

```bash
pnpm --filter @ixo/ixo-transaction codecs:generate              # builds, then writes src/react/codecs.generated.ts
node scripts/generate-codec-registry.mjs --check                 # from packages/ixo-transaction, after a build: fails if stale
```

The script finds the one SDK module that exports each message's codec, and fails if it finds none or several. `tests/codec-registry.test.ts` fails while the file is stale. It also checks that every entry resolves to the same codec object as the SDK namespaces and round-trips byte for byte.

## Portal

```tsx
import { useIxoTransactionSigningAction } from '@ixo/ixo-transaction/react';

function OracleChat({ walletChainId }: { walletChainId: string }) {
  // The chain id of the Portal's wallet, from the Portal's own wallet
  // configuration (OraclesProvider's wallet props carry none).
  useIxoTransactionSigningAction({ chainId: walletChainId });
  return <Chat />;
}
```

Mount it inside `OraclesProvider` (`@ixo/oracles-client-sdk` ≥ 1.5.0). It needs
`@ixo/impactxclient-sdk` 3.x and React as peers.

The hook registers the `sign_transaction` AG-UI action with
`exposeToAgent: false`, so the model never sees the raw wallet action and
reaches the wallet only through the validating plugin tools — the
ixo-transaction plugin's `sign_ixo_transaction` (one message) and the POD
Creator's `request_pod_signature` (a batch). The handler re-validates every
message against the catalog, refuses a request for another chain than
`chainId`, decodes the proto-JSON with the SDK's `fromJSON` and signs all the
messages in one `transactSignX` call.

## Tests

```bash
pnpm --filter @ixo/ixo-transaction test
```

Configuration, the tools, the signing outcomes and the full handler contract:
[`packages/oracle-runtime-workers/docs/ixo-transaction.md`](../oracle-runtime-workers/docs/ixo-transaction.md).
