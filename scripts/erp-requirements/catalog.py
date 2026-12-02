"""Load and validate the versioned ERP catalog."""

import hashlib
import json
import re
from datetime import datetime
from graphlib import CycleError, TopologicalSorter

from jsonschema import Draft202012Validator

from source_xlsx import ORIGINAL_COUNT, ORIGINAL_NAME, ORIGINAL_SHA256, read_source, source_requirement

CATALOG_FILE = "requirements.json"
STATUS_FILE = "implementation-status.json"
SCHEMA_FILE = "requirements.schema.json"
MODULE_FILE = "modules.json"
PACKAGE_FILE = "work-packages.json"

LAYERS = ("database", "backend", "frontend", "tests")
STATUS_VALUES = (
    "not_reviewed", "missing", "partial", "implemented", "verified", "blocked",
    "not_applicable", "deferred",
)
REVIEW_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:[0-5]\d)"
)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def _unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique_keys)
    except ValueError as error:
        raise ValueError(f"{path.name}: {error}") from error


def index(records, field):
    result = {}
    for record in records:
        key = record[field]
        if key in result:
            raise ValueError(f"duplicate {field} {key}")
        result[key] = record
    return result


def initial_status(requirement_id):
    return {
        "requirementId": requirement_id,
        "status": dict.fromkeys(LAYERS, "not_reviewed"),
        "evidence": [],
        "relatedIssues": [],
        "relatedPullRequests": [],
        "notes": [],
        "lastReviewedAt": None,
    }


def _preview_ids(values):
    keys = sorted(values)
    head = ", ".join(keys[:12])
    return f"{head} (+{len(keys) - 12} more)" if len(keys) > 12 else head


class Catalog:
    def __init__(self, path):
        self.path = path
        self.schema = read_json(path / SCHEMA_FILE)
        Draft202012Validator.check_schema(self.schema)
        self.modules = read_json(path / MODULE_FILE)
        self.work_packages = read_json(path / PACKAGE_FILE)
        self.validate_shape(self.modules, "modules", MODULE_FILE)
        self.validate_shape(self.work_packages, "workPackages", PACKAGE_FILE)
        self.module_ids = index(self.modules["modules"], "id")
        self.package_ids = index(self.work_packages["workPackages"], "id")
        self.module_aliases = {}
        for module in self.module_ids.values():
            for label in [module["label"], *module["aliases"]]:
                if label in self.module_aliases:
                    raise ValueError(f"ambiguous module name or alias {label!r}")
                self.module_aliases[label] = module["id"]

        missing_packages = {f"AP{number:02d}" for number in range(8)} - self.package_ids.keys()
        if missing_packages:
            raise ValueError(f"missing work packages: {_preview_ids(missing_packages)}")

        original = path / ORIGINAL_NAME
        if hashlib.sha256(original.read_bytes()).hexdigest() != ORIGINAL_SHA256:
            raise ValueError(f"{ORIGINAL_NAME}: original workbook SHA-256 differs from the archive")
        self.source = read_source(original)
        if len(self.source) != ORIGINAL_COUNT:
            raise ValueError(f"{ORIGINAL_NAME}: expected {ORIGINAL_COUNT} unique IDs, read {len(self.source)}")
        self.baseline = {
            requirement_id: source_requirement(record, self.module_aliases)
            for requirement_id, record in self.source.items()
        }

    def validate_shape(self, value, definition, filename):
        schema = self.schema if definition == "catalog" else {
            "$schema": self.schema["$schema"],
            "$defs": self.schema["$defs"],
            "$ref": f"#/$defs/{definition}",
        }
        validator = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)
        error = next(validator.iter_errors(value), None)
        if error is not None:
            raise ValueError(f"{filename} {error.json_path}: {error.message}")

    def validate(self, catalog, statuses):
        self.validate_shape(catalog, "catalog", CATALOG_FILE)
        self.validate_shape(statuses, "statuses", STATUS_FILE)
        requirements = index(catalog["requirements"], "id")
        status_by_id = index(statuses["entries"], "requirementId")

        missing_original = self.source.keys() - requirements.keys()
        if missing_original:
            raise ValueError(f"missing original requirement IDs: {_preview_ids(missing_original)}")
        missing_status = requirements.keys() - status_by_id.keys()
        orphan_status = status_by_id.keys() - requirements.keys()
        if missing_status or orphan_status:
            raise ValueError(
                f"implementation status coverage differs. Missing: {_preview_ids(missing_status)}. "
                f"Orphan: {_preview_ids(orphan_status)}."
            )

        graph = TopologicalSorter()
        for requirement_id, requirement in requirements.items():
            if requirement["sourceRecord"] != self.source.get(requirement_id):
                raise ValueError(f"{requirement_id}: original source record is missing or changed")
            unknown_modules = set(requirement["modules"]) - self.module_ids.keys()
            if unknown_modules:
                raise ValueError(f"{requirement_id}: unknown modules: {_preview_ids(unknown_modules)}")
            if requirement["workPackage"] not in self.package_ids:
                raise ValueError(f"{requirement_id}: unknown work package {requirement['workPackage']}")
            dependencies = requirement["dependencies"]
            unknown_dependencies = set(dependencies) - requirements.keys()
            if unknown_dependencies:
                raise ValueError(f"{requirement_id}: unknown dependencies: {_preview_ids(unknown_dependencies)}")
            if requirement_id in dependencies:
                raise ValueError(f"{requirement_id}: self dependency")
            graph.add(requirement_id, *dependencies)
            self._validate_review(status_by_id[requirement_id])
        try:
            graph.prepare()
        except CycleError as error:
            raise ValueError("dependency cycle: " + " -> ".join(error.args[1])) from error

    def _validate_review(self, entry):
        requirement_id = entry["requirementId"]
        states = set(entry["status"].values())
        timestamp = entry["lastReviewedAt"]
        if timestamp:
            try:
                if not REVIEW_TIMESTAMP.fullmatch(timestamp):
                    raise ValueError()
                datetime.fromisoformat(timestamp)
            except ValueError as error:
                raise ValueError(f"{requirement_id}: lastReviewedAt must be an RFC 3339 timestamp") from error
        if "verified" in states and (not entry["evidence"] or not timestamp):
            raise ValueError(f"{requirement_id}: verified status requires evidence and lastReviewedAt")
        if "not_applicable" in states and not entry["notes"]:
            raise ValueError(f"{requirement_id}: not_applicable status requires a documented reason in notes")
        if states - {"not_reviewed"} and not (entry["evidence"] or entry["notes"]):
            raise ValueError(f"{requirement_id}: reviewed status requires evidence or notes")

    def read_current(self, *, allow_empty=False):
        catalog_path = self.path / CATALOG_FILE
        status_path = self.path / STATUS_FILE
        if allow_empty and not catalog_path.exists() and not status_path.exists():
            return None, None
        catalog, statuses = read_json(catalog_path), read_json(status_path)
        self.validate(catalog, statuses)
        return catalog, statuses
