from __future__ import annotations

import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator
from openpyxl import load_workbook


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
CATALOG = REPOSITORY_ROOT / "docs" / "erp" / "requirements"
CLI = REPOSITORY_ROOT / "scripts" / "erp-requirements" / "cli.py"
WORKBOOK_NAME = "Orbit_ERP_Anforderungskatalog.xlsx"
REQUIREMENTS = "requirements.json"
STATUS = "implementation-status.json"
LAYERS = ("database", "backend", "frontend", "tests")
PLAN_DIGEST = re.compile(r"^Plan SHA-256: ([0-9a-f]{64})$", re.MULTILINE)


def invoke_cli(catalog: Path, *arguments: str | Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(CLI), "--catalog-dir", str(catalog), *map(str, arguments)],
        cwd=catalog.parent,
        text=True,
        capture_output=True,
        check=False,
        timeout=30,
    )


class ErpRequirementsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="orbit erp bootstrap ")
        cls.addClassCleanup(temporary.cleanup)
        cls.baseline = Path(temporary.name) / "catalog"
        shutil.copytree(CATALOG, cls.baseline, ignore=shutil.ignore_patterns(REQUIREMENTS, STATUS))
        preview = invoke_cli(cls.baseline, "import")
        match = PLAN_DIGEST.search(preview.stdout)
        if preview.returncode != 0 or match is None:
            raise AssertionError(f"Bootstrap preview failed:\n{preview.stdout}\n{preview.stderr}")
        if any((cls.baseline / name).exists() for name in (REQUIREMENTS, STATUS)):
            raise AssertionError("Bootstrap preview wrote catalog data")
        applied = invoke_cli(cls.baseline, "import", "--apply", match.group(1))
        if applied.returncode != 0:
            raise AssertionError(f"Bootstrap apply failed:\n{applied.stdout}\n{applied.stderr}")

    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="orbit erp requirements ")
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.catalog = self.directory / "catalog"
        shutil.copytree(self.baseline, self.catalog)

    def run_cli(self, *arguments: str | Path, succeeds: bool = True) -> subprocess.CompletedProcess[str]:
        result = invoke_cli(self.catalog, *arguments)
        details = f"{arguments!r}\nstdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        if succeeds:
            self.assertEqual(0, result.returncode, details)
        else:
            self.assertNotEqual(0, result.returncode, details)
            self.assertNotIn("Traceback", result.stderr, details)
        return result

    def read_json(self, filename: str) -> dict:
        return json.loads((self.catalog / filename).read_text(encoding="utf-8"))

    def write_json(self, filename: str, data: dict) -> None:
        (self.catalog / filename).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def digest_from(self, result: subprocess.CompletedProcess[str]) -> str:
        match = PLAN_DIGEST.search(result.stdout)
        if match is None:
            self.fail(f"Import did not print a review digest:\n{result.stdout}\n{result.stderr}")
        return match.group(1)

    def load_original(self):
        workbook = load_workbook(self.catalog / WORKBOOK_NAME)
        self.addCleanup(workbook.close)
        return workbook

    def reviewed_status(self, requirement_id: str) -> dict:
        file = self.read_json(STATUS)
        reviewed = next(entry for entry in file["entries"] if entry["requirementId"] == requirement_id)
        reviewed["status"]["database"] = "verified"
        reviewed["status"]["frontend"] = "blocked"
        reviewed["evidence"] = ["tests/test_erp_requirements.py — review fixture"]
        reviewed["relatedIssues"] = ["EOP #40"]
        reviewed["relatedPullRequests"] = ["#1"]
        reviewed["notes"] = ["=An arbitrary literal", "Second line\nwith Unicode ä"]
        reviewed["lastReviewedAt"] = "2026-12-02T08:30:00Z"
        self.write_json(STATUS, file)
        return reviewed

    def test_bootstrap_import_preserves_every_original_cell_and_link(self) -> None:
        self.run_cli("validate")
        actual = self.read_json(REQUIREMENTS)
        requirements = {item["id"]: item for item in actual["requirements"]}
        self.assertEqual(598, len(requirements))
        self.assertEqual(598, len(actual["requirements"]))
        module_keys = {
            label: module["id"]
            for module in self.read_json("modules.json")["modules"]
            for label in (module["label"], *module["aliases"])
        }
        source_types = {
            "Stammdatum": "master_data",
            "Relation": "relation",
            "Geschäftslogik": "business_logic",
            "Berechnung": "calculated_field",
            "Konfiguration": "configuration",
            "Workflow": "workflow",
            "Integration": "integration",
            "Auswertung": "reporting",
            "UI": "user_interface",
            "Architektur": "architecture",
            "Historie": "audit_history",
        }
        source_ids = set()
        for row in self.load_original()["Anforderungen"].iter_rows(min_row=5, max_col=16):
            values = [cell.value for cell in row]
            requirement_id = values[0]
            source_ids.add(requirement_id)
            requirement = requirements[requirement_id]
            hyperlink = row[-1].hyperlink
            self.assertEqual({
                "row": row[0].row,
                "cells": values,
                "sourceUrl": hyperlink.target if hyperlink else None,
            }, requirement["sourceRecord"])
            self.assertEqual(
                [values[index] for index in (2, 3, 4, 6, 7, 8)],
                [requirement[field] for field in ("domain", "section", "title", "priority", "workPackage", "implementationHint")],
            )
            self.assertEqual([module_keys[label] for label in values[1].split(" / ")], requirement["modules"])
            self.assertEqual(source_types[values[5]], requirement["type"])
            self.assertIsNone(requirement["description"])
            self.assertEqual([], requirement["dependencies"])
            self.assertEqual(
                [{"label": values[15], "url": hyperlink.target if hyperlink else None}],
                requirement["sources"],
            )
        self.assertEqual(source_ids, set(requirements))
        entries = self.read_json(STATUS)["entries"]
        self.assertEqual(598, len(entries))
        self.assertEqual(source_ids, {entry["requirementId"] for entry in entries})
        self.assertTrue(all(entry["status"] == dict.fromkeys(LAYERS, "not_reviewed") for entry in entries))

    def test_schema_requires_every_canonical_field_and_restricts_priorities(self) -> None:
        schema = self.read_json("requirements.schema.json")
        fixture = self.read_json(REQUIREMENTS)
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema)
        validator.validate(fixture)
        sample = fixture["requirements"][0]
        required = (
            "id", "domain", "section", "title", "description", "priority", "modules",
            "workPackage", "type", "dependencies", "implementationHint", "sources", "sourceRecord",
        )
        for field in required:
            with self.subTest(field=field):
                incomplete = {key: value for key, value in sample.items() if key != field}
                invalid = {**fixture, "requirements": [incomplete, *fixture["requirements"][1:]]}
                self.assertFalse(validator.is_valid(invalid))
        sample["priority"] = "P0"
        self.assertFalse(validator.is_valid(fixture))

    def test_validate_rejects_bad_ids_assignments_and_dependencies(self) -> None:
        original = self.read_json(REQUIREMENTS)
        first_id = original["requirements"][0]["id"]
        second_id = original["requirements"][1]["id"]
        for field, value, diagnosis in (
            ("id", second_id, "duplicate id"),
            ("priority", "P0", "priority"),
            ("modules", ["unknown-module"], "unknown modules"),
            ("workPackage", "AP88", "unknown work package"),
            ("dependencies", ["QA-MISSING-001"], "unknown dependencies"),
            ("dependencies", [first_id], "self dependency"),
        ):
            with self.subTest(field=field, value=value):
                invalid = copy.deepcopy(original)
                invalid["requirements"][0][field] = value
                self.write_json(REQUIREMENTS, invalid)
                rejected = self.run_cli("validate", succeeds=False)
                self.assertIn(diagnosis, rejected.stderr)

        original["requirements"][0]["dependencies"] = [second_id]
        original["requirements"][1]["dependencies"] = [first_id]
        self.write_json(REQUIREMENTS, original)
        rejected = self.run_cli("validate", succeeds=False)
        self.assertIn("dependency cycle", rejected.stderr)

    def test_validate_rejects_bad_status_records(self) -> None:
        original = self.read_json(STATUS)
        for state, diagnosis in (
            ("unknown", "unknown"),
            ("verified", "requires evidence and lastReviewedAt"),
            ("not_applicable", "requires a documented reason"),
        ):
            with self.subTest(state=state):
                invalid = copy.deepcopy(original)
                invalid["entries"][0]["status"]["database"] = state
                self.write_json(STATUS, invalid)
                rejected = self.run_cli("validate", succeeds=False)
                self.assertIn(diagnosis, rejected.stderr)

        missing = copy.deepcopy(original)
        missing["entries"].pop()
        self.write_json(STATUS, missing)
        self.run_cli("validate", succeeds=False)

        orphaned = copy.deepcopy(original)
        orphaned["entries"].append({**orphaned["entries"][0], "requirementId": "QA-ORPHAN-001"})
        self.write_json(STATUS, orphaned)
        self.run_cli("validate", succeeds=False)

    def test_validate_detects_lost_source_records_and_changed_source_values(self) -> None:
        requirements = self.read_json(REQUIREMENTS)
        corrupted_source = copy.deepcopy(requirements)
        corrupted_source["requirements"][0]["sourceRecord"]["cells"][4] = "Changed historical source"
        self.write_json(REQUIREMENTS, corrupted_source)
        self.run_cli("validate", succeeds=False)

        removed = requirements["requirements"].pop(0)["id"]
        statuses = self.read_json(STATUS)
        statuses["entries"] = [entry for entry in statuses["entries"] if entry["requirementId"] != removed]
        self.write_json(REQUIREMENTS, requirements)
        self.write_json(STATUS, statuses)
        self.run_cli("validate", succeeds=False)

    def test_import_previews_changes_and_requires_a_current_digest(self) -> None:
        workbook_path = self.directory / "edited source.xlsx"
        workbook = self.load_original()
        sheet = workbook["Anforderungen"]
        requirement_id = sheet["A5"].value
        self.reviewed_status(requirement_id)
        catalog_before = self.read_json(REQUIREMENTS)
        status_before = self.read_json(STATUS)
        sheet["E5"] = "  Überarbeiteter Titel\nmit Text  "
        workbook.save(workbook_path)

        preview = self.run_cli("import", workbook_path)
        digest = self.digest_from(preview)
        self.assertIn(requirement_id, preview.stdout)
        self.assertEqual(catalog_before, self.read_json(REQUIREMENTS))
        self.assertEqual(status_before, self.read_json(STATUS))

        sheet["E5"] = "  Freigegebener Titel\nmit Text  "
        workbook.save(workbook_path)
        self.run_cli("import", workbook_path, "--apply", digest, succeeds=False)
        self.assertEqual(catalog_before, self.read_json(REQUIREMENTS))
        self.assertEqual(status_before, self.read_json(STATUS))

        reviewed_digest = self.digest_from(self.run_cli("import", workbook_path))
        self.assertNotEqual(digest, reviewed_digest)
        self.run_cli("import", workbook_path, "--apply", reviewed_digest)
        self.run_cli("validate")
        changed = next(item for item in self.read_json(REQUIREMENTS)["requirements"] if item["id"] == requirement_id)
        self.assertEqual(sheet["E5"].value, changed["title"])
        self.assertEqual(status_before, self.read_json(STATUS))

        canonical_after = self.read_json(REQUIREMENTS)
        self.run_cli("import", workbook_path)
        self.run_cli("import")
        self.assertEqual(canonical_after, self.read_json(REQUIREMENTS))
        self.assertEqual(status_before, self.read_json(STATUS))

    def test_import_rejects_duplicate_excel_ids_without_writing(self) -> None:
        workbook_path = self.directory / "duplicate id.xlsx"
        workbook = self.load_original()
        sheet = workbook["Anforderungen"]
        sheet["A6"] = sheet["A5"].value
        workbook.save(workbook_path)
        before = self.read_json(REQUIREMENTS)
        rejected = self.run_cli("import", workbook_path, succeeds=False)
        self.assertIn("duplicate requirement ID", rejected.stderr)
        self.assertEqual(before, self.read_json(REQUIREMENTS))

    def test_import_refuses_removed_source_ids(self) -> None:
        workbook_path = self.directory / "missing source id.xlsx"
        workbook = self.load_original()
        sheet = workbook["Anforderungen"]
        deleted_id = sheet.cell(sheet.max_row, 1).value
        new_table_end = sheet.max_row - 1
        sheet.delete_rows(sheet.max_row)
        table = sheet.tables["OrbitAnforderungen"]
        table.ref = f"A4:P{new_table_end}"
        table.autoFilter.ref = table.ref
        workbook.save(workbook_path)

        rejected = self.run_cli("import", workbook_path, succeeds=False)
        self.assertIn("remove stable requirement IDs", rejected.stderr)
        self.assertIn(deleted_id, rejected.stderr)

    def test_interrupted_import_resumes_with_the_reviewed_digest(self) -> None:
        workbook_path = self.directory / "additional source id.xlsx"
        workbook = self.load_original()
        sheet = workbook["Anforderungen"]
        added_id = "QA-NEW-001"
        added_values = [cell.value for cell in sheet[5]]
        added_values[0] = added_id
        sheet.append(added_values)
        table = sheet.tables["OrbitAnforderungen"]
        table.ref = f"A4:P{sheet.max_row}"
        table.autoFilter.ref = table.ref
        workbook.save(workbook_path)

        digest = self.digest_from(self.run_cli("import", workbook_path))
        simulate_interruption = """
import sys
from pathlib import Path
from unittest.mock import patch

sys.argv = sys.argv[1:]
sys.path.insert(0, str(Path(sys.argv[0]).parent))
import cli

write = cli.atomic_write

def interrupt_status_write(path, data):
    if path.name == cli.STATUS_FILE:
        raise OSError("simulated interruption while writing status")
    write(path, data)

with patch.object(cli, "atomic_write", interrupt_status_write):
    raise SystemExit(cli.main())
"""
        interrupted = subprocess.run(
            [sys.executable, "-c", simulate_interruption, str(CLI), "--catalog-dir", str(self.catalog),
             "import", str(workbook_path), "--apply", digest],
            cwd=self.directory,
            text=True,
            capture_output=True,
            check=False,
            timeout=30,
        )
        self.assertNotEqual(0, interrupted.returncode)
        self.assertIn("simulated interruption while writing status", interrupted.stderr)
        self.assertIn(added_id, {item["id"] for item in self.read_json(REQUIREMENTS)["requirements"]})
        self.assertNotIn(added_id, {item["requirementId"] for item in self.read_json(STATUS)["entries"]})
        rejected = self.run_cli("validate", succeeds=False)
        self.assertIn("unfinished import", rejected.stderr)
        self.assertIn(digest, rejected.stderr)

        self.run_cli("import", "--apply", digest)
        self.run_cli("validate")
        statuses = {item["requirementId"]: item for item in self.read_json(STATUS)["entries"]}
        self.assertEqual(dict.fromkeys(LAYERS, "not_reviewed"), statuses[added_id]["status"])
        requirements = {item["id"]: item for item in self.read_json(REQUIREMENTS)["requirements"]}
        self.assertIsNone(requirements[added_id]["sourceRecord"])

        original_preview = self.run_cli("import")
        self.assertIn(f"{added_id}: absent from the source workbook", original_preview.stdout)
        self.assertIn("No catalog changes.", original_preview.stdout)

    def test_export_is_filterable_and_roundtrips_a_curated_requirement(self) -> None:
        catalog = self.read_json(REQUIREMENTS)
        record = catalog["requirements"][0]
        record["title"] = "=Literal title"
        record["description"] = "Mehrzeilig\nmit Unicode und Umlaut ä"
        record["dependencies"] = [catalog["requirements"][1]["id"]]
        record["sources"].append({"label": "Reviewed source", "url": None})
        self.write_json(REQUIREMENTS, catalog)
        self.reviewed_status(record["id"])
        status_before = self.read_json(STATUS)

        exported_path = self.directory / "current requirements.xlsx"
        self.run_cli("export", exported_path)
        exported = load_workbook(exported_path)
        self.addCleanup(exported.close)
        sheet = exported["Anforderungen"]
        self.assertTrue(sheet.auto_filter.ref or sheet.tables, "The catalogue export must support filtering")
        self.assertEqual(record["id"], sheet["A4"].value)
        self.assertEqual(record["title"], sheet["B4"].value)
        self.assertEqual("s", sheet["B4"].data_type)
        values = {cell.value for cell in sheet[4]}
        self.assertTrue({"verified", "blocked", "2026-12-02T08:30:00Z"} <= values)

        diverged = copy.deepcopy(catalog)
        diverged["requirements"][0]["description"] = "Changed repository value"
        self.write_json(REQUIREMENTS, diverged)
        newer_status = copy.deepcopy(status_before)
        newer_status["entries"][0]["notes"].append("Updated directly in the versioned status.")
        self.write_json(STATUS, newer_status)
        preview = self.run_cli("import", exported_path)
        self.assertIn(f"{record['id']}: incoming Excel status differs", preview.stdout)
        self.assertEqual(diverged, self.read_json(REQUIREMENTS))
        self.run_cli("import", exported_path, "--apply", self.digest_from(preview))
        self.run_cli("validate")
        self.assertEqual(catalog, self.read_json(REQUIREMENTS))
        self.assertEqual(newer_status, self.read_json(STATUS))

        for filename in (REQUIREMENTS, STATUS):
            (self.catalog / filename).unlink()
        bootstrap = self.run_cli("import", exported_path)
        self.run_cli("import", exported_path, "--apply", self.digest_from(bootstrap))
        self.assertEqual(catalog, self.read_json(REQUIREMENTS))
        self.assertEqual(status_before, self.read_json(STATUS))

    def test_report_counts_statuses_per_layer_and_tracks_open_ids(self) -> None:
        status = self.read_json(STATUS)
        verified, blocked, excluded = status["entries"][:3]
        verified["status"] = dict.fromkeys(LAYERS, "verified")
        verified["evidence"] = ["tests/test_erp_requirements.py — review fixture"]
        verified["lastReviewedAt"] = "2026-12-02T08:30:00Z"
        blocked["status"]["frontend"] = "blocked"
        blocked["status"]["backend"] = "implemented"
        blocked["evidence"] = ["tests/test_erp_requirements.py — review fixture"]
        blocked["lastReviewedAt"] = "2026-12-02T08:30:00Z"
        excluded["status"]["frontend"] = "not_applicable"
        excluded["notes"] = ["Fixture documents the reviewed applicability decision."]
        excluded["lastReviewedAt"] = "2026-12-02T08:30:00Z"
        self.write_json(STATUS, status)

        report = json.loads(self.run_cli("report", "--format", "json").stdout)
        self.assertEqual(598, report["totalRequirements"])
        self.assertEqual({"P1": 423, "P2": 169, "P3": 6}, report["byPriority"])
        for breakdown in ("byDomain", "byWorkPackage"):
            self.assertEqual(598, sum(report[breakdown].values()))
        self.assertGreater(sum(report["byModule"].values()), 598)
        self.assertEqual([verified["requirementId"]], report["fullyVerified"])
        self.assertEqual([blocked["requirementId"]], report["blocked"])
        self.assertEqual(597, len(report["notReviewed"]))
        self.assertNotIn(verified["requirementId"], report["notReviewed"])
        for layer in LAYERS:
            progress = report["progress"][layer]
            self.assertEqual(598, sum(progress["statusCounts"].values()))
            self.assertEqual(1, progress["statusCounts"]["verified"])
            self.assertEqual(2 if layer == "backend" else 1, progress["implemented"])
            self.assertEqual(597 if layer == "frontend" else 598, progress["applicable"])
            raw_verification_percent = 100 / progress["applicable"]
            self.assertAlmostEqual(raw_verification_percent, progress["verifiedPercent"], places=2)
        markdown = self.run_cli("report", "--format", "markdown").stdout
        self.assertIn("598", markdown)
        self.assertIn(blocked["requirementId"], markdown)
        self.assertIn(verified["requirementId"], markdown)


if __name__ == "__main__":
    unittest.main()
