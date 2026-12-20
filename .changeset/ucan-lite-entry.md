---
'@ixo/ucan': minor
---

New entry point `@ixo/ucan/lite`: create delegations and invocations without ucanto, for browser bundles. It has the same helpers as `@ixo/ucan/client` (`generateKeypair`, `parseSigner`, `signerFromMnemonic`, `createDelegation`, `createInvocation`, `serializeDelegation`, `serializeInvocation`, `parseDelegation`, `getDelegationCid`) and writes the same bytes for the same input (same UCAN block, CID and CAR archive; compared byte for byte in the tests, also against archives of the published 2.4.0), so validators accept its tokens unchanged. About 11 KB gzip bundled against about 39 KB for `@ixo/ucan/client`, and no Node `Buffer`. Ed25519 only; caveats and facts must be plain data; `createInvocation` returns the signed invocation directly; a parsed delegation's `issuer` and `audience` are DID strings; it never validates. See the README ("Small client").

`@ixo/ucan/client` now imports ucanto's Ed25519 module alone (`@ucanto/principal/ed25519`), so a bundle of the client no longer carries ucanto's RSA signer and verifier (about 2 KB gzip less). No behaviour change.

`@noble/ed25519` 1.7.5 is now a direct dependency: the version @ucanto/principal already installs, so no second copy.

The exported `VERSION` constant reports the package's real version again (it had stayed at `2.4.0`); the release step now keeps it equal to package.json.
