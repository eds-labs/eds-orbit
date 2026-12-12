#!/usr/bin/env python3
"""Read-only validation and one-task context selection for the AP08 package."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VALID_STATES = {"TODO", "IN_PROGRESS", "BLOCKED", "DONE"}


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def within(root: Path, rel: str) -> Path:
    target = (root / rel).resolve()
    if not target.is_relative_to(root.resolve()):
        raise ValueError(f"Path outside package: {rel}")
    return target


def check_fixtures(data, errors):
    d = Decimal
    factor = d(1) + d(data["tax_basis_points"]) / d(10000)
    for case in data["cases"]:
        kind = case["kind"]
        try:
            if kind == "partial_invoice":
                amounts = [d(q) * d(case["unit_net"]) * factor for q in case["invoice_quantities"]]
                assert amounts == list(map(d, case["expected_invoice_gross"]))
                assert sum(map(d, case["invoice_quantities"])) == d(case["quantity"])
                assert sum(map(d, case["delivery_quantities"])) == d(case["quantity"])
                assert sum(amounts) == d(case["expected_total_gross"])
                net = d(case["quantity"]) * d(case["unit_net"])
                assert net == d(case["expected_total_net"])
                assert sum(amounts) - net == d(case["expected_total_tax"])
            elif kind == "unit_conversion":
                base = d(case["commercial_quantity"]) * d(case["base_units_per_commercial_unit"])
                net = d(case["commercial_quantity"]) * d(case["unit_net_per_commercial_unit"])
                assert base == d(case["expected_base_quantity"]) and base == base.to_integral_value()
                assert net == d(case["expected_net"])
                assert net * factor == d(case["expected_gross"])
                assert net * (factor - 1) == d(case["expected_tax"])
                invalid = d(case["invalid_commercial_quantity"]) * d(case["base_units_per_commercial_unit"])
                assert invalid != invalid.to_integral_value()
            elif kind == "correction_after_payment":
                balance = d(case["invoice_gross"]) - d(case["paid"]) - d(case["correction_gross"])
                assert max(balance, d(0)) == d(case["expected_open_receivable"])
                assert max(-balance, d(0)) == d(case["expected_customer_credit"])
                assert case["refund_executed"] is False
            elif kind == "partial_payment":
                assert d(case["invoice_gross"]) - d(case["paid"]) == d(case["expected_open_receivable"])
            elif kind == "advance":
                required = d(case["required_advance_gross"])
                first = d(case["first_payment"])
                second = d(case["second_payment"])
                confirmed = first + second
                assert 0 < first < required and second > 0
                assert confirmed == required
                assert d(case["order_gross"]) - required == d(case["expected_final_remaining"])
                assert case["no_payment_releases_delivery"] is (d(0) >= required)
                assert case["first_payment_releases_delivery"] is (first >= required)
                assert case["complete_payment_releases_delivery"] is (confirmed >= required)
                assert case["second_payment_reversal_releases_delivery"] is (confirmed - second >= required)
            elif kind == "return_disposition":
                assert d(case["restock"]) + d(case["damaged_hold"]) == d(case["returned"])
                assert d(case["sellable_before_return"]) + d(case["restock"]) == d(case["expected_sellable"])
                assert d(case["expected_sellable"]) + d(case["damaged_hold"]) == d(case["expected_on_hand_total"])
                assert case["original_delivered"] == case["expected_original_delivered"]
            elif kind == "allocation_race":
                available = d(case["new_available_stock"])
                assert available == d(case["maximum_combined_new_reservation"])
                assert d(case["open_demand_order_a"]) + d(case["open_demand_order_b"]) - available == d(case["expected_further_demand"])
            else:
                raise ValueError(f"Unsupported fixture kind: {kind}")
        except (AssertionError, KeyError, ValueError) as exc:
            errors.append(f"Fixture {case.get('id')}: {type(exc).__name__} {exc}")


def select_task(tasks, states, current, explicit=None):
    running = [t["id"] for t in tasks if states[t["id"]]["status"] == "IN_PROGRESS"]
    if len(running) > 1:
        raise ValueError("More than one task is IN_PROGRESS; reconcile state.")
    by_id = {t["id"]: t for t in tasks}
    if explicit:
        if explicit not in by_id:
            raise ValueError(f"Unknown task: {explicit}")
        if running and running[0] != explicit:
            raise ValueError(f"Finish active task {running[0]} first.")
        if states[explicit]["status"] == "DONE":
            raise ValueError(f"Task {explicit} already DONE; explicitly reconcile status before rework.")
        chosen = explicit
    elif running:
        chosen = running[0]
    elif current and states[current]["status"] in {"TODO", "IN_PROGRESS", "BLOCKED"}:
        chosen = current
    else:
        blocked = [t["id"] for t in tasks if states[t["id"]]["status"] == "BLOCKED"]
        if blocked:
            chosen = blocked[0]
        else:
            chosen = next((t["id"] for t in tasks if states[t["id"]]["status"] == "TODO"
                           and all(states[p]["status"] == "DONE" for p in t["depends_on"])), None)
    if chosen is None:
        return None
    task = by_id[chosen]
    unmet = [p for p in task["depends_on"] if states[p]["status"] != "DONE"]
    return task, states[chosen], unmet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--next", action="store_true", help="Show only the active or next complete task context.")
    mode.add_argument("--task", help="Select one explicit task without bypassing predecessor gates.")
    parser.add_argument("--repo-root", type=Path, help="Also check source anchors and requirement IDs in a real checkout.")
    args = parser.parse_args()
    errors = []

    try:
        manifest = read_json(ROOT / "AP08-MANIFEST.json")
        progress = read_json(ROOT / "STATUS.json")
        baseline = read_json(ROOT / "repo-baseline-inventory.json")
        images = read_json(ROOT / "references/manifest.json")["items"]
        tasks = manifest["tasks"]
        by_id = {t["id"]: t for t in tasks}
        states = {s["id"]: s for s in progress["tasks"]}
        if manifest.get("version") != "2.0" or progress.get("package_version") != "2.0":
            errors.append("Package/status version mismatch: only AP08 v2.0 is supported.")
        if manifest.get("baseline_sha") != progress.get("baseline_sha"):
            errors.append("Manifest and status baseline differ.")
        if len(tasks) != 47:
            errors.append("AP08 v2 must preserve all 47 task IDs.")
        if len(by_id) != len(tasks) or len(states) != len(progress["tasks"]):
            errors.append("Duplicate task/status IDs.")
        if set(states) != set(by_id):
            errors.append("Manifest and status task IDs differ.")
        if progress["current_task"] and progress["current_task"] not in states:
            errors.append("Unknown current_task.")
        baseline_paths = set(baseline["repo_paths"])
        baseline_ids = set(baseline["requirement_ids"])
        read_paths = set()
        for task in tasks:
            path = within(ROOT, task["path"])
            read_paths.add(path)
            body = path.read_text(encoding="utf-8")
            words = len(body.split())
            if words > 260:
                errors.append(f"{task['id']}: {words} words exceeds the 260-word task limit.")
            if words != task["word_count"]:
                errors.append(f"{task['id']}: update word_count after editing the task.")
            if not body.startswith("# " + task["id"] + " ") or "## Umsetzen" not in body or "## Nachweis" not in body:
                errors.append(f"{task['id']}: missing task structure.")
            if (not task.get("studio_scope") or not task.get("studio_requirement")
                    or "contracts/07-studio.md" not in task["contracts"]
                    or task["studio_requirement"] not in body):
                errors.append(f"{task['id']}: missing matching Studio scope/contract.")
            for dep in task["depends_on"]:
                if dep not in by_id or dep == task["id"]:
                    errors.append(f"{task['id']}: invalid predecessor {dep}.")
            for ref in task["contracts"] + ([task["visual_reference"]] if task["visual_reference"] else []):
                if not within(ROOT, ref).is_file():
                    errors.append(f"{task['id']}: missing reference {ref}.")
            for ref in task["repo_paths"]:
                if ref not in baseline_paths:
                    errors.append(f"{task['id']}: source anchor absent from observed baseline: {ref}")
            for ref in task["requirement_refs"]:
                if ref not in baseline_ids:
                    errors.append(f"{task['id']}: unknown original requirement {ref}")
            state = states.get(task["id"])
            if state is None:
                continue
            if state["status"] not in VALID_STATES:
                errors.append(f"{task['id']}: invalid status.")
            if state["status"] == "DONE":
                for field in ("implementation_commit", "evidence_file", "reviewed_at"):
                    if not state.get(field):
                        errors.append(f"{task['id']}: DONE needs {field}.")
                if state.get("evidence_file") and not within(ROOT, state["evidence_file"]).is_file():
                    errors.append(f"{task['id']}: evidence file missing.")
                if any(states.get(p, {}).get("status") != "DONE" for p in task["depends_on"]):
                    errors.append(f"{task['id']}: DONE while a predecessor is not DONE.")
            if state["status"] == "BLOCKED" and not state.get("blocker"):
                errors.append(f"{task['id']}: BLOCKED needs a concrete reason.")
        if set((ROOT / "tasks").glob("*.md")) != read_paths:
            errors.append("Task files do not match manifest exactly.")
        visiting, visited = set(), set()
        def visit(task_id):
            if task_id in visiting:
                raise ValueError(f"Dependency cycle at {task_id}.")
            if task_id in visited:
                return
            visiting.add(task_id)
            for dep in by_id[task_id]["depends_on"]:
                if dep in by_id:
                    visit(dep)
            visiting.remove(task_id)
            visited.add(task_id)
        for task_id in by_id:
            visit(task_id)
        for item in images:
            image_path = within(ROOT, item["path"])
            raw = image_path.read_bytes()
            if hashlib.sha256(raw).hexdigest() != item["sha256"] or len(raw) != item["bytes"]:
                errors.append(f"Image changed: {item['path']}")
        for path in ROOT.rglob("*.md"):
            for ref in re.findall(r"\]\(([^)]+)\)", path.read_text(encoding="utf-8")):
                if ref.startswith(("https://", "http://", "#", "mailto:")):
                    continue
                target = (path.parent / ref.split("#", 1)[0]).resolve()
                if not target.is_relative_to(ROOT) or not target.exists():
                    errors.append(f"Broken local link in {path.relative_to(ROOT)}: {ref}")
        check_fixtures(read_json(ROOT / "fixtures/reference-cases.json"), errors)
        if args.repo_root:
            repo = args.repo_root.resolve()
            catalog_path = repo / "docs/erp/requirements/requirements.json"
            ids = {r["id"] for r in read_json(catalog_path)["requirements"]}
            for task in tasks:
                for path in task["repo_paths"]:
                    if not (repo / path).is_file():
                        errors.append(f"Current repo path drift: {path} (task {task['id']})")
                for ref in task["requirement_refs"]:
                    if ref not in ids:
                        errors.append(f"Current catalog ID drift: {ref}")
        if progress["overall_status"] == "DONE" and any(s["status"] != "DONE" for s in states.values()):
            errors.append("Overall DONE cannot hide unfinished extensions.")
        if errors:
            print(json.dumps({"valid": False, "errors": errors}, ensure_ascii=False, indent=2))
            return 1
        if args.next or args.task:
            chosen = select_task(tasks, states, progress["current_task"], args.task)
            if chosen is None:
                print(json.dumps({"valid": True, "next_task": None, "message": "All tasks are DONE."}))
                return 0
            task, state, unmet = chosen
            print(json.dumps({
                "valid": True, "task": task["id"], "title": task["title"], "status": state["status"],
                "task_file": task["path"], "unmet_predecessors": unmet,
                "external_prerequisites_to_verify": task["external_prerequisites"],
                "blocker": state.get("blocker"), "contracts": task["contracts"],
                "visual_reference": task["visual_reference"], "repo_anchors": task["repo_paths"],
                "studio_scope": task["studio_scope"], "studio_requirement": task["studio_requirement"],
                "instruction": "Read only this task and its references. Finish it fully, record evidence, then end the run."
            }, ensure_ascii=False, indent=2))
            return 2 if unmet else 0
        print(json.dumps({"valid": True, "tasks": len(tasks), "images": len(images),
                          "max_task_words": max(t["word_count"] for t in tasks),
                          "version": manifest["version"], "studio_scoped_tasks": sum(bool(t.get("studio_scope")) for t in tasks),
                          "fixture_cases": len(read_json(ROOT / "fixtures/reference-cases.json")["cases"]),
                          "note": "Package validation only; no application or production verification."},
                         ensure_ascii=False, indent=2))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(json.dumps({"valid": False, "error": str(exc)}, ensure_ascii=False, indent=2))
        return 1


if __name__ == "__main__":
    sys.exit(main())
