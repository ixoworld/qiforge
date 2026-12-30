# Browser review on Pandora

IXO-7296 implements an owner decision for a single immutable run. The cloud client receives a one-use handoff URL and a redacted status. An owner can open this link on a separate device. The browser uses the Studio HTTPS origin and shared testnet Auth Hub. Neither a laptop callback nor a signing key in the agent is needed.

## Integration boundary

1. Bind an authenticated agent and tenant to a unique run ID at the trusted service. Verify the agent identity, expected owner, domain role, audience and plan before calling `start`. Never accept those claims directly from an unauthenticated caller.
2. Allocate a dedicated Durable Object for that tenant and run. Route all browser paths to the same object, using a globally unique opaque run ID. The state prefix is a lookup hint only. Keep the object private and configure storage retention. Do not mix this object with other alarm users.
3. Supply the registered Studio origin, for example `https://studio.example.test`. Allowlist its exact `/consent/callback` at testnet Auth Hub. Pin the host and avoid request-derived return URLs. The callback is a GET. Route `/consent/start/:runId/:ticket`, `/consent/review/:runId` and static `/consent/result/*` to the handler too. Serve this surface top-level, outside an embedded frame.
4. Construct the handler inside a trusted server. Use an authenticated session broker to implement `sessionFor` and `active`. The broker must recheck the owner DID and account status against Pandora, scope the session to this run, and invalidate the handle on logout, account changes, revocation or expiry. Return a non-bearer lookup ID and a Unix expiry in seconds. A successful code exchange alone cannot establish ongoing session validity.

```ts
const auth = createAuthHubConsentAuth({
  allowEmailScope: true,
  sessionFor: (did) => broker.openVerifiedSession(runId, did),
  active: (session) => broker.checkCurrent(runId, session),
});
const consent = createStudioConsent({
  origin: approvedStudioOrigin,
  store: durableConsentStore(ctx.storage),
  auth,
});
```

5. Call `consent.start(plan, request, review)` only from the authenticated orchestrator. Deliver the URL privately to the owner without chat transcripts, analytics, link previews or automated prefetch. The first GET consumes the handoff. The request covers all selected action IDs in plan order, a fresh random nonce, a deadline within ten minutes and the exact sum of planned funding and maximum fees. Use the prepared execution schedule for review. Each entry commits the action ID, step, input digest and optional public details. The schedule may interleave actions. The orchestrator must derive it from verified inputs and include only whitelisted public fields. An omitted schedule is for preview only. The combined snapshot is limited to 110,000 UTF-8 bytes.
6. Serve `consent.fetch(request)` only for the browser routes. The callback requires the initiating device's secure cookie, PKCE S256 and one-use state. The server atomically reserves the exchange before contacting Auth Hub, then rotates the browser cookie and redirects to a clean review URL. Posting a decision requires the bound browser, same origin, a fresh session and a one-use form token. Cancel is resumable. A failed or interrupted exchange never yields approval.
7. Call `consent.status(runId)` from the Durable Object alarm and from authenticated status polling. It removes transient secrets on expiry and invalidation. The transactional adapter schedules an alarm for the earlier of session and handoff expiry. Never return raw records. Reissue a cancelled, denied or expired handoff using a fresh nonce and deadline. Changes to other inputs require a new run. An interrupted in-flight exchange can be restarted after expiry.
8. Require `await consent.approved(plan, request, review)` before each effect. This checks the exact saved fingerprint and current session. Separately require a valid provider grant or owner signature, atomic effect reservation, policy checks, receipt verification and cumulative spend enforcement. Approval itself does not authorise dispatch. The memory store supports tests only.

## Scope and deployment gates

At [Auth Hub 5b8b8def](https://github.com/ixoworld/ixo-auth-hub/blob/5b8b8def8ae7f4f583246863ada1868d69c7f834/ixo-auth-worker/src/lib/scopes.ts), blank scope requests the legacy full bundle. The legacy exchange has no dedicated identity-only scope. Its sole non-key choice is `email`. This implementation requires explicit opt-in to that disclosure. Inform owners that Auth Hub may return their email to the trusted backend. The adapter discards it immediately and rejects broadened scope or non-null signing fields. If disclosure is unacceptable, leave the adapter disabled until an identity-only broker is approved. Never request a full session as fallback.

The [existing exchange](https://github.com/ixoworld/ixo-auth-hub/blob/5b8b8def8ae7f4f583246863ada1868d69c7f834/ixo-auth-worker/src/routes/auth.ts#L4700-L4931) requires a back-channel GET with code, exact redirect URI and verifier. Disable URL and body logging at ingress, egress, proxies and tracing before deployment. Never log headers, form bodies, authentication errors, storage contents or private handoff URLs. The verifier stays on the trusted server. No signing credential is placed in browser history. Browser history can contain consumed one-use redirects. Disable caching and protect the store as sensitive operational data.

Run `vitest run test/consent.test.ts` in this package for simulated browser, server and storage checks. The fixture exchange, clock and broker are local doubles. Live cross-device acceptance requires the registered HTTPS client, a reviewed broker, deployed transactional storage, approved scope and two test users. No production endpoint or standing grant is included.
