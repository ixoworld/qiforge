---
'@ixo/oracle-runtime-workers': minor
---

Serve the Asks skills and their reference files from one reviewed release per network (`asks` on mainnet, `asks-testnet` on testnet and devnet), bundled with the runtime; a read never waits on the network. In the background, once per isolate, the bundle is compared with the hosted Asks connector's manifest, and a difference or a check that could not be completed is logged as one `[asks]` warning. Registry capsule results carry a `skillUri` when the external skills plugin would show it, and `capsuleSkillConnection` is exported as an optional, not yet enabled building block for owner-authorized capsule manifests; native CID execution is unchanged.
