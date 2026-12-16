---
'@ixo/ixo-transaction': minor
---

A codec module that fails to load (in a browser: its chunk failed to download) now stops the request before the wallet is called with `CodecLoadError` (exported from `@ixo/ixo-transaction/react`, message `CODEC_LOAD_ERROR_MESSAGE`: nothing was signed, reload and try again) instead of the bundler's raw error text. A later request loads the module again.
