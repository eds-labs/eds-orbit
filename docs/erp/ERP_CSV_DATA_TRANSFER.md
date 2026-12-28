# ERP CSV import and export

The ERP dashboard and the ERP navigation link to **Import / Export** when at
least one operation is available to the current member. The ERP menu also
exposes the entry on narrow screens. Both entries use the project's transfer
catalog. Inventory, Purchasing, Sales and CRM permissions govern every
inspection, suggestion, preview, confirmation and export.

## Import files in dependency order

| Dataset | Key and prerequisites |
| --- | --- |
| Customer groups | Group code. |
| Customers | Orbit record ID or customer number, or an external key together with the source system. Referenced customer groups must exist. |
| Suppliers | Orbit record ID or supplier number, or an external key together with the source system. |
| Article categories | Category number. Import parent categories before their children. |
| Articles | Article SKU. Referenced categories and units must exist. Map status on create if articles should be active immediately. |
| Article variants | Variant SKU, group code, and option combination. The Inventory attribute and option catalog must already contain the axes and values. |
| Article suppliers | Resolve the supplier and article before importing their relationship. |
| Purchase prices | Existing supplier source, currency, unit, validity, and net price. |
| Sales prices | Existing price list, article or variant SKU, currency, unit, validity, and net price. |
| Opening stock | Article or variant SKU, warehouse location, and quantity. This mode is for the first booking at that position. |
| Stock corrections | Existing stock position, target quantity, and reason. |

Select a CSV, review the detected delimiter and sample rows, and map headers to
Orbit fields. Use ISO dates (YYYY-MM-DD) for price validity. Unmapped fields and empty cells preserve existing values by
default. Select **Clear empty values** to clear mapped fields that support
clearing. Saved templates belong to the member and project. They contain field
mappings and format settings.

For a migration, map the original ERP identifier to **External record ID** and
select a stable source system name. Keep the same source system and ID on later
imports. Orbit preserves its own generated customer and supplier numbers.
When binding an external key to an existing record for the first time, select
a native Orbit number or record ID in the mapping and review the binding in the
preview. A file with both a company name and an existing shared Orbit partner ID
can reuse that shared identity.

## Optional AI field suggestions

Choose the target dataset and read the CSV. Orbit first uses the saved template
or exact field names. For the remaining columns, **Get AI suggestions** lists
the eligible headers. Select the headers and confirm that the selection
contains no confidential information. The model receives the chosen headers
and definitions of the open fields in that dataset. Verify and
adopt suggestions individually. Ambiguous headers stay open. The normal
mapping and preflight work independently of AI availability.

The regular inspection still returns a small sample for display inside Orbit.
The suggestion service takes a separate allow-listed projection. It uses a
ten-minute signed receipt for the parsed header, bound to the project,
member and dataset. File bytes, filename, data rows, sample cells, row counts,
and preflight results stay outside the provider and its telemetry. Orbit
blocks data-like labels and requires a person to confirm the displayed
headers because text alone cannot establish that the first line is a header.

The dedicated **ERP CSV field mapping** task uses a verified model, the shared
spend mandate and reservation path, and the conservative customer-data provider
allowlist. The project can route the task to an approved OpenAI model.
One receipt can reserve at most one call. The task has a ceiling of 2,400
output tokens and sends no tools. The provider response must use the authorized
field and column identifiers. Unknown and duplicate identifiers fail output
validation. Orbit records the model, usage and outcome through the shared AI
telemetry.

## ODS and Studio coverage

| Surface | Presentation and ownership |
| --- | --- |
| Operation and dataset selection | Shared ODS tabs, fields and panels. The transfer catalog owns available operations. |
| File sample | Native ODS table. File-defined headings are temporary and belong to this inspection. |
| Mapping and consent | Native ODS fields and modal. The selected dataset, required fields and consent belong to the owning transfer flow. |
| Preflight | Native ODS table with stable line, record key, status, and changes/issue columns. All four columns provide evidence for confirmation and stay visible in the standard order. |
| Confirmation and export | Native ODS actions. Preview, authorization, price approvals and stock movements stay with the transfer service. |

The file, mapping and preview belong to an in-memory operation scoped to a
member and project. The Studio designer has no live transfer preview or layout
publication for these protected panels. Use the same ODS transfer surface in
the Studio-enabled ERP shell and in the shell with Studio disabled.

## Review and apply

