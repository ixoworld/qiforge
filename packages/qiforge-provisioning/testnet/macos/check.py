"""Exercise the macOS viewer using only temporary synthetic handoffs."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid


def main(executable):
    run_id = str(uuid.uuid4())
    token = "A9_-e7" * 7 + "q"
    url = f"https://qiforge-studio-testnet.ixo-api.workers.dev/consent/start/{run_id}/#{token}"
    count = 0

    def check(path, expected=1):
        nonlocal count
        count += 1
        result = subprocess.run(
            [executable, "--check", str(path)], capture_output=True, timeout=30
        )
        if result.returncode != expected or token.encode() in result.stdout + result.stderr:
            raise RuntimeError(f"QR check {count} failed")

    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "fixture"

        def write(link):
            path.write_text(json.dumps({"runId": run_id, "url": link}))
            path.chmod(0o600)

        write(url)
        check(path, expected=0)
        path.chmod(0o644)
        check(path)
        path.chmod(0o600)
        os.utime(path, (time.time() - 302,) * 2)
        check(path)
        write(url)
        alias = Path(directory) / "alias"
        alias.symlink_to(path)
        check(alias)
        for invalid in (
            url.replace("#", ""),
            url.replace("/#", "#"),
            url.split("#")[0],
            url.replace("#", "%23"),
            url + "#more",
            url + "?x",
            url.replace("ixo-api", "example"),
            url.replace(run_id, str(uuid.uuid4())),
            url.replace("https", "http"),
            url + "\n",
        ):
            write(invalid)
            check(path)
        path.write_text("{")
        check(path)
        os.link(path, Path(directory) / "duplicate")
        write(url)
        check(path)

    print(f"{count} headless QR checks passed")


if __name__ == "__main__":
    main(sys.argv[1])
