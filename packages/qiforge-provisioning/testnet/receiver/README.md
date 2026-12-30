# Isolated Pandora receiver check

This temporary Worker contains a fixed Cold Chain fixture, an independent receiving ledger and simulated provider adapters. Its only network read is the Pandora status endpoint. It has no wallet, real provider write bindings or account recovery data. Test signatures come from an ephemeral local key. Never configure a real wallet here.

Run `pnpm check:scoped` from the provisioning package for the two-Worker test with mocked RPC. For an isolated hosted check, use a new Worker name in this Wrangler config and the corresponding HTTPS endpoint in scripts/scoped-preview.mjs. Verify the name is unused. Generate a disposable Ed25519 pair locally and store the private JWK in a private temporary file. Deploy with only the public JWK x coordinate as TEST_KEY and an absolute Unix timestamp in seconds as UNTIL for the short test window. No requests are accepted without both values.

Use `node scripts/scoped-preview.mjs --pandora /private/path/to/temporary.jwk --check` for automation. Omit `--check` to open a loopback owner preview. The client checks that an altered request fails, each signed batch returns the exact simulated receipt digests and replay is rejected. The receiver deletes state by alarm after expiry. Remove the temporary private file and retire the isolated Worker after testing. The local simulator itself must never be deployed.
