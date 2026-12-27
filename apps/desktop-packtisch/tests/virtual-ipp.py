"""Loopback IPP test target for two synthetic formats. It never forwards jobs."""

import argparse
import json
import struct
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BODY = 64 * 1024 * 1024
A4 = ("iso_a4_210x297mm", 21000, 29700)
LABEL = ("om_small-photo_100x150mm", 10000, 15000)


def value(tag, name, data):
    name = name.encode("ascii")
    if isinstance(data, str):
        data = data.encode("utf-8")
    elif isinstance(data, int):
        data = struct.pack(">i", data)
    return bytes([tag]) + struct.pack(">H", len(name)) + name + struct.pack(">H", len(data)) + data


def values(tag, name, data):
    return b"".join(value(tag, name if index == 0 else "", item) for index, item in enumerate(data))


def collection(name, fields):
    return value(0x34, name, b"") + b"".join(
        value(0x4A, "", key) + item for key, item in fields
    ) + value(0x37, "", b"")


def media(name, stock):
    keyword, width, length = stock
    return collection(name, [
        ("media-size", collection("", [
            ("x-dimension", value(0x21, "", width)),
            ("y-dimension", value(0x21, "", length)),
        ])),
        ("media-key", value(0x44, "", keyword)),
        ("media-size-name", value(0x44, "", keyword)),
        ("media-type", value(0x44, "", "stationery")),
        ("media-source", value(0x44, "", "auto")),
        *((f"media-{side}-margin", value(0x21, "", 0)) for side in ("top", "bottom", "left", "right")),
    ])


def printer_attributes(uri, name, printer_id):
    resolution = struct.pack(">iiB", 300, 300, 3)
    return b"".join([
        value(0x45, "printer-uri-supported", uri),
        value(0x45, "printer-uuid", printer_id),
        value(0x42, "printer-name", name),
        value(0x41, "printer-info", name),
        value(0x41, "printer-location", "Loopback test only"),
        value(0x45, "printer-more-info", uri.replace("ipp://", "http://")),
        value(0x41, "printer-device-id", "MFG:Orbit;MDL:AP02 Fixture;CMD:PDF,PWG,URF;"),
        value(0x41, "printer-make-and-model", "Orbit AP02 Virtual IPP Printer"),
        value(0x23, "printer-state", 3),
        value(0x44, "printer-state-reasons", "none"),
        value(0x22, "printer-is-accepting-jobs", b"\x01"),
        value(0x21, "queued-job-count", 0),
        value(0x21, "printer-up-time", 1),
        value(0x21, "pages-per-minute", 10),
        value(0x22, "color-supported", b"\x00"),
        value(0x44, "uri-authentication-supported", "none"),
        value(0x44, "uri-security-supported", "none"),
        values(0x44, "ipp-versions-supported", ["1.1", "2.0"]),
        value(0x44, "ipp-features-supported", "ipp-everywhere"),
        values(0x23, "operations-supported", [2, 4, 5, 6, 8, 9, 10, 11]),
        value(0x44, "charset-configured", "utf-8"),
        value(0x44, "charset-supported", "utf-8"),
        value(0x48, "natural-language-configured", "en"),
        value(0x48, "generated-natural-language-supported", "en"),
        value(0x49, "document-format-default", "application/pdf"),
        values(0x49, "document-format-supported", ["application/pdf", "image/pwg-raster", "image/urf"]),
        value(0x44, "compression-supported", "none"),
        values(0x44, "job-creation-attributes-supported", [
            "job-name", "media", "media-col", "print-scaling", "copies", "printer-resolution",
            "orientation-requested", "document-format", "ipp-attribute-fidelity",
        ]),
        value(0x44, "sides-default", "one-sided"),
        value(0x44, "sides-supported", "one-sided"),
        value(0x44, "print-color-mode-default", "monochrome"),
        value(0x44, "print-color-mode-supported", "monochrome"),
        value(0x44, "print-scaling-default", "none"),
        values(0x44, "print-scaling-supported", ["none", "fit", "auto"]),
        values(0x23, "orientation-requested-supported", [3, 4]),
        value(0x23, "orientation-requested-default", 3),
        value(0x21, "copies-default", 1),
        value(0x33, "copies-supported", struct.pack(">ii", 1, 5)),
        value(0x32, "printer-resolution-default", resolution),
        value(0x32, "printer-resolution-supported", resolution),
        value(0x32, "pwg-raster-document-resolution-supported", resolution),
        value(0x44, "pwg-raster-document-type-supported", "sgray_8"),
        values(0x44, "urf-supported", ["W8", "RS300"]),
        value(0x44, "media-default", A4[0]),
        values(0x44, "media-supported", [A4[0], LABEL[0]]),
        values(0x44, "media-ready", [A4[0], LABEL[0]]),
        value(0x44, "media-type-supported", "stationery"),
        value(0x44, "media-source-supported", "auto"),
        *[value(0x21, f"media-{side}-margin-supported", 0) for side in ("top", "bottom", "left", "right")],
        collection("media-size-supported", [
            ("x-dimension", value(0x21, "", A4[1])),
            ("y-dimension", value(0x21, "", A4[2])),
        ]),
        collection("", [
            ("x-dimension", value(0x21, "", LABEL[1])),
            ("y-dimension", value(0x21, "", LABEL[2])),
        ]),
        values(0x44, "media-col-supported", ["media-size", "media-type", "media-source"]),
        media("media-col-default", A4),
        media("media-col-database", A4),
        media("", LABEL),
        media("media-col-ready", A4),
        media("", LABEL),
    ])


