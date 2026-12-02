"""Read and write the versioned Excel exchange format for the ERP catalog."""

import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import IllegalCharacterError

from catalog import LAYERS
from source_xlsx import SOURCE_HEADERS


REQUIREMENTS_SHEET = "Anforderungen"
SOURCE_SHEET = "Excel-Originalzeilen"
EXPORT_PREFIX = "Orbit ERP · Katalogexport"
EXPORT_MARKER = f"{EXPORT_PREFIX} v1"
REQUIREMENT_HEADER_ROW = 3

REQUIREMENT_COLUMNS = (
    ("id", "ID", 19),
    ("title", "Anforderung / Feld", 44),
    ("domain", "Bereich", 24),
    ("section", "Detailbereich", 29),
    ("priority", "Priorität", 12),
    ("modules", "Module (JSON)", 35),
    ("workPackage", "Arbeitspaket", 15),
    ("type", "Typ", 21),
    ("description", "Beschreibung", 48),
    ("implementationHint", "Umsetzungshinweis", 48),
    ("dependencies", "Abhängigkeiten (JSON)", 28),
    ("sources", "Orientierungsquellen (JSON)", 56),
)
LAYER_COLUMNS = (
    ("Datenbank", 16),
    ("Backend / API", 16),
    ("Frontend", 16),
    ("Tests", 16),
)
STATUS_COLUMNS = (
    ("evidence", "Nachweise (JSON)", 52),
    ("relatedIssues", "Issues (JSON)", 25),
    ("relatedPullRequests", "Pull Requests (JSON)", 25),
    ("notes", "Review-Notizen (JSON)", 50),
    ("lastReviewedAt", "Zuletzt geprüft", 25),
)
SOURCE_COLUMNS = (
    ("Katalog-ID", 18),
    ("Excel-Zeile", 12),
    ("Orientierungslink", 47),
    *zip(SOURCE_HEADERS, (18, 32, 22, 28, 44, 22, 12, 15, 47, 17, 17, 17, 17, 17, 45, 45), strict=True),
)
JSON_COLUMNS = {
    "modules", "dependencies", "sources", "evidence", "relatedIssues",
    "relatedPullRequests", "notes",
}
CURRENT_COLUMNS = (
    tuple((label, width) for _, label, width in REQUIREMENT_COLUMNS)
    + LAYER_COLUMNS
    + tuple((label, width) for _, label, width in STATUS_COLUMNS)
)


def write_export(path, catalog, statuses):
    """Write a filterable workbook with literal text and immutable Excel source rows."""
    path = Path(path)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = REQUIREMENTS_SHEET
    sheet.append([EXPORT_MARKER])
    sheet["A1"].font = Font(name="Arial", size=14, bold=True, color="183652")
    sheet.append(["Felder mit (JSON) enthalten Arrays. Die Spalten ab Datenbank enthalten den Review-Stand."])
    sheet["A2"].font = Font(name="Arial", size=10, color="41566A")
    sheet.append([label for label, _ in CURRENT_COLUMNS])

    source = workbook.create_sheet(SOURCE_SHEET)
    source.append([label for label, _ in SOURCE_COLUMNS])
    status_by_id = {entry["requirementId"]: entry for entry in statuses["entries"]}

    source_row = 2
    for row_number, requirement in enumerate(catalog["requirements"], REQUIREMENT_HEADER_ROW + 1):
        identifier = requirement["id"]
        entry = status_by_id[identifier]
        current_values = [
            *(_encode(key, requirement[key]) for key, _, _ in REQUIREMENT_COLUMNS),
            *(entry["status"][layer] for layer in LAYERS),
            *(_encode(key, entry[key]) for key, _, _ in STATUS_COLUMNS),
        ]
        _write_row(sheet, row_number, current_values)
        record = requirement["sourceRecord"]
        if record is not None:
            source_values = [identifier, record["row"], record["sourceUrl"], *record["cells"]]
            _write_row(source, source_row, source_values)
            source_row += 1

    _style_sheet(sheet, REQUIREMENT_HEADER_ROW, CURRENT_COLUMNS, "D4")
    _style_sheet(source, 1, SOURCE_COLUMNS, "B2")
    _save_workbook(workbook, path)


def _encode(key, value):
    if key in JSON_COLUMNS:
        return json.dumps(value, ensure_ascii=False, separators=(", ", ": "))
    return value


def _write_row(sheet, row_number, values):
    for index, value in enumerate(values, 1):
        try:
            if isinstance(value, str) and len(value.encode("utf-16-le")) > 2 * 32767:
                raise ValueError("Text exceeds the Excel cell limit of 32,767 characters.")
            cell = sheet.cell(row_number, index, value=value)
        except (IllegalCharacterError, ValueError) as error:
            location = f"{sheet.title}!{get_column_letter(index)}{row_number}"
            raise ValueError(f"{location}: cannot write this value as Excel text. {error}") from error
        if isinstance(value, str):
            cell.data_type = "s"
            cell.number_format = "@"


