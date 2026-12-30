# ERP requirements changelog

## 2026-12-30 — AP08-WF.09.1 internal Commerce acceptance

- Recorded all 19 internal scenarios and the two verified corrections in the [process acceptance matrix](ap08-wf09-1-internal-commerce-acceptance.md#acceptance-matrix). It includes AP06.10 evidence reuse, authorized reservations, native delivery and Finance records, returns and ERP access.
- Updated EC-019, EC-022, SAL-013 and SAL-019 against the simulator, native ledger and ERP UI evidence. AP08.38 and AP08.39 have local acceptance. WF.09.2 tracks the remaining external connector work.

## 2026-12-29 — AP04.13 native Sales reservation expiry

- Added [local BST-026 closeout evidence](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.13_IMPLEMENTATION.md) for reservation policy, verified expiry, authorized reallocation, and worker restart. Commerce pilot acceptance remains a separate milestone.

## 2026-12-28 — AP06.00–06 Orbit Commerce integration

- Integrated the architecture and six implementation packages for Commerce into main with all Commerce flags off.
- Recorded the [AP06.06 stock and reservation evidence](orbit-erp-ap06/AP06.06.md#main-integration-and-release-boundary) for BST-017, BST-026, EC-013–015, EC-025–028 and EC-030–032.
- Tracked Studio, connector pilot and native handoff acceptance in the [ERP roadmap](../ROADMAP.md).

## 2026-12-28 — AP06.05 Commerce channel pricing

- Added [AP06.05 local implementation evidence](orbit-erp-ap06/AP06.05.md) for EC-010, EC-025, EC-028, PRE-015, PRE-016 and PRE-023.

## 2026-12-28 — AP06.04 Commerce channel catalog and taxonomy

- Added [AP06.04 implementation and validation evidence](orbit-erp-ap06/AP06.04.md) for ART-033, EC-008, EC-009, EC-011, EC-012, EC-025 and EC-028.

## 2026-12-27 — AP06.03 Commerce article assignments and listings

- Recorded channel assignments, variant inheritance, listing identity and publication observations with the article-listing synchronization feed.
- Added [AP06.03 implementation and validation evidence](orbit-erp-ap06/AP06.03.md) for EC-002–007, EC-025 and EC-028.

## 2026-12-27 — AP06.02 Commerce channels

- Recorded Orbit connector installations, platform accounts, sales channels, discovery and the common channel-profile synchronization stream for EC-001 and EC-023–028.
- Published the versioned machine control-plane contract and the local [AP06.02 evidence](orbit-erp-ap06/AP06.02.md).

## 2026-12-27 — AP06.01 Commerce foundation

- Recorded the registered Commerce foundation and its review evidence for EC-001, EC-026 and EC-028.
- Recorded the approved follow-up contracts for customer creation, discovery, channel release, domain synchronization, scoped price and media access, and online inventory allocation in [AP06.01](orbit-erp-ap06/AP06.01.md).
- Preserved the original catalog IDs and workbook provenance. Channel records and end-to-end integrations remain in the subsequent package acceptance scope.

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
