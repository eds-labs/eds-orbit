# ERP requirements changelog

## 2026-12-11 — AP08.00 Sales package v2.0

- Registered AP08 as the Sales and order-processing package with Orbit Studio.
- Added SAL-001 through SAL-023 from the approved AP08 v2.0 task scope with
  precise task provenance and an initial review status for each layer.
- Preserved all 598 original IDs, their workbook provenance, original work
  package assignments and existing review entries. The workbook remains unchanged.
- See the [AP08 execution baseline and crosswalk](orbit-erp-ap08/EXECUTION-BASELINE.md)
  for existing references, new Sales requirements and outstanding prerequisites.

## 2026-12-02 — Baseline import

- Archived the original December 1 workbook and imported all 598 requirement IDs with their original German text, 16 source cells, and 473 source hyperlink targets.
- Preserved 13 workbook module definitions and eight work packages. Recorded Orbit module cross-references and open ownership questions.
- Initialized each of the 598 review records to not_reviewed in database, backend, frontend, and tests.
- Added deterministic import previews, Excel export, validation, progress reporting, and Framework Check CI coverage.
