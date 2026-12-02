"""Read the source workbook's named requirements table and retain its original cells."""

from openpyxl import load_workbook
from openpyxl.utils.cell import range_boundaries

ORIGINAL_NAME = "Orbit_ERP_Anforderungskatalog.xlsx"
ORIGINAL_SHA256 = "71585d9bfd6e72ab8abad209c53223cff2d53a004b902d12fc20f36e503f2d18"
ORIGINAL_COUNT = 598

SOURCE_HEADERS = (
    "ID", "Modul (Vorschlag)", "Bereich", "Detailbereich", "Anforderung / Feld", "Typ",
    "Priorität", "Arbeitspaket", "Entität / Umsetzungshinweis (Vorschlag)", "Datenbank",
    "Backend / API", "Frontend", "Tests", "Ist-Status", "Ist-Beleg / Codex-Notiz",
    "Orientierungsquelle",
)

SOURCE_TYPES = {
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


def read_source(path):
    workbook = load_workbook(path, keep_links=False)
    try:
        table_sheet = workbook["Anforderungen"]
        table = table_sheet.tables["OrbitAnforderungen"]
        left, header, right, bottom = range_boundaries(table.ref)
        if (left, header, right) != (1, 4, len(SOURCE_HEADERS)):
            raise ValueError(f"{path.name}: unexpected requirements table bounds {table.ref}")
        if tuple(cell.value for cell in table_sheet[header]) != SOURCE_HEADERS:
            raise ValueError(f"{path.name}: requirements headers differ from the documented source layout")
        for row in table_sheet.iter_rows(min_row=bottom + 1):
            if any(cell.value is not None for cell in row):
                raise ValueError(f"{path.name}: data outside the requirements table in row {row[0].row}")

        records = {}
        for row in table_sheet.iter_rows(min_row=header + 1, max_row=bottom, max_col=right):
            for cell in row:
                if cell.value is not None and (cell.data_type != "s" or not isinstance(cell.value, str)):
                    raise ValueError(f"{path.name}: expected literal text in {cell.coordinate}")
                if cell.comment or (cell.hyperlink and cell.column != right):
                    raise ValueError(f"{path.name}: unsupported annotation in {cell.coordinate}")
            values = [cell.value for cell in row]
            requirement_id = values[0]
            if not requirement_id or requirement_id in records:
                raise ValueError(f"{path.name}: missing or duplicate requirement ID at row {row[0].row}")
            link = row[-1].hyperlink
            if link and not link.target:
                raise ValueError(f"{path.name}: unsupported source hyperlink in {row[-1].coordinate}")
            records[requirement_id] = {
                "row": row[0].row,
                "cells": values,
                "sourceUrl": link.target if link else None,
            }
        return records
    except KeyError as error:
        raise ValueError(f"{path.name}: missing source sheet or table {error}") from error
    finally:
        workbook.close()


def source_requirement(record, module_aliases):
    (requirement_id, module_label, domain, section, title, source_type, priority,
     work_package, hint, *review_and_source) = record["cells"]
    if not module_label:
        raise ValueError(f"{requirement_id}: missing module in source row {record['row']}")
    try:
        modules = [module_aliases[token] for token in module_label.split(" / ")]
        requirement_type = SOURCE_TYPES[source_type]
    except KeyError as error:
        raise ValueError(f"{requirement_id}: unmapped Excel module or type {error}") from error
    source_label = review_and_source[-1]
    if record["sourceUrl"] and not source_label:
        raise ValueError(f"{requirement_id}: source hyperlink is missing its label")
    return {
        "id": requirement_id,
        "domain": domain,
        "section": section,
        "title": title,
        "description": None,
        "priority": priority,
        "modules": modules,
        "workPackage": work_package,
        "type": requirement_type,
        "dependencies": [],
        "implementationHint": hint,
        "sources": [{"label": source_label, "url": record["sourceUrl"]}] if source_label else [],
        "sourceRecord": record,
    }
