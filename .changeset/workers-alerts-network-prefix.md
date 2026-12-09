---
'@ixo/oracle-runtime-workers': patch
---

Every runtime Slack alert (the storage watermark and both old-history alerts) now starts with the oracle's network in brackets, e.g. `[testnet] :warning: *Oracle user storage crossed 1 GB*`, so one Slack channel can take the alerts of every network. The old-history alerts drop their trailing `(network)`. With `NETWORK` unset an alert names no network, and the old-history recovery record stores `network: null` instead of the `devnet` VFS fallback.
