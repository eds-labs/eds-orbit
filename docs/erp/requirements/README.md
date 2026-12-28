# Orbit ERP requirements catalog

The versioned JSON documents are the source of truth for the ERP backlog and its review status. The original workbook records the December 1, 2026 baseline. It contains 598 distinct requirements in the named table OrbitAnforderungen on the Anforderungen sheet, range A4:P602. The header occupies row 4 and the requirements occupy rows 5–602. The byte-for-byte archive and all five original worksheets are available in [Orbit_ERP_Anforderungskatalog.xlsx](Orbit_ERP_Anforderungskatalog.xlsx).

| File | Contents |
| --- | --- |
| [requirements.json](requirements.json) | Business requirements and original row provenance |
| [requirements.schema.json](requirements.schema.json) | JSON Schema 2020-12 for the requirements and shared definitions for the companion documents |
| [modules.json](modules.json) | The 13 Excel modules, their original descriptions, accepted Excel aliases, Orbit references, and open boundaries |
| [work-packages.json](work-packages.json) | Original AP00 through AP07 and the versioned AP08 Sales package |
| [implementation-status.json](implementation-status.json) | Review state and evidence by requirement ID |
| [CHANGELOG.md](CHANGELOG.md) | Reviewed catalog changes and source versions |

See the [ERP rollout roadmap](../ROADMAP.md) for pilot acceptance and project activation gates.

## Requirements and original cells

All JSON collections declare schemaVersion. Each requirement contains a stable ID, the German domain, section, and title, its priority and work package, and one or more module keys. Imported requirements retain their original IDs. The Excel source can associate a requirement with several modules. The module keys retain that order. Their source labels and abbreviations can be resolved through modules.json.

| JSON field | Original or meaning |
| --- | --- |
| id | ID |
| domain, section, title | Bereich, Detailbereich, Anforderung / Feld |
| description | Optional detailed description. The initial import leaves it null because the source has no dedicated description column. |
| priority, workPackage | Priorität, Arbeitspaket |
| modules | Tokens from Modul (Vorschlag), split on a spaced slash and mapped to local catalog IDs. The aliases are Verkauf, BI, and Service. |
| type | Stable machine-readable type derived from Typ |
| dependencies | Explicit references to reviewed requirement IDs. The initial import leaves each array empty because the source provides no structured requirement dependencies. An empty array records the absence of confirmed references. |
| implementationHint | Entität / Umsetzungshinweis (Vorschlag), preserved verbatim as a proposal |
| sources | Orientierungsquelle label and its actual hyperlink target, if present. Sources document the origin of a proposal. Implementation evidence belongs in implementation-status.json. |
| sourceRecord | Immutable original Excel row number, all 16 cell values in order, and the source hyperlink target. New JSON requirements use null. |

The order of sourceRecord.cells is ID, Modul (Vorschlag), Bereich, Detailbereich, Anforderung / Feld, Typ, Priorität, Arbeitspaket, Entität / Umsetzungshinweis (Vorschlag), Datenbank, Backend / API, Frontend, Tests, Ist-Status, Ist-Beleg / Codex-Notiz, Orientierungsquelle. The original status values and blank notes remain available in this snapshot. The dedicated status file starts all four layers at not_reviewed.

| Excel type | JSON type |
| --- | --- |
| Stammdatum | master_data |
| Relation | relation |
| Geschäftslogik | business_logic |
| Berechnung | calculated_field |
| Konfiguration | configuration |
| Workflow | workflow |
| Integration | integration |
| Auswertung | reporting |
| UI | user_interface |
| Architektur | architecture |
| Historie | audit_history |

The schema also supports security and infrastructure for reviewed classifications. These keys have no direct label in the original Excel type list.

## Priorities

| Priority | Meaning in the source workbook |
| --- | --- |
| P1 | Essential ERP functionality or a technical foundation. A legal obligation requires its own evidence. |
| P2 | Expanded functionality for professional use and more advanced workflows. |
| P3 | Specialized, optional, or later functionality. |

