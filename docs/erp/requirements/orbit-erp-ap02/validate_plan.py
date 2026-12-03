#!/usr/bin/env python3
"""Read-only validation of the plan against the live ERP requirement catalog."""
import json
import sys
from collections import Counter
from pathlib import Path

manifest = json.loads((Path(__file__).parent / "AP02-MANIFEST.json").read_text(encoding="utf-8"))
if len(sys.argv) != 2:
    sys.exit("Usage: python3 validate_plan.py <repo-root>")
repo = Path(sys.argv[1])
try:
    catalog = json.loads((repo / manifest["catalogPath"]).read_text(encoding="utf-8"))
except (OSError, ValueError) as exc:
    sys.exit(f"Cannot read repository catalog: {exc}")
actual = [r for r in catalog["requirements"] if r["workPackage"] == "AP02"]
actual_ids = [r["id"] for r in actual]
plan_ids = [i for p in manifest["packages"] for i in p["primaryRequirementIds"]]
index = manifest["requirements"]
index_ids = [r["id"] for r in index]
errors = []
for label, ids in (("catalog", actual_ids), ("tasks", plan_ids), ("index", index_ids)):
    duplicates = sorted(k for k, v in Counter(ids).items() if v != 1)
    if duplicates:
        errors.append(f"Duplicate IDs in {label}: {duplicates}")
if set(actual_ids) != set(plan_ids):
    errors.append(f"Missing in tasks: {sorted(set(actual_ids) - set(plan_ids))}; extra: {sorted(set(plan_ids) - set(actual_ids))}")
if set(index_ids) != set(plan_ids):
    errors.append("Index and task IDs differ")
if len(actual_ids) != manifest["requirementCount"]:
    errors.append(f"Catalog count changed: {len(actual_ids)} vs {manifest['requirementCount']}")
actual_by_id = {r["id"]: r for r in actual}
owners = {i: p["id"] for p in manifest["packages"] for i in p["primaryRequirementIds"]}
for r in index:
    src = actual_by_id.get(r["id"])
    if src and (src.get("title") != r["title"] or src.get("priority") != r["priority"]):
        errors.append(f"Title/priority drift: {r['id']}")
    if owners.get(r["id"]) != r["ownerTask"]:
        errors.append(f"Owner mismatch: {r['id']}")
seen = set()
for p in manifest["packages"]:
    if set(p["dependsOn"]) - seen:
        errors.append(f"Dependency order invalid: {p['id']}")
    if not (Path(__file__).parent / p["task"]).is_file():
        errors.append(f"Missing task: {p['task']}")
    seen.add(p["id"])
if manifest["executionOrder"] != [p["id"] for p in manifest["packages"]]:
    errors.append("Execution order differs from packages")
if errors:
    print("PLAN DRIFT / INVALID:")
    for e in errors:
        print("-", e)
    sys.exit(1)
print(f"OK: {len(actual_ids)} AP02 requirements, exactly one primary task per ID; {len(seen)} task files in dependency order.")
print("This validates planning coverage only, not implementation or test status.")
