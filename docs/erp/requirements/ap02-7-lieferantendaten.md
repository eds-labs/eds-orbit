# AP02.7 — Supplier data and interfaces

Status `partial`. AP02.5 supplies persisted supplier/article identities and source versions. A scoped CSV preview validates and matches a local file against those links. Feed profiles, staging, price approvals, stock observations, scheduler and external adapters remain open. The repository source review used `61a2e92982f4fe27347eab8d4c47479413c8332c`.

## Existing infrastructure and boundaries

| Source | Reuse for supplier data | Boundary |
| --- | --- | --- |
| [CRM identity CSV](../../../apps/api/src/modules/crm/client-records.ts) and [Ads connector CSV](../../../packages/connectors/src/csv.ts) | `csv-parse/sync` is a direct dependency. Both workflows illustrate restricted headers, previews or row-level validation. | CRM CSV maps company/contact identity. Ads CSV maps ad metrics. Neither is an authorized supplier-item ingestion or pricing service. |
| [Project connections](../../../apps/api/src/platform/connections/project-connections.ts) and [secret store](../../../apps/api/src/platform/connections/project-secrets.ts) | Store scoped connection metadata and reference secrets by ID through the owning provider. | Existing connectors supply no supplier API, SFTP or EDI contract. Parameterized fixtures can run locally when a transport is specified. |
| [Platform files](../../../apps/api/src/platform/files/files.ts) | Bind a staged upload to the project and source owner before parsing, with retention and source permissions. | Upload and document permissions alone do not authorize Purchasing writes. Keep raw file contents out of logs, audit entries and price summaries. |
| [Jobs and retries](../../../apps/api/src/platform/jobs/enqueue.ts), [job module access](../../../apps/api/src/platform/jobs/module-access.ts), [scheduler](../../../apps/api/src/platform/jobs/scheduler.ts) | Register a Purchasing-owned job after the source/apply contract exists. Recheck effective module and user/service authority before fetching and before applying. | Absence of provider or entitlement yields an explicit failed/unavailable state. Preserve feed provenance and a durable batch/request key through retries. |
| [Action routes](../../../apps/api/src/platform/http/actions.ts) and [governance authorization](../../../apps/api/src/platform/governance/authorization.ts) | Use an approval for the exact batch, source version, mapping version, proposed diff and expected current price versions. | Generic approval alone has no supplier price handler or apply semantics. |
| [Inventory identifiers and variants](../../../apps/api/src/modules/inventory/identifiers.ts), [variant identity](../../../apps/api/src/modules/inventory/variant-identity.ts) and [Fiscal price context](../../../apps/api/src/modules/finance/money.ts) | Reuse canonical article/variant identity, GTIN text handling and exact monetary conventions. | Purchasing owns supplier item-number matching and external quantity observations. Inventory owns internal quantities and movement. |

## CSV identity preview

`POST /api/projects/:projectId/purchasing/suppliers/:id/import-preview` accepts a JSON envelope with base64-encoded CSV bytes, delimiter (comma, semicolon or tab) and one or both explicit `columns.supplierSku` and `columns.gtin` header names. The file is decoded as strict UTF-8 with optional BOM. Processing is limited to 128 KiB, 250 data rows, 50 columns, and 4096 characters per record. Both mapped fields remain text through parsing. Additional headers are tolerated for supplier exports. Their values do not enter the preview or other app records. Row numbers count non-empty CSV records after the header, including quoted multiline records as one row.

The operation requires Purchasing write permission, a live Purchasing project and active supplier, and the caller's independent Inventory read authority. Supplier SKU lookup uses the existing NFC, case-insensitive key within that supplier and project. Checksum-validated GTIN lookup uses Inventory scanner normalization across the primary EAN and GTIN/EAN/UPC aliases. GTIN must resolve to an article already linked to the supplier. If both identifiers are supplied they must match the same article. Ambiguous, mismatched, invalid, repeated, inactive and unavailable identities are marked per row. Only a match yields source ID/version and a narrow article projection. The preview has no side effects on files, supplier-source records, prices, stock or jobs. The Purchasing workspace exposes this as an Import section for writers.

## Requirements and remaining work

| ID | Current evidence and next action |
| --- | --- |
| LIE-034 | Scoped connection infrastructure exists. Define one authorized partner API profile, authenticated transport, response limits, error classes and source provenance before any real integration. |
| LIE-035 | Local bounded CSV identity preview implemented. Persisted mapping profiles, validation of commercial fields and applying an approved import remain open. |
| LIE-036 | Define supplier XML shape and mapping first. Parse without DTD or external entity resolution under document depth, byte and row caps. |
| LIE-037 | Transfer format and transport contract remain open. Establish host identity verification, path boundaries, timeout/size limits and scoped secret references for approved SFTP profiles. |
| LIE-038 | EDI message profile and version, immutable source message identity, acknowledgement and reconciliation semantics remain open. |
| LIE-039 | Add a Purchasing-owned source-version and feed checkpoint, deterministic import candidates and a registered scoped job after AP02.5 supplies authoritative price updates. |
| LIE-040 | Add an observed supplier quantity and source timestamp under the AP02.5 source owner. Reject out-of-order observations and isolate them from internal stock movement. |
| LIE-041 | Explicit per-request column selection and exact supplier SKU/GTIN match against a persisted source and Inventory article verified. Versioned mapping profiles and purchase unit/quantity conversion remain open. |
| LIE-042 | Stage an immutable candidate diff and persist a unique replay key plus payload identity. Require explicit approval and atomically compare source/price versions before writing. Apply the whole approved batch or roll back. |

## Validation and release boundary

The isolated `apps/api/tests/purchasing.integration.test.ts` case `previews an actual supplier CSV` covers UTF-8 BOM, semicolon, leading zeros, a GTIN alias, wrong/conflicting identities, repeated source rows, malformed UTF-8/CSV, duplicate headers, row count, viewer denial, foreign project, Inventory deactivation and equality of source records before and after the preview. It uses no external network providers or commercial writes. No AP02.7 schema change is required. Rolling back the feature removes its transient UI and endpoint independently of persisted sources.

Chromium passed the [native supplier preview flow](../../../apps/web/tests/supplier-import-preview.spec.ts) in the synthetic shared browser fixture. The test creates a supplier, article and persisted source through the local API, uploads a UTF-8 BOM fixture, maps the CSV header, checks both a matching and unlinked row and confirms source equality before and after preview. It checks page width at 1280, 390 and 320 px. Reproduce with `E2E_SUPPLIER_IMPORT=1 E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 pnpm exec playwright test supplier-import-preview.spec.ts`. [Desktop evidence](../../evidence/ap02/supplier-preview-1280.png) · [Mobile evidence](../../evidence/ap02/supplier-preview-390.png)

Before adding application of a batch, model authoritative price/stock fields and currency/unit rules, bind versioned mappings and original file provenance under Purchasing authorization, stage an immutable exact diff, then use an approval and idempotent apply against expected source/price versions. CSV and XML need format/size controls, and concrete API/SFTP/EDI integrations need documented format/transport contracts. Test each runtime boundary with synthetic fixtures before any separate approval for implementation rollout.
