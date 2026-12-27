"""Prove native queue submission and media dimensions in an isolated test host."""

import hashlib
import json
import os
import re
import struct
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


def raster_dimensions(data):
    # PWG raster is a big-endian CUPS v2 page header after its four-byte magic.
    header = memoryview(data)[4:1800]
    dpi_x, dpi_y = struct.unpack_from(">II", header, 276)
    width, height = struct.unpack_from(">II", header, 372)
    bytes_per_line = struct.unpack_from(">I", header, 392)[0]
    if not (dpi_x and dpi_y and width and height and bytes_per_line and len(data) > 1800):
        raise ValueError("empty PWG raster page")
    return width * 25.4 / dpi_x, height * 25.4 / dpi_y


def verify_capture(output):
    for index, (width, height, marker) in enumerate(DOCUMENTS, start=1):
        data = output.joinpath(f"job-{index}.spool").read_bytes()
        meta = json.loads(output.joinpath(f"job-{index}.json").read_text())
        if not meta.get("job-name", "").startswith("Orbit Packtisch TEST "):
            raise ValueError("the captured job was not the selected synthetic test")
        if data.startswith(b"%PDF"):
            media = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)", data)
            if not media or marker not in data:
                raise ValueError("captured PDF has no media box or synthetic document marker")
            actual = tuple(float(points) * 25.4 / 72 for points in media.groups())
        elif data.startswith(b"RaS2"):
            actual = raster_dimensions(data)
        else:
            raise ValueError(f"unexpected captured spool format {data[:12]!r}")
        if abs(actual[0] - width) > 0.8 or abs(actual[1] - height) > 0.8:
            raise ValueError(f"media substitution {actual}, expected {(width, height)}")
        print(f"Captured {actual[0]:.1f} x {actual[1]:.1f} mm, SHA-256 {hashlib.sha256(data).hexdigest()}", flush=True)


def probe(output):
    name = "OrbitAP02-" + uuid.uuid4().hex[:8]
    with IPP.Target(("127.0.0.1", 0), name, output) as target:
        worker = threading.Thread(target=target.serve_forever, daemon=True)
        worker.start()
        uri = target.uri
        if sys.platform == "win32":
            uri = uri.replace("ipp://", "http://", 1)
        env = dict(os.environ, ORBIT_AP02_TEST_QUEUE=name, ORBIT_AP02_TEST_URI=uri)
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
