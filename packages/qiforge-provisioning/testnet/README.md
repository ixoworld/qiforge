# Studio consent acceptance on Pandora

This isolated Worker tests HTTPS handoff and browser review of a fixed, synthetic service offer at zero cost. It has no provider dispatch or signing interfaces. Deployment and acceptance are separate steps. Keep this host out of the published SDK.

## Test locally

Run `pnpm test` and `pnpm build` from the package directory. The host tests substitute in-memory storage, Auth Hub and Pandora fixtures. Use `wrangler deploy --dry-run --config testnet/wrangler.jsonc` to verify bundling. Preserve the `fetch_redirect_error` compatibility flag so workerd rejects outbound redirects as requested by the SDK.

## Configure a bounded test

- Register only `https://qiforge-studio-testnet.ixo-api.workers.dev/consent/callback` with testnet Auth Hub. Pin `STUDIO_ORIGIN` to `https://qiforge-studio-testnet.ixo-api.workers.dev`. Preview URLs and Worker observability are disabled. Confirm upstream request logging excludes query strings, handoff paths, headers and bodies.
- Bind `STUDIO_OWNER_DID` to the approved testnet owner with an active Pandora IID. Bind `STUDIO_TOKEN` to 32 random bytes encoded in lowercase hex. Keep both in Worker secrets. Never pass secrets on the command line.
- Inform the owner that testnet Auth Hub shares email with the backend. Studio discards it. Set `ALLOW_EMAIL_SCOPE=approved` only during the approved experiment. Without it the only public diagnostic is `GET /health`.
- A local review session expires within five minutes of handoff. The handler checks the current Pandora IID at review and approval, and when polling approved status. The Hub exchange gives no upstream logout signal. Remove the run to revoke it immediately. Never use this session for execution or as evidence of ongoing upstream login.

## Exercise a handoff

In a private QA process supply `STUDIO_ORIGIN` and `STUDIO_TOKEN` through the environment. Use `operator({origin,token})` from `operator.mjs` for in-memory automation. Alternatively, on Node.js 22 or newer, set `HANDOFF` to an unused absolute filename in a private directory outside the checkout.

```sh
node testnet/operator.mjs create "$HANDOFF"
node testnet/operator.mjs status "$HANDOFF"
node testnet/operator.mjs remove "$HANDOFF"
```

The create command writes a mode-0600 file with a one-use URL and run ID. Transfer the full URL privately to the test device using a QR code. Keep it out of logs, chat and browser traces. The one-use ticket follows the `#` in the URL. The server receives only a public landing path on GET, so a camera or browser preview leaves the run awaiting login.

1. Scan with the phone camera. Open the full link in a JavaScript-enabled browser. The page removes the fragment from browser history and keeps the ticket in memory. If the button is missing, reopen the full original link.
2. Tap **Continue to Auth Hub** in the same browser. This same-origin form POST consumes the ticket once. Keep the same browser open through sign-in and review. Reloading or reopening the original URL cannot recover a consumed ticket.
3. For the wrong-owner case, bind the test to QA Primary and sign in as QA Secondary. Confirm denial and that the review remains inaccessible. For the owner case, issue a fresh ticket for QA Primary. Check the zero-cost terms and verify the final decision by polling the run. A redirect alone does not confirm identity or approval.

The status command prints the decision and resumability flag only. The authenticated operator GET also reports `reason: "owner_mismatch"` only when a validated Hub identity differed from the expected owner. A generic denial provides no evidence of which account signed in. The diagnostic clears when the run resumes. Cancellation and denial can be resumed using the operator's `resume(runId)` method before the alarm deletes the record. The remove command deletes the hosted record. Discard the private file and disable the email gate after testing.

## Earlier browser preflight · 30 December 2026

This observation covers the previous GET-based version and predates the preview-safe landing page.

The [Auth Hub registry change](https://github.com/ixoworld/ixo-auth-hub/pull/214) matches the two rows verified in testnet D1. The public client lookup recognised only the exact callback among the three variants tested. A trailing slash and an added query were unregistered.

Terra verified distinct QA profiles in separate Portal sessions. A fresh Chromium 149 context at 390 × 844 then opened a private QA Secondary handoff on Worker version `f9c354dd-a13c-44fe-b276-db4855a31f99`. The 303 redirect used testnet Auth Hub, the registered callback, email scope, S256 and run-bound state. No verifier appeared in the redirect. The browser reached the hosted email prompt and stopped before submitting credentials. The operator observed `authenticating` and the consumed link failed on replay.

The run was removed and readback returned 404. Email access was disabled, both Worker secrets were removed and the callback returned 503 while health remained 200. A separate physical device, live callback exchange, owner decision and upstream session revocation remain unverified.
