# Orbit Studio 04

The release branch starts at `48dc12fd` from `origin/main`, the AP03 production commit. Local development uses a separate worktree, synthetic records, its own PostgreSQL database and isolated Redis contexts.

## Implementation sequence

1. Audit Inventory, CRM and embedded stock. Register only eligible columns, filters, sorts, actions and data adapters. Define the portable layout and preferences schemas with compatibility tests.
2. Reuse Studio revisions and scoped user preferences. Add the central designer, personal column and saved-view controls, and an independent runtime reader.
3. Connect the three native tables. Verify access, project isolation, existing workflows, large data sets, browser behavior and flag-off rendering.

## Repository analysis and risk

Orbit already provides semantic HTML tables and a `ConfigurableTable` in the record workspace. Inventory owns article projection, search, categories, pagination and sorting. CRM owns partner projection and role/status filters. The embedded stock panel reads positions delivered with article detail. These are the data adapters. The table designer edits declarative metadata. Puck remains responsible for compositional Studio layouts.

Table preferences affect the signed-in user and the applicable organization, project and table. Published table configurations affect the project and use the existing Studio permission and revision lifecycle. The two storage paths do not change one another. The owning APIs remain authoritative for row visibility, filtering, sorting and mutations. Prices and other purchasing details are absent from the article list contract and stay with the owning access checks. The stored layout can contain identifiers and approved filter operands. It cannot contain business rows, expressions, query paths or arbitrary renderer code.

The high-risk checks are revision races, tenant isolation, visibility of unauthorized metadata, independent licensed access, invalid filter operands and legacy behavior. The [table catalog](../erp/requirements/orbit-studio-04-table-catalog.md) and [coverage matrix](../erp/requirements/orbit-studio-04-coverage.json) record the actual Inventory and CRM contracts and exceptions.
