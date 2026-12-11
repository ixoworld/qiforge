# Portal wallet Flow catalog

The Workers runtime pins the editor to Portal commit
`a807bfc96a355fe6e9b9134a19f340a1cea9b205`, the source in
[Portal PR #2016](https://github.com/ixoworld/ixo-portal/pull/2016). The exact git
source is permitted to prepare its built package in `pnpm-workspace.yaml`.
The reviewed editor is 7.26.0: registry `6.32.0-topic-actions.3`, 163 actions,
manifest `sha256:7e40a2c46e437b229ee5b38ae780913219a6f71bdeb036bd47fed05511ef46a3`.
The deprecated Node runtime keeps the base dependency and implementation.
BlockNote's server utility and Yjs are aligned with that editor. Replace the git
pin with the published editor version after its ordinary release; do not use a
floating branch or silently substitute a sibling installation.

Discovery derives category tags from canonical action names and fallback summary,
inputs and outputs from the registry. Hand-authored semantic integration metadata
remains useful, but a missing overlay no longer makes an action undiscoverable.
`list_actions` returns the installed registry version and manifest digest, so a
live test can identify the exact catalog contract. `describe_action` reports host service prerequisites and execution owner. Those
fields describe a contract, not verified live provider availability.

The old editor's `qi/payment.execute` action is absent from the current Portal
baseline. It operated payment-worklist rows. It is not a direct bank transfer,
and existing Flows using it must not be silently migrated. New direct transfers
use `qi/wallet.fund` with an explicit recipient, denom, exact base amount, and
optional authorized source; `qi/wallet.balance` provides read-only observations.
The human runs and signs in Portal. Balance lookup grants no spending authority.

The full action/Portal handler inventory, provider gaps and testnet checklist are
in `docs/audits/flow-action-catalog.md` in the Portal PR. Companion must pin the
matching QiForge revision before end-to-end testing. No package version or green
build establishes authenticated Topic binding, signing, broadcast, or receipt
acceptance; record those separately on testnet.

## Private editor access in CI

Portal disables deploy keys. CI needs `PORTAL_EDITOR_READ_TOKEN` in each consumer
repository's Actions secrets: a fine-grained token or approved GitHub App token
with Contents read access restricted to `ixoworld/ixo-portal`. It needs no write
or deploy authority. Do not copy a broad personal CLI token into CI.

The install step checks source access, masks the derived authorization value,
and passes a URL-scoped header through the process environment. It does not
persist credentials to git config, package files, or the lockfile. Missing access
fails before dependency preparation. Remove the consumer secret and revoke its
token to rotate access. QiForge and Companion should use separately scoped
credentials where the organization's token policy permits.
