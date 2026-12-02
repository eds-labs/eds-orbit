"""Summarize the ERP catalog and its reviewed implementation status."""

from collections import Counter
from html import escape

from catalog import LAYERS, STATUS_VALUES

LAYER_LABELS = {"database": "Database", "backend": "Backend", "frontend": "Frontend", "tests": "Tests"}


def build_report(catalog, statuses, modules, work_packages):
    requirements = catalog["requirements"]
    entries = statuses["entries"]
    module_labels = {item["id"]: item["label"] for item in modules["modules"]}
    package_labels = {item["id"]: item["label"] for item in work_packages["workPackages"]}
    module_counts = Counter(key for item in requirements for key in item["modules"])
    priority_counts = Counter(item["priority"] for item in requirements)
    package_counts = Counter(item["workPackage"] for item in requirements)

    return {
        "totalRequirements": len(requirements),
        "byModule": {key: module_counts[key] for key in module_labels},
        "byDomain": dict(sorted(Counter(item["domain"] for item in requirements).items())),
        "byPriority": {key: priority_counts[key] for key in ("P1", "P2", "P3")},
        "byWorkPackage": {key: package_counts[key] for key in package_labels},
        "moduleLabels": module_labels,
        "workPackageLabels": package_labels,
        "progress": {layer: _layer_progress(entries, layer) for layer in LAYERS},
        "blocked": _ids(entries, lambda states: "blocked" in states),
        "notReviewed": _ids(entries, lambda states: "not_reviewed" in states),
        "fullyVerified": _ids(entries, _is_fully_verified),
    }


def _layer_progress(entries, layer):
    counts = Counter(entry["status"][layer] for entry in entries)
    applicable = len(entries) - counts["not_applicable"]
    verified = counts["verified"]
    implemented = counts["implemented"] + verified
    return {
        "statusCounts": {state: counts[state] for state in STATUS_VALUES},
        "applicable": applicable,
        "implemented": implemented,
        "verified": verified,
        "implementedPercent": _percent(implemented, applicable),
        "verifiedPercent": _percent(verified, applicable),
    }


def _percent(count, applicable):
    return round(100 * count / applicable, 2) if applicable else None


def _ids(entries, matches):
    return sorted(
        entry["requirementId"] for entry in entries if matches(set(entry["status"].values()))
    )


def _is_fully_verified(states):
    return "verified" in states and states <= {"verified", "not_applicable"}


def markdown_report(report):
    lines = [
        "# Orbit ERP requirements progress",
        "",
        f"Total requirements **{report['totalRequirements']}**",
        "",
        "## Catalog distribution",
        "",
    ]
    lines.extend(_distribution("Module", report["byModule"], report["moduleLabels"]))
    lines.extend(_distribution("Domain", report["byDomain"]))
    lines.extend(_distribution("Priority", report["byPriority"]))
    lines.extend(_distribution("Work package", report["byWorkPackage"], report["workPackageLabels"]))
    lines.extend([
        "Module totals count every assignment, so a single requirement can contribute to multiple modules.",
        "",
        "## Implementation progress",
        "",
        "| Layer | Applicable | Implemented | Verified |",
        "| --- | ---: | ---: | ---: |",
    ])
    for layer, metrics in report["progress"].items():
        implemented = _display_metric(metrics["implemented"], metrics["implementedPercent"])
        verified = _display_metric(metrics["verified"], metrics["verifiedPercent"])
        lines.append(f"| {LAYER_LABELS[layer]} | {metrics['applicable']} | {implemented} | {verified} |")
    lines.extend([
        "",
        "Applicable excludes `not_applicable`. Implemented includes `implemented` and `verified`.",
        "The percentage is shown as — when a layer has zero applicable requirements.",
        "",
        "| Layer | " + " | ".join(f"`{state}`" for state in STATUS_VALUES) + " |",
        "| --- |" + " ---: |" * len(STATUS_VALUES),
    ])
    for layer, metrics in report["progress"].items():
        counts = " | ".join(str(metrics["statusCounts"][state]) for state in STATUS_VALUES)
        lines.append(f"| {LAYER_LABELS[layer]} | {counts} |")
    lines.extend(["", "## Requirements by review state", ""])
    for key, label in (
        ("blocked", "Blocked in at least one layer"),
        ("notReviewed", "Awaiting review in at least one layer"),
        ("fullyVerified", "Verified in every applicable layer"),
    ):
        ids = report[key]
        lines.extend([f"### {label} ({len(ids)})", ""])
        if ids:
            lines.extend(f"- {group}" for group in _id_rows(ids))
        lines.append("")
    lines.append("A fully verified requirement has at least one applicable and verified layer.")
    return "\n".join(lines) + "\n"


def _distribution(label, counts, labels=None):
    lines = [f"| {label} | Requirements |", "| --- | ---: |"]
    for key, count in counts.items():
        name = f"{labels[key]} (`{key}`)" if labels else key
        lines.append(f"| {_table_text(name)} | {count} |")
    return [*lines, ""]


def _table_text(value):
    return escape(value, quote=False).replace("|", "\\|").replace("\n", " ").replace("\r", " ")


def _display_metric(count, percent):
    return f"{count} ({percent:g}%)" if percent is not None else "—"


def _id_rows(ids):
    return [
        ", ".join(f"`{identifier}`" for identifier in ids[index:index + 12])
        for index in range(0, len(ids), 12)
    ]