## Modules and work packages

The workbook module labels describe the intended business scope. The cross-references in modules.json point to the [Orbit module contract](../../../packages/module-contracts/src/catalog.ts) and its [architecture documentation](../../architecture/MODULE_CATALOG.md). The alignment values are corresponds for a direct architectural counterpart, planned for a planned Orbit entry, overlap for shared or unresolved responsibility, and open for an unresolved mapping. These mappings are documentation. Orbit's runtime module contract and activation rules own licensing.

Each workbook work-package assignment is preserved. AP00 has zero direct requirement assignments and covers the comparison of the entire catalog with the current repository. AP00 and AP05 retain their differing workbook titles in sourceLabel. The remaining fields in each imported work-package entry retain the wording of the original implementation plan, including the workbook's initial status. AP08 is a later JSON addition and has no workbook label or status.

## Implementation status

Each requirement has one row with the four independent dimensions database, backend, frontend, and tests.

| Status | Meaning |
| --- | --- |
| not_reviewed | Awaiting a recorded comparison or implementation review. |
| missing | Reviewed and absent within the layer. |
| partial | Reviewed and present for only part of the requirement. |
| implemented | Implementation identified with a recorded reference. Acceptance verification is pending. |
| verified | Acceptance checked with reproducible evidence for the layer. |
| blocked | Progress depends on a named blocker. |
| not_applicable | A documented decision makes the layer unnecessary for the requirement. |
| deferred | A documented decision defers work. |

Record a code path and symbol, test command and result, or a link to durable evidence. Identify the layer covered by each item and include the reviewed commit where practical. Related issues and pull requests can link the work. Use notes for decisions, scope limits, and blockers. Changed layer statuses require evidence or notes. A verified layer also requires evidence and an RFC 3339 lastReviewedAt timestamp. A not_applicable layer requires a rationale in notes. Reviewers assess whether the recorded evidence actually covers the requirement and layer.

## Running the tools

Run from the Orbit repository root with Python 3.12 or newer on Linux or macOS. The CLI uses advisory file locking and the same dependency list as Framework Check CI.

~~~sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements-validation.txt
python3 scripts/erp-requirements/cli.py --help
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
python3 scripts/erp-requirements/cli.py report --format json
python3 scripts/erp-requirements/cli.py export /tmp/orbit-erp-review.xlsx
~~~

Validate checks all four data documents against the shared schema. It also checks unique IDs, module and work-package references, one status entry per requirement, dependencies and cycles, review evidence metadata, the original workbook hash, and the presence and exact provenance of all 598 original IDs. [Framework Check](../../../.github/workflows/framework-check.yml) runs validation and the ERP catalog unit tests.

The export contains a filterable requirements worksheet with the four status columns, evidence, and notes, plus a separate filterable worksheet for the original cells. Columns labelled (JSON) carry arrays to preserve multi-module assignments, dependencies, sources, and the evidence fields. Use an unused .xlsx path. The original workbook remains available for its planning, legends, and other source worksheets.

Reports count every module assignment, so the module counts can add up to more than the number of requirements. For each layer the denominator includes every requirement except rows explicitly marked not_applicable for that layer. The implementation percentage counts implemented and verified. The verification percentage counts verified. A layer with zero applicable requirements has an undefined percentage. An ID is listed as blocked or awaiting review if any layer has the respective state. A fully verified ID has at least one verified layer and all its other layers are verified or documented as not_applicable.

## Adding and changing requirements

1. Confirm the scope, module owner, existing IDs and work-package assignment. Give an approved new requirement an unused stable ID and add it to requirements.json with source references and sourceRecord set to null.
2. Add its entry in implementation-status.json with four not_reviewed states, empty evidence, links and notes, and lastReviewedAt set to null.
3. For edits to existing requirements, keep the same ID and archived sourceRecord. Record the approved business changes and their reference in CHANGELOG.md. For implementation or review changes, update the status and evidence in the same change as the ERP implementation.
4. Validate and review the diff. Resolve ownership or dependency changes against the existing Orbit architecture before recording them.

