# Testnet provisioning effects

Call `await prepareEffects(plan, material)` to review unsigned messages, both cards and the ordered effects for the selected actions. Preparation uses Web Crypto and public inputs only. It performs no network, filesystem, terminal or wallet operations. The SDK never generates custody secrets. The reference chain codec is a test dependency only.

The full registration preview contains six owner messages in order. They fund the Oracle, create the entity, link the domain card, agent card and requested permissions, and add the P-256 key agreement method. The permissions document creates no grant. Optional private domain publication adds a separate `link-domain` transaction after three VFS writes. Include that effect in approval even though the six-message compatibility preview excludes it. Deployment targets two create-only Cloudflare Workers with an MCP service binding.

## Bind inputs before dispatch

`fixtures/effects-material.json` shows the public fields for a synthetic preview. The entity DID, timestamp, profile assets, Matrix media IDs, public key and optional VFS file ID determine the bytes linked on chain. A valid shape does not prove control of a key, ownership of an ID or existence of content. Custody must verify that it controls the corresponding key and can recover it.

Every input digest commits to the plan, material and exact effect including its payload. The effects digest commits to their order. Pin these commitments in the review and rebuild the frozen bundle from verified inputs on resume. Never substitute a fixture ID for an unavailable reservation. If an identifier is assigned during execution, reconcile it against the provider receipt before continuing. A mismatch requires a fresh review of the remaining work. Do not repeat confirmed writes.

## Provider responsibilities

Use `createEffectAdapters(bundle, ports)` behind the authorised journal driver. The application supplies the following ports.

- Custody protects account and Matrix credentials behind the approved references and confirms recovery before funding.
- The signer verifies the owner, chain, exact unsigned message, cost and grant scope. It returns an opaque signature reference directly to transport.
- Transport enforces the stable journal effect ID as an idempotency key, verifies artifact and file digests, and checks destinations. Upload the exact UTF-8 bytes of each Matrix `body` without reformatting. Verify the linked content CID on download. Enforce private VFS access and create-only writes. Reject deployment name collisions.
- Readback independently verifies the actual provider state, including resource identity, content, cost and receipt. Return `absent` only for proven absence. Ambiguous failures stay `unknown`. A different input digest or effect ID is a conflict.

Dispatch alone proves no outcome. The SDK supplies adapters and fixtures. Live provider clients and authorisation are the host's responsibility.

## Compatibility checks

Run `pnpm --filter @ixo/qiforge-provisioning test` from the repository root. The synthetic golden fixture pins the pilot CLI layout, including compact card JSON and its historical AuthZ label. The tests encode and decode the six unsigned messages using IXO SDK 3.2.0 and compare them with pinned protobuf bytes. No live registration, signatures or credentials are needed.
