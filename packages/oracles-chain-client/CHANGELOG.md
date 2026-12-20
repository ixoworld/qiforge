# @ixo/oracles-chain-client

## 2.2.1

### Patch Changes

- Updated dependencies [[`9f7f587`](https://github.com/ixoworld/qiforge/commit/9f7f5876bfa01423e277eef33d786b69c0a8fcbf)]:
  - @ixo/ucan@2.6.0

## 2.2.0

### Minor Changes

- [#602](https://github.com/ixoworld/qiforge/pull/602) [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `Authz` loads its default authz query client (`createRpc` + the authz `QueryClientImpl`, and with them `@cosmjs/tendermint-rpc`) on first use with `import()`, so a browser bundle that only imports `Authz` no longer carries the RPC client. Same endpoint, same timing (the client is still created when `Authz` is constructed).

  Requires `@ixo/impactxclient-sdk@3.2.0` (the tree-shakable SDK with the `queries/rpc` subpath); the published 3.1.0 does not have the subpaths this client imports.

### Patch Changes

- [#602](https://github.com/ixoworld/qiforge/pull/602) [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Use `@ixo/impactxclient-sdk@3.2.0` through exact-module imports instead of its root namespaces, so bundlers keep only the codecs the client uses and an app with SDK 3.2.0 holds one copy. `Authz` builds only the authz query module by default (`createRpc` + the authz `QueryClientImpl`; the full `QueryClient` is still accepted) and loads the full Msg registry only to decode an unknown authorization type.

- [#602](https://github.com/ixoworld/qiforge/pull/602) [`a25091f`](https://github.com/ixoworld/qiforge/commit/a25091f14fb1100ddfb53ac6d9c54f6fc95797a2) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Fewer bytes and round trips for browser clients. `@ixo/oracles-chain-client` adds the `GetEntityByIdLean` query (`id`, `service`, `linkedResource`), used by the settings-resource lookup (authz config, pricing, agent card); `@ixo/oracles-client-sdk`'s `useOraclesConfig` reads the oracle's services with it instead of the full entity document. `Entities.getEntityById` and `GetEntityById` are unchanged. The Workers shell answers CORS preflights with `Access-Control-Max-Age: 7200`, and `GET /models` is sent with `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.

## 2.1.7

### Patch Changes

- Updated dependencies [[`28b1a60`](https://github.com/ixoworld/qiforge/commit/28b1a6064439a56497ed9ec625f7c19fca4782e8)]:
  - @ixo/ucan@2.5.1

## 2.1.6

### Patch Changes

- Updated dependencies [[`4920117`](https://github.com/ixoworld/qiforge/commit/49201171f6580831c2fc4bf85ea67d58316eeb39)]:
  - @ixo/ucan@2.5.0

## 2.1.5

### Patch Changes

- [#498](https://github.com/ixoworld/qiforge/pull/498) [`1e0203e`](https://github.com/ixoworld/qiforge/commit/1e0203eb8fda7f17bf266a0e99c1f3a39326a783) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - Pick up `@ixo/ucan` 2.4.0, which refuses re-labelled UCANs. A UCAN archive's block CIDs are written by its sender and no signature covers them, so one signed invocation or delegation could be re-sent under another CID (a sha2-512 CID over the same bytes, its JWT form, a CBOR block with an empty nonce) and slip past a replay store or revocation check keyed on that CID. `validate()` and `validateDelegation()` now refuse with `INVALID_FORMAT` any archive whose UCANs do not sit under the CID derived from their signed form, and refuse JWT-form UCANs. The runtime's HTTP shell, the deposited-delegation check and the IXO Channels ingress all validate through the library, so they refuse such tokens too. These packages pinned `@ixo/ucan` 2.3.0 (directly, or through `@ixo/oracles-chain-client`); they now pin 2.4.0.

## 2.1.4

### Patch Changes

- [#442](https://github.com/ixoworld/qiforge/pull/442) [`e90df77`](https://github.com/ixoworld/qiforge/commit/e90df770503fe0a43be1e6897de2c70ed3f874cd) Thanks [@Michael-Ixo](https://github.com/Michael-Ixo)! - `fetchLinkedResourceDoc` sends the Matrix access token only for `/_matrix/client/v1/media/download/` on the caller's own homeserver, and follows no redirect with it. Any other `serviceEndpoint`, which an oracle's owner writes on chain, is fetched with no credential. `matrixHomeServer` may now be a URL as well as a bare host.

## 2.1.3

### Patch Changes

- Updated dependencies [[`77012a8`](https://github.com/ixoworld/qiforge/commit/77012a8ef4ba6f2c5b7403635a1e6d232510cc69)]:
  - @ixo/ucan@2.2.1

## 1.1.3

### Patch Changes

- [`c643779`](https://github.com/ixoworld/companion/commit/c6437794acd28c833074763449502daf61e40a4c) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - matrix fix

## 1.1.2

### Patch Changes

- [`b5799ee`](https://github.com/ixoworld/companion/commit/b5799ee19a0957ad38e2374ae18e11278295a1ab) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Fix testnet signed mnemonics

## 1.1.1

### Patch Changes

- [#84](https://github.com/ixoworld/companion/pull/84) [`3117e8d`](https://github.com/ixoworld/companion/commit/3117e8d2f753811511de4eda8e99b18c3888e083) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - update

## 1.1.0

### Minor Changes

- [#57](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/57) [`2a3bbd3`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/2a3bbd3267e1ce9a413eba4a30757e92ee8fa87b) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - # Live Agent: Ultra-Secure Voice & Video Calls

  This major release introduces **Live Agent Mode** - enabling real-time voice and video conversations with AI oracles through ultra-secure, end-to-end encrypted calls.

  ## ✨ Key Features
  - **Double Encryption Security**: Asymmetric key encryption + Matrix E2EE for maximum security
  - **Real-time Communication**: LiveKit integration for professional-grade WebRTC infrastructure
  - **Frontend-Controlled Keys**: True E2EE with user-generated encryption keys
  - **Zero-Trust Architecture**: Backend services cannot decrypt call content
  - **Per-Call Key Rotation**: Unique encryption keys for each call session

  ## 🏗️ New Components
  - `useLiveAgent` hook for voice chat integration
  - `useLiveKitAgent` for E2EE connection management
  - Complete call lifecycle with state validation
  - Enhanced Matrix integration for encrypted events

  ## 🛡️ Security Enhancements
  - ECIES-based encryption/decryption utilities
  - Cryptographically secure key generation
  - Live Agent authentication via API keys
  - Enhanced wallet generation with public key encoding

  ## 📡 New API Endpoints
  - `POST /calls/:callId/sync` - Sync call state from Matrix event
  - `GET /calls/:callId/key` - Get encrypted key for Live Agent
  - `PATCH /calls/:callId/update` - Update call status with validation
  - `GET /calls/session/:sessionId` - List user's call history

  ## ⚠️ Breaking Changes
  - **Backend only**: New environment variables required in your backend configuration:
    - `LIVE_AGENT_AUTH_API_KEY` - Authentication for Live Agent
    - `MEMORY_MCP_URL` - Memory management service URL
    - `MEMORY_MCP_API` - Memory management API endpoint
  - Updated dependencies for LiveKit and enhanced Matrix client

  ## 📚 Documentation
  - [Live Agent Architecture](./docs/architecture/calls.md) - Complete technical documentation
  - [Crypto Utilities](./packages/oracles-chain-client/docs/crypto.md) - Encryption implementation details

  This release represents a major milestone in secure, real-time AI communication, enabling truly private voice conversations with AI oracles through state-of-the-art encryption and professional-grade infrastructure.

## 1.0.15

### Patch Changes

- [`b723472`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/b72347286054e037436a8be3da3cf840f75223ca) Thanks [@yousefhany77](https://github.com/yousefhany77)! - fix bugs and some preformace updates

- [#53](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/53) [`0a4a5a8`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/0a4a5a84194acb851e3824e0b74eea54f60c8257) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Upgrade packages and publish events package and preformance upgrades

## 1.0.13

### Patch Changes

- [#44](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/44) [`2b93cf8`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/2b93cf8ef3839c36f03249b9392606211a22a0db) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - use matrix spaces and reduce using user mx token

## 1.0.12

### Patch Changes

- [#38](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/38) [`e4c8f86`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/e4c8f866f6a51716e0c2074c9fe54d76beb4e92f) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - refactor: update Authz and Payments classes to improve authorization handling and integrate new settings resource utility

## 1.0.11

### Patch Changes

- [#35](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/35) [`da24aae`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/da24aae97260c4fa186d3a2cc8f797c731d9cb98) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Fix for Using with FE React

## 1.0.10

### Patch Changes

- [#33](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/33) [`c56f5c0`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/c56f5c0aff5867e300a7008c480bd76abd68557e) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - fix make package public

## 1.0.9

### Patch Changes

- [#29](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/29) [`267de8c`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/267de8c8065387f69ae882920e101331fb93d2dd) Thanks [@youssefhany-ixo](https://github.com/youssefhany-ixo)! - Update interfacesand small fixes for FE clients

## 1.0.8

### Patch Changes

- [`edc19e3`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/edc19e39da21347af70f71432b297a6bfb135435) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.7

### Patch Changes

- [`bdff5e0`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/bdff5e0fdee1b52bbdd84f6c68d6cd6679b9c05d) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - Dockerfile

## 1.0.6

### Patch Changes

- [`6505d49`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/6505d4907e0a0f27656a72e5f334cfeba08a22b9) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.5

### Patch Changes

- [`c050676`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/c050676976a8f2bf90d9ecc55be115614639c253) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.4

### Patch Changes

- [`53d6155`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/53d61558d5054d74288b38d4af47a60d15a066a6) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.3

### Patch Changes

- [`b877474`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/b877474ee6d45e211212df15fbea337b338b8850) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.2

### Patch Changes

- [`26d8444`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/26d84448ac92b038df0330758f978d6be352b115) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - bump

## 1.0.1

### Patch Changes

- [#16](https://github.com/ixoworld/ixo-oracles-boilerplate/pull/16) [`745991a`](https://github.com/ixoworld/ixo-oracles-boilerplate/commit/745991a3fc7fb9ac640dc6fd2aad5a17781df9b7) Thanks [@LukePetzer-ixo](https://github.com/LukePetzer-ixo)! - Init
