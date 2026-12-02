"""Preview source changes and apply an explicitly reviewed import plan."""

from catalog import index, initial_status, json_text
from export_xlsx import is_export, read_export
from source_xlsx import read_source, source_requirement


def import_plan(context, workbook, current, current_statuses):
    old_rows = index(current["requirements"], "id") if current else {}
    old_status = index(current_statuses["entries"], "requirementId") if current_statuses else {}
    from_export = is_export(workbook)
    if from_export:
        candidate, exported_statuses = read_export(workbook)
        context.validate(candidate, exported_statuses)
        pending = index(candidate["requirements"], "id")
        offered_status = index(exported_statuses["entries"], "requirementId")
    else:
        pending = {}
        offered_status = {}
        for requirement_id, row in read_source(workbook).items():
            baseline = context.source.get(requirement_id)
            archive_review = baseline["cells"][9:15] if baseline else ["Nicht geprüft"] * 5 + [None]
            if row["cells"][9:15] != archive_review:
                raise ValueError(
                    f"{requirement_id}: changed Excel review cells. Review status in implementation-status.json."
                )
            incoming = source_requirement(row, context.module_aliases)
            if baseline and requirement_id in old_rows:
                expected = context.baseline[requirement_id]
                incoming = {
                    field: old_rows[requirement_id][field] if value == expected[field] else value
                    for field, value in incoming.items()
                }
            if requirement_id in old_rows:
                for field in ("description", "dependencies"):
                    incoming[field] = old_rows[requirement_id][field]
            incoming["sourceRecord"] = baseline
            pending[requirement_id] = incoming

    required_ids = context.source.keys() | old_rows.keys() if from_export else context.source.keys()
    removed = required_ids - pending.keys()
    if removed:
        raise ValueError(f"import would remove stable requirement IDs: {', '.join(sorted(removed))}")

    new_rows = {key: pending.get(key, item) for key, item in old_rows.items()}
    new_rows.update(pending)
    candidate = {"schemaVersion": 1, "requirements": list(new_rows.values())}
    statuses = {"schemaVersion": 1, "entries": []}
    skipped_status = []
    status_order = dict.fromkeys([*old_status, *new_rows])
    for requirement_id in status_order:
        default = initial_status(requirement_id)
        incoming_status = offered_status.get(requirement_id, default)
        retained_status = old_status.get(requirement_id, default) if current else incoming_status
        if from_export and current and incoming_status != retained_status:
            skipped_status.append(requirement_id)
        statuses["entries"].append(retained_status)
    context.validate(candidate, statuses)

    change_lines = [
        f"= {key}: absent from the source workbook. Retained versioned requirement."
        for key in sorted(old_rows.keys() - pending.keys())
    ]
    additions = [key for key in new_rows if key not in old_rows]
    if current:
        change_lines.extend(f"+ {key}: {new_rows[key]['title']}" for key in additions)
    for requirement_id, before in old_rows.items():
        after = new_rows[requirement_id]
        change_lines.extend(
            f"~ {requirement_id} {field}: {json_text(before[field]).strip()} -> {json_text(value).strip()}"
            for field, value in after.items() if before[field] != value
        )
    for requirement_id in skipped_status:
        change_lines.append(f"= {requirement_id}: incoming Excel status differs. Retained versioned status.")
    changes = sum(new_rows[requirement_id] != old_rows[requirement_id] for requirement_id in old_rows)
    return candidate, statuses, len(additions), changes, change_lines