## Controlled Excel import

Use a reviewed working copy of the workbook for proposed changes. The default import previews the archived workbook. Passing another path accepts the original workbook layout or the CLI export format.

~~~sh
python3 scripts/erp-requirements/cli.py import /tmp/orbit-erp-review.xlsx
python3 scripts/erp-requirements/cli.py import /tmp/orbit-erp-review.xlsx --apply 'PLAN_SHA256'
python3 scripts/erp-requirements/cli.py validate
~~~

Inspect the field-level preview and substitute the displayed Plan SHA-256 for PLAN_SHA256. The digest binds the proposed result to the current requirements and status files. Any edit to those files invalidates an earlier preview. Review the Git diff after applying the plan and document the catalog change.

An import requires every archived ID to be present. An original-layout workbook may omit newer IDs. The preview lists those IDs and keeps their versioned entries. Cells that still match the archive preserve curated JSON values. Changed workbook cells are proposed explicitly. Description and structured dependencies remain JSON-owned. Review changes in the original workbook layout are rejected with directions to the status JSON. An exported workbook represents the full catalog, so it must also contain the newer IDs. Its preview shows all catalog changes and identifies divergent review rows. An import into an existing catalog retains every versioned status by ID and initializes added IDs as not_reviewed.

For an isolated recreation, use --catalog-dir before the subcommand. Copy the archived workbook, schema, modules, and work-package definitions to the destination first. Importing the original initializes the 598 review entries. Importing an exported workbook into a directory awaiting both JSON documents restores the reviewed status after validation and explicit plan approval.

If a write is interrupted, the command prints the digest needed to resume when it detects the pending plan. Run import --apply with that same digest. The resume step checks both target files before finishing. If either changed externally after interruption, reconcile against the pending plan and the Git version before continuing.

## AP00 review and AP01 plan

The AP00 evidence traces each catalog ID across database, backend, frontend and tests. The implementation status file retains the current evaluations. See the [gap analysis](gap-analysis.md), [module ownership](module-ownership.md), [data model](data-model.md), [AP01 implementation plan](implementation-plan.md) and [AP00 report snapshot](audit/ap00/progress.md).

[AP01.1 implementation and verification](ap01-1-identity-units.md) records the first identity and unit slice, its preflight and the remaining integration boundaries.

AP02 execution is tracked in [AP02 progress](ap02-progress.md), with the [imported plan](orbit-erp-ap02/START-TASK.md) and [local acceptance report](ap02-final-review.md). The [AP02-UX report](ap02-ux-verification.md) records the follow-up customer and supplier workflows.

The [ERP navigation, dashboard and favorites package](navigation-dashboard-favorites.md)
records its own route mapping and verification for UX-003 and UX-006.

[Orbit Studio 01](../../ORBIT_STUDIO.md) adds project-scoped form layouts for
the full Inventory article master-data area. The reference maps to ART-001–003,
ART-005–007, ART-017 and ART-025. It covers the Inventory slice of CF-018 and integrates
with the UX-006 record workspace and UX-015 permission boundaries.

[AP08 v2.0 Sales and order processing](orbit-erp-ap08/START-TASK.md) tracks
implementation separately by task. Its [execution baseline and crosswalk](orbit-erp-ap08/EXECUTION-BASELINE.md)
map existing catalog references, new Sales requirements and external gates.

[AP08-UX](orbit-erp-ap08-ux/AP08-UX.md) tracks the Sales workspace follow-up in
a [separate status log](orbit-erp-ap08-ux/STATUS.json). Its navigation evidence
covers the Sales slice of SAL-001, UX-006 and UX-015. AP08 v2 keeps its own
completion history and Commerce dependencies.
