#!/usr/bin/env python3
"""Orbit ERP catalog import, validation, export and reporting."""

import argparse
import fcntl
import hashlib
import os
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile

from openpyxl.utils.exceptions import InvalidFileException

from catalog import CATALOG_FILE, STATUS_FILE, Catalog, json_text, read_json
from export_xlsx import write_export
from progress import build_report, markdown_report
from reimport import import_plan
from source_xlsx import ORIGINAL_NAME

DEFAULT_DIRECTORY = Path(__file__).resolve().parents[2] / "docs" / "erp" / "requirements"
PENDING_FILE = ".erp-import.pending.tmp"


@contextmanager
def locked_directory(path):
    descriptor = os.open(path, os.O_RDONLY)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError(f"{path}: another catalog command is running") from error
        yield descriptor
    finally:
        os.close(descriptor)


def atomic_write(path, data):
    temporary = None
    try:
        with NamedTemporaryFile(mode="wb", dir=path.parent, suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def file_digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


def finish_import(context, pending, plan, descriptor, approved_digest):
    documents = plan["documents"]
    digest = hashlib.sha256(json_text(documents).encode("utf-8")).hexdigest()
    if digest != plan["digest"]:
        raise ValueError("the pending import plan contents changed. Reconcile the pending plan first.")
    if approved_digest != digest:
        raise ValueError(f"unfinished import. Resume with import --apply {digest}")
    context.validate(documents[CATALOG_FILE]["next"], documents[STATUS_FILE]["next"])

    writes = {}
    for filename in (CATALOG_FILE, STATUS_FILE):
        path = context.path / filename
        document = documents[filename]
        data = json_text(document["next"]).encode("utf-8")
        actual = file_digest(path)
        if actual == hashlib.sha256(data).hexdigest():
            continue
        if actual != document["before"]:
            raise ValueError(f"{filename} changed during an unfinished import. Reconcile the pending plan first.")
        if path.exists() and read_json(path) == document["next"]:
            continue
        writes[path] = data
    for path, data in writes.items():
        atomic_write(path, data)
    os.fsync(descriptor)
    pending.unlink()
    os.fsync(descriptor)


def run_import(context, args, pending, descriptor):
    workbook = args.workbook or context.path / ORIGINAL_NAME
    before = {name: file_digest(context.path / name) for name in (CATALOG_FILE, STATUS_FILE)}
    current, statuses = context.read_current(allow_empty=True)
    next_catalog, next_statuses, added, changed, details = import_plan(
        context, workbook, current, statuses,
    )
    documents = {
        name: {"before": before[name], "next": value}
        for name, value in ((CATALOG_FILE, next_catalog), (STATUS_FILE, next_statuses))
    }
    digest = hashlib.sha256(json_text(documents).encode("utf-8")).hexdigest()
    for detail in details:
        print(detail)
    total = len(next_catalog["requirements"])
    print(f"{total} requirements, {added} additions, {changed} updates.")
    if args.apply is not None and args.apply != digest:
        raise ValueError("the plan changed or the SHA-256 is incorrect. Preview the import again.")
    if not added and not changed:
        print("No catalog changes.")
        return
    print(f"Plan SHA-256: {digest}")
    if args.apply is None:
        print("Preview only. Rerun this import with --apply and the plan SHA-256 to write changes.")
        return

    for name in before:
        if before[name] != file_digest(context.path / name):
            raise ValueError(f"{name} changed while preparing the import. Preview again.")
    plan = {"digest": digest, "documents": documents}
    atomic_write(pending, json_text(plan).encode("utf-8"))
    os.fsync(descriptor)
    finish_import(context, pending, plan, descriptor, args.apply)
    print(f"Applied {digest}.")


def parser():
    commands = argparse.ArgumentParser(description=__doc__)
    commands.add_argument("--catalog-dir", type=Path, default=DEFAULT_DIRECTORY,
                          help="catalog directory, default: docs/erp/requirements")
    subcommands = commands.add_subparsers(dest="command", required=True)

    importer = subcommands.add_parser("import", help="preview or apply an Excel import")
    importer.add_argument("workbook", type=Path, nargs="?", help="source or exported XLSX, defaults to the archive")
    importer.add_argument("--apply", metavar="SHA256", help="apply the matching previously inspected import plan")

    subcommands.add_parser("validate", help="validate all JSON data and Excel provenance")
    export = subcommands.add_parser("export", help="write the current catalog and statuses to XLSX")
    export.add_argument("output", type=Path, help="new .xlsx path")
    report = subcommands.add_parser("report", help="compute the current ERP progress")
    report.add_argument("--format", choices=("markdown", "json"), default="markdown")
    return commands


def main():
    args = parser().parse_args()
    try:
        with locked_directory(args.catalog_dir) as descriptor:
            context = Catalog(args.catalog_dir)
            pending = context.path / PENDING_FILE
            if pending.exists():
                approved = args.apply if args.command == "import" else None
                plan = read_json(pending)
                finish_import(context, pending, plan, descriptor, approved)
                print(f"Resumed and applied {plan['digest']}.")
                return 0
            if args.command == "import":
                run_import(context, args, pending, descriptor)
                return 0
            current, statuses = context.read_current()
            if args.command == "validate":
                print(f"Valid catalog: {len(current['requirements'])} requirements, "
                      f"{len(context.source)} original source rows, {len(statuses['entries'])} statuses.")
            elif args.command == "export":
                if args.output.suffix.lower() != ".xlsx":
                    raise ValueError("export destination must have an .xlsx extension")
                if args.output.exists() or args.output.is_symlink():
                    raise ValueError(f"export destination already exists: {args.output}")
                write_export(args.output, current, statuses)
                print(f"Exported {len(current['requirements'])} requirements to {args.output}.")
            elif args.command == "report":
                report = build_report(current, statuses, context.modules, context.work_packages)
                output = json_text(report) if args.format == "json" else markdown_report(report)
                print(output.rstrip())
    except (OSError, ValueError, BadZipFile, InvalidFileException) as error:
        print(f"ERP catalog: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