def _style_sheet(sheet, header_row, columns, freeze_panes):
    sheet.freeze_panes = freeze_panes
    sheet.auto_filter.ref = f"A{header_row}:{get_column_letter(len(columns))}{sheet.max_row}"
    sheet.sheet_format.defaultRowHeight = 24
    sheet.sheet_view.showGridLines = False
    sheet.row_dimensions[header_row].height = 30
    header_fill = PatternFill("solid", fgColor="183652")
    header_font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
    text_font = Font(name="Arial", size=10, color="173047")
    band_fill = PatternFill("solid", fgColor="EDF4FA")
    align = Alignment(vertical="center", wrap_text=True)

    for index, (_, width) in enumerate(columns, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    for cell in sheet[header_row]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = align
    for row in sheet.iter_rows(min_row=header_row + 1):
        for cell in row:
            cell.font = text_font
            cell.alignment = align
            if (cell.row - header_row) % 2 == 0:
                cell.fill = band_fill


def _save_workbook(workbook, path):
    with NamedTemporaryFile(dir=path.parent, suffix=".xlsx", delete=False) as stream:
        temporary = Path(stream.name)
    try:
        workbook.save(temporary)
        os.link(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
        workbook.close()


def is_export(path):
    workbook = load_workbook(path, read_only=True, keep_links=False)
    try:
        if SOURCE_SHEET in workbook:
            return True
        if REQUIREMENTS_SHEET not in workbook:
            return False
        marker = workbook[REQUIREMENTS_SHEET]["A1"].value
        return isinstance(marker, str) and marker.startswith(EXPORT_PREFIX)
    finally:
        workbook.close()


def read_export(path):
    """Reconstruct catalog and status values from an exported workbook."""
    workbook = load_workbook(path, read_only=True, keep_links=False)
    try:
        if REQUIREMENTS_SHEET not in workbook or SOURCE_SHEET not in workbook:
            raise ValueError("Export is missing its requirements or original rows sheet.")
        sheet = workbook[REQUIREMENTS_SHEET]
        if sheet["A1"].value != EXPORT_MARKER:
            raise ValueError("Unsupported or missing ERP Excel export version marker.")
        records = _read_source_rows(workbook[SOURCE_SHEET])
        requirements, entries = _read_current_rows(sheet, records)
        if records:
            raise ValueError(f"Original rows have no requirement in the export: {', '.join(sorted(records))}")
        return (
            {"schemaVersion": 1, "requirements": requirements},
            {"schemaVersion": 1, "entries": entries},
        )
    finally:
        workbook.close()


def _rows(sheet, header_row, columns):
    rows = sheet.iter_rows(min_row=header_row)
    header = next(rows, ())
    expected = [label for label, _ in columns]
    if [cell.value for cell in header[:len(expected)]] != expected:
        raise ValueError(f"{sheet.title}: expected the exported columns in their original order.")

    _check_extra_cells(sheet, header[len(expected):])
    for row in rows:
        _check_extra_cells(sheet, row[len(expected):])
        cells = row[:len(expected)]
        if any(cell.value is not None or cell.data_type == "inlineStr" for cell in cells):
            yield cells


def _check_extra_cells(sheet, cells):
    for cell in cells:
        if cell.value is not None or cell.data_type == "inlineStr":
            raise ValueError(f"{sheet.title}!{cell.coordinate}: value outside the exported columns.")


def _read_text(sheet, cell):
    if cell.value is None:
        return "" if cell.data_type == "inlineStr" else None
    if cell.data_type == "s" and isinstance(cell.value, str):
        return cell.value
    raise ValueError(f"{sheet.title}!{cell.coordinate}: expected literal text.")


def _read_source_rows(sheet):
    records = {}
    for row in _rows(sheet, 1, SOURCE_COLUMNS):
        identifier = _read_text(sheet, row[0])
        if not identifier:
            raise ValueError(f"{sheet.title}: a source row is missing its requirement ID.")
        if identifier in records:
            raise ValueError(f"{sheet.title}: repeated source row for {identifier}.")
        if type(row[1].value) is not int:
            raise ValueError(f"{sheet.title}: expected the original Excel row number for {identifier}.")
        records[identifier] = {
            "row": row[1].value,
            "sourceUrl": _read_text(sheet, row[2]),
            "cells": [_read_text(sheet, cell) for cell in row[3:]],
        }
    return records


def _decode(sheet, cell, key):
    value = _read_text(sheet, cell)
    if key not in JSON_COLUMNS:
        return value
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError) as error:
        location = f"{sheet.title}!{cell.coordinate}" if cell.value is not None else sheet.title
        raise ValueError(f"{location}: expected JSON in the {key} column.") from error


def _read_current_rows(sheet, records):
    requirements = []
    entries = []
    seen = set()
    for row in _rows(sheet, REQUIREMENT_HEADER_ROW, CURRENT_COLUMNS):
        cells = iter(row)
        requirement = {
            key: _decode(sheet, next(cells), key) for key, _, _ in REQUIREMENT_COLUMNS
        }
        identifier = requirement["id"]
        if not identifier:
            raise ValueError(f"{sheet.title}: a row is missing its requirement ID.")
        if identifier in seen:
            raise ValueError(f"{sheet.title}: repeated requirement ID {identifier}.")
        seen.add(identifier)
        requirement["sourceRecord"] = records.pop(identifier, None)
        requirements.append(requirement)
        entries.append({
            "requirementId": identifier,
            "status": {layer: _read_text(sheet, next(cells)) for layer in LAYERS},
            **{key: _decode(sheet, next(cells), key) for key, _, _ in STATUS_COLUMNS},
        })
    return requirements, entries
