"""Prove native queue submission and media dimensions in an isolated test host."""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
IPP_SPEC = spec_from_file_location("orbit_ap02_ipp", HERE / "virtual-ipp.py")
IPP = module_from_spec(IPP_SPEC)
IPP_SPEC.loader.exec_module(IPP)
# The two dimensions are in the same order as in virtual_queue.rs.
DOCUMENTS = [(210, 297, b"TESTDOKUMENT - UNGUELTIG"), (100, 150, b"TESTETIKETT - UNGUELTIG")]


def command(argv, env, timeout=90, check=True):
    return subprocess.run(argv, cwd=REPO, env=env, timeout=timeout, check=check)


def windows_queue(script, env, check=True):
    command(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], env, 45, check)


def setup_queue(name, uri, env):
    if sys.platform == "win32":
        windows_queue(
            "$ErrorActionPreference = 'Stop'; "
            "if ((Get-Service Spooler).Status -ne 'Running') { Start-Service Spooler }; "
            "Add-Printer -Name $env:ORBIT_AP02_TEST_QUEUE -IppURL $env:ORBIT_AP02_TEST_URI",
            env,
        )
    else:
        command(["lpadmin", "-p", name, "-E", "-v", uri, "-m", "everywhere"], env)


def remove_queue(name, env):
    if sys.platform == "win32":
        windows_queue(
            "Get-Printer -Name $env:ORBIT_AP02_TEST_QUEUE -ErrorAction SilentlyContinue | Remove-Printer",
            env,
            check=False,
        )
    else:
        command(["lpadmin", "-x", name], env, check=False)


def verify_capture(output):
    for index, (width, height, marker) in enumerate(DOCUMENTS, start=1):
        data = output.joinpath(f"job-{index}.spool").read_bytes()
        meta = json.loads(output.joinpath(f"job-{index}.json").read_text())
        receipt = json.loads(output.joinpath(f"receipt-{index}.json").read_text())
        if meta.get("job-name") != f"Orbit Packtisch TEST {receipt['id']}":
            raise ValueError("the captured job does not match the recorded print attempt")
        if not data.startswith(b"%PDF"):
            raise ValueError(f"unexpected captured spool format {data[:12]!r}")
        digest = hashlib.sha256(data).hexdigest()
        if sys.platform == "win32":
            # The Windows IPP driver rewrites the PDF around the GDI raster.
            # The native capture test verifies its page stock and visible marks.
            print(f"Captured job {receipt['spoolId']} as PDF, SHA-256 {digest}", flush=True)
            continue
        media = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)", data)
        if not media or marker not in data or digest != receipt["artifactSha256"]:
            raise ValueError("captured CUPS PDF does not match the submitted test fixture")
        actual = tuple(float(points) * 25.4 / 72 for points in media.groups())
        if abs(actual[0] - width) > 0.8 or abs(actual[1] - height) > 0.8:
            raise ValueError(f"media substitution {actual}, expected {(width, height)}")
        print(f"Captured {actual[0]:.1f} x {actual[1]:.1f} mm, SHA-256 {digest}", flush=True)


def probe(output):
    name = "OrbitAP02-" + uuid.uuid4().hex[:8]
    with IPP.Target(("127.0.0.1", 0), name, output) as target:
        worker = threading.Thread(target=target.serve_forever, daemon=True)
        worker.start()
        uri = target.uri
        if sys.platform == "win32":
            uri = uri.replace("ipp://", "http://", 1)
        env = dict(os.environ, ORBIT_AP02_TEST_QUEUE=name, ORBIT_AP02_TEST_URI=uri,
                   ORBIT_AP02_CAPTURE_DIR=str(output))
        try:
            setup_queue(name, uri, env)
            target_args = ["--target", sys.argv[1]] if len(sys.argv) > 1 else []
            command(
                ["cargo", "test", "--locked", "-p", "orbit-desktop-core", *target_args,
                 "--test", "virtual_queue", "--", "--ignored", "--nocapture"],
                env,
                timeout=300,
            )
            for _ in range(120):
                if all(output.joinpath(f"job-{i}.json").exists() for i in (1, 2)):
                    break
                time.sleep(0.25)
            verify_capture(output)
            if sys.platform == "win32":
                command(
                    ["cargo", "test", "--locked", "-p", "orbit-desktop-core", *target_args,
                     "--lib", "windows_capture_preserves_media_and_content", "--", "--ignored", "--nocapture"],
                    env, timeout=300,
                )
        finally:
            try:
                remove_queue(name, env)
            finally:
                target.shutdown()
                worker.join()


if __name__ == "__main__":
    if sys.platform not in ("darwin", "win32"):
        sys.exit("Run the virtual print proof on Windows or macOS.")
    with tempfile.TemporaryDirectory(prefix="orbit-ap02-spool-") as directory:
        probe(Path(directory))