The server evaluates the file in a read-only transaction. Each row shows the
planned changes or an error. Confirmation is enabled after a clean preview. The
preview expires after 30 minutes. Confirmation requires the same source file.
Orbit rechecks project and module access, recomputes the plan under the project
transaction lock and rejects a stale preview. Repeat confirmation of a committed
run returns its recorded result. One file maps to one dataset and commits as a lot.

A price import stages changes in the respective Sales or Purchasing pricing
workspace. Normal approval and publication remain necessary. The import handles
ordinary list prices and supplier source prices. Use one price target per supplier
source per lot and one target per article or variant, Sales price list, currency
and unit. Native price review may require smaller lots.

For stock corrections, enter the **target** quantity. If the current quantity is
12 and the target is 9, the preview shows a movement of −3. The normal stock
service enforces inventory and reservation constraints. The server requires a new
preview if a movement changes that position before confirmation. The same
confirmation can only commit once.

## Export and limits

Select a dataset and output columns. The optional search filter matches text in
the selected columns. Exports use stable Orbit field headers and reference keys.
The export is UTF-8 with a BOM. Stock export filenames include the UTC snapshot date. For values a spreadsheet could interpret as
formulas, Orbit adds a reversible apostrophe prefix. Enable **Re-import Orbit
export** in the import assistant when reading these files back into Orbit.

Import limits are 512 KiB of decoded CSV text, 500 data rows, and 100 columns.
The export reads at most 5,000 records. Use separate files per dataset and split
large imports into lots. Numbers with leading zeroes stay text. Check the preview
after opening and resaving these columns in a spreadsheet.

## REST contract

All paths are under `/api/projects/:projectId/erp/data-transfer`.

- `GET /` lists available datasets, fields and import/export capabilities. It
  includes `mappingAi: true` when suggestions are enabled for a member who can
  import.
- `POST /inspect` accepts decoded `csv` and optional `dataset` and
  `delimiter` (`;`, `,` or `tab`). It returns headers and sample rows. With
  suggestions enabled, an authorized dataset and eligible headers, the response
  also includes a `mappingAi` receipt and eligible column indices.
- `POST /suggest-mapping` accepts `dataset`, `receipt`, `headersConfirmed: true`,
  selected `columns` (zero-based indices), and open `fields` (Orbit field IDs).
  It returns candidates or ambiguity per column. It does not write business
  records or create an import preview.
- `POST /preview` accepts `dataset`, `csv`, `mapping` from target field
  to source header, and optional `delimiter`, `clearEmpty`, `sourceSystem`
  and `spreadsheetEscaped`. It returns row results, totals and a preview ID
  for a clean run.
- `POST /apply` accepts the preview ID and the original decoded CSV.
- `GET /templates?dataset=...` reads the member's saved mappings.
  `POST /templates` saves settings under a name for that dataset.
- `POST /export` accepts `dataset`, `fields`, optional `filter`
  and optional `delimiter`, and returns a CSV attachment.

## Pilot and rollback

The API defaults to off. Set `ORBIT_ERP_DATA_TRANSFER_PROJECTS` to a
comma-separated list of project UUIDs after the migration and pilot approval.
The same setting gates every API route and the dashboard link. Clear the
setting and restart the API to stop new import and export requests.
The separate `ORBIT_ERP_DATA_TRANSFER_AI` switch defaults to `false`. Turn it
off and restart the API to stop new AI calls while keeping CSV operations
available. Enable it only for an approved transfer rollout and provider
configuration. Keep the
additive tables and receipts for audit. Reverse inventory effects through
ordinary stock movements and resolve pending price drafts in the native
workspaces.

The original file remains in the browser. The server stores a file digest,
mapping settings, preview fingerprints, source identity references and
count-only run receipts. The audit trail records actions and counts. PostgreSQL
policies scope the transfer tables to the project and workspace. The API also
checks the current actor when reading templates or confirming a preview.

## Local verification

Use isolated test PostgreSQL and Redis and a provider double. The
`erp-data-transfer` API suites cover manual transfer, per-dataset permissions,
receipt scoping, output validation and one reserved provider call per
inspection. The provider-boundary test records the actual structured input and
checks the associated AI telemetry.

Run `pnpm test:e2e apps/web/tests/erp-data-transfer.spec.ts` against the local
web app. The suite exercises the dashboard and mobile ERP-menu entry, denied
and export-only access, the full manual round trip, AI consent, and late
suggestions after changing datasets. Run again with `PLAYWRIGHT_BROWSER=webkit`
for WebKit. It also checks keyboard navigation, focus restoration and Axe in
the German dark Studio shell.