class Target(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, name, output):
        super().__init__(address, Handler)
        self.uri = f"ipp://127.0.0.1:{self.server_port}/ipp/print"
        self.name = name
        self.output = output
        self.printer_id = "urn:uuid:" + str(uuid.uuid4())
        self.jobs = {}
        self.lock = threading.Lock()

    def job_info(self, job_id):
        job = self.jobs[job_id]
        return b"\x02" + b"".join([
            value(0x21, "job-id", job_id),
            value(0x45, "job-uri", f"{self.uri}/{job_id}"),
            value(0x42, "job-name", job.get("job-name", self.name)),
            value(0x23, "job-state", job.get("state", 3)),
            value(0x44, "job-state-reasons", "none"),
        ])

    def handle_operation(self, operation, data, attrs):
        if operation == 11:
            return 0, b"\x04" + printer_attributes(self.uri, self.name, self.printer_id)
        if operation == 4:
            return 0, b""
        with self.lock:
            job_id = attrs.get("job-id", 0)
            if operation in (2, 5):
                if len(self.jobs) >= 16:
                    return 0x0507, b""
                job_id = 1 + len(self.jobs)
                self.jobs[job_id] = attrs
            if operation in (2, 6):
                if job_id not in self.jobs:
                    return 0x0406, b""
                job = self.jobs[job_id]
                if not data or job.get("state") == 9:
                    return 0x0400, b""
                job["state"] = 9
                job.update(attrs)
                self.output.joinpath(f"job-{job_id}.spool").write_bytes(data)
                self.output.joinpath(f"job-{job_id}.json").write_text(json.dumps(job, indent=2))
                return 0, self.job_info(job_id)
            if operation == 8 and job_id in self.jobs:
                self.jobs[job_id]["state"] = 7
                return 0, self.job_info(job_id)
            if operation in (5, 9):
                return (0, self.job_info(job_id)) if job_id in self.jobs else (0x0406, b"")
            if operation == 10:
                return 0, b"".join(self.job_info(job) for job in self.jobs)
        return 0x0501, b""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def read_body(self):
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            data = bytearray()
            while True:
                count = int(self.rfile.readline(64).split(b";", 1)[0].strip(), 16)
                if count <= 0:
                    self.rfile.readline(1024)
                    return bytes(data)
                if len(data) + count > MAX_BODY:
                    raise ValueError("chunked document exceeds fixture limit")
                data.extend(self.rfile.read(count))
                self.rfile.read(2)
        count = int(self.headers.get("Content-Length", 0))
        if not 8 <= count <= MAX_BODY:
            raise ValueError("invalid fixture content length")
        return self.rfile.read(count)

    def do_POST(self):
        if not self.path.startswith("/ipp/print"):
            self.send_error(404)
            return
        self.connection.settimeout(10)
        try:
            body = self.read_body()
            version, operation, request_id = struct.unpack_from(">HHI", body)
            cursor = 8
            attrs = {}
            while cursor < len(body):
                tag = body[cursor]
                cursor += 1
                if tag == 3:
                    break
                if tag < 0x10:
                    continue
                name_size = struct.unpack_from(">H", body, cursor)[0]
                cursor += 2
                name = body[cursor:cursor + name_size].decode("ascii")
                cursor += name_size
                size = struct.unpack_from(">H", body, cursor)[0]
                cursor += 2
                data = body[cursor:cursor + size]
                cursor += size
                if name in {"job-name", "document-format", "media", "print-scaling"}:
                    attrs[name] = data.decode("utf-8")
                if name in {"job-id", "copies", "orientation-requested"} and size == 4:
                    attrs[name] = struct.unpack(">i", data)[0]
            status, reply = self.server.handle_operation(operation, body[cursor:], attrs)
            response = struct.pack(">HHI", version, status, request_id) + b"\x01"
            response += value(0x47, "attributes-charset", "utf-8")
            response += value(0x48, "attributes-natural-language", "en") + reply + b"\x03"
        except (ValueError, UnicodeError, OSError, struct.error):
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/ipp")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--port", type=int, default=18631)
    args.add_argument("--name", default="OrbitAP02-Fixture")
    args.add_argument("--output", type=Path, required=True)
    parsed = args.parse_args()
    if not parsed.name.startswith("OrbitAP02-") or not parsed.output.is_dir():
        args.error("name must start with OrbitAP02- and output must be an existing test directory")
    with Target(("127.0.0.1", parsed.port), parsed.name, parsed.output) as target:
        print(target.uri, flush=True)
        target.serve_forever()
