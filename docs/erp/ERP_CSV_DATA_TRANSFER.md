# ERP CSV import and export

The ERP dashboard links to **Import / Export** when at least one dataset is
available to the current member. The feature uses the existing Inventory,
Purchasing, Sales and CRM permissions for every preview, confirmation and export.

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

- `GET /` lists available datasets, fields and import/export capabilities.
- `POST /inspect` accepts decoded `csv` and an optional `delimiter` of
  `;`, `,` or `tab`. It returns headers and sample rows.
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
setting and restart the API to stop new import and export requests. Keep the
additive tables and receipts for audit. Reverse inventory effects through
ordinary stock movements and resolve pending price drafts in the native
workspaces.

The original file remains in the browser. The server stores a file digest,
mapping settings, preview fingerprints, source identity references and
count-only run receipts. The audit trail records actions and counts. PostgreSQL
policies scope the transfer tables to the project and workspace. The API also
checks the current actor when reading templates or confirming a preview.
