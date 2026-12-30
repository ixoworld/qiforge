# Optional macOS handoff viewer

From this directory, build with the macOS Swift toolchain. The Python 3 smoke test verifies an in-memory QR round trip and rejects malformed, expired and insecure synthetic files without opening a window.

```sh
viewer="$(mktemp -d)/studio-qr"
swiftc StudioQR.swift -o "$viewer"
python3 check.py "$viewer"
```

Create a fresh [private operator handoff](../README.md) outside the checkout. In the same shell, run `"$viewer" "$HANDOFF"` with the path to the mode-0600 file. Use the phone camera, open the link in the browser and tap **Continue to Auth Hub**. The countdown estimates expiry from the file modification time. The server enforces the actual deadline.

Keep the QR off recordings and shared screens. **Copy private link** uses the system clipboard and may sync to other devices. The viewer clears the unchanged local clipboard after 60 seconds or on normal exit. Close the window and remove the private handoff file after the test.
