---
'@ixo/oracle-runtime-workers': minor
---

Durable Object size points. With the new optional `DO_SIZE_ANALYTICS` binding (a Workers Analytics Engine dataset named `do_sizes_` + the script name with `-` as `_`), each `UserOracleDO` writes its own SQLite size (`ctx.storage.sql.databaseSize`) when ready, after writes to its working copy and on the owner-copy flush, at most once an hour per live instance unless it grew by 100 MB. The point carries the class name and the object id only (index `UserOracleDO`, blobs `size` / class / object id / `v1`, doubles bytes / 1), so a monitor can alert on the largest object against the 10 GB cap. The exported `DoSizeReporter` lets an oracle's own SQLite-backed Durable Object classes report through the same binding. Unbound: nothing is written. See docs/operations.md ("Durable Object size points") and docs/configuration.md.
