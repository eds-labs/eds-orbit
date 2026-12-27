---
name: orbit-erp-ui
description: Plan, implement, or review EDS Orbit Inventory article workspaces, category navigation, article editing, and stock booking. Use when adapting the ERP record workspace to CRM, Sales, or Logistics.
---

# Orbit ERP UI

## Name

`orbit-erp-ui`

## Zweck

Apply Orbit's business record workspace to articles, categories, stock and related ERP records.

## Auslöser

Use for Inventory article and stock workspaces or when transferring the ERP pattern to CRM, Sales or Logistics.

## Voraussetzungen

Apply [`orbit-ui-ux`](../orbit-ui-ux/SKILL.md) first for shared layout, personal table views, draft handling and accessibility. Review the [source map](references/source-map.md) and recheck relevant routes, models, query and write contracts, and permissions on your branch.

## Vorgehen

- Consult the [ODS 06 Inventory article reference](../../../docs/evidence/ODS_06_ERP_PILOT.md) and the [ODS 06.1 hardening evidence](../../../docs/evidence/ODS_06_1_PILOT_HARDENING.md) before transferring the workspace pattern. Verify the standard and native correction paths, profile continuity, scoped column and pane geometry, and the difference between synthetic preview values and authorized product data.

- New ERP UI uses the [canonical primitives and workspace patterns](../../../docs/DESIGN_SYSTEM.md#canonical-primitives-and-patterns). Use `PageHead` and `Toolbar` above the list, `ConfigurableTable` for configurable columns and the existing Record Workspace and Master–Detail components for quick and full detail. Check the synthetic example in the signed-in `/design-system` catalog. Keep drafts, permission checks, confirmation policy and saving in the owning module.
- Use the effective content width and the member’s explicit choice for the adjacent context rail. Keep category assignment available by keyboard and verify native pointer drag-and-drop between separately scrolling panes. Localize date and unit presentation while using the existing date-only values and unit codes for writes.
- Read [Article workspace](references/article-workspace.md) for the approved Inventory list, quick details and full editor.
- Read [Data contracts](references/data-contracts.md) for identity, categories, identifiers, quantities, bookings and module boundaries.
- Identify the supporting contract and authorized role for each field, filter and action. Offer functional sections when those contracts exist. When adapting the pattern, use the owning module's record identity, meaningful navigation and lifecycle operations.

For a view explicitly enabled for Orbit Studio, follow [How to register a field in Orbit Studio](../../../docs/ORBIT_STUDIO.md#how-to-register-a-field-in-orbit-studio). Preserve field IDs, the existing draft and sparse save semantics, and the delivered layout for current required fields.

## Erwarteter Output

Describe the workspace and the contracts it depends on. Distinguish the approved target, current implementation and behavior actually verified.

## Sicherheitsregeln

Respect server permissions, independent module activation and licensing, and declared optional integrations. Keep master-data saves and stock movements separate.

## Abschlusskriterien

Run the shared `pnpm design:check` [design gate](../../../docs/DESIGN_SYSTEM.md#design-inventory-and-local-gate). Keep user-resized columns and panels in their existing typed geometry paths. Inspect new findings from static styles separately.

Run the [visual and accessibility gate](../../../docs/DESIGN_SYSTEM.md#visual-and-accessibility-verification) for ERP and Studio UI changes. Include Studio on and off when the fallback path changes and capture saved layout cases with synthetic legacy and private profiles.

For product changes, verify list-to-editor return state, keyboard and phone interactions, and independent category and location filters where applicable. Cover role and module access, hidden-field preservation, failed saves and, when booking is in scope, request replay and ambiguous outcomes.

For Studio-enabled detail views, keep one domain-owned draft across the tree and tabs.
Register stable field and component IDs and version the delivered layout. Preserve
custom publications across updates. See the [Studio 02 integration guides](../../../docs/ORBIT_STUDIO.md#studio-02-detail-layouts)
for conditional presentation, registered components, schema compatibility and error focus.

When adding or changing ERP controls in a Studio-enabled detail view, update
its Field Registry or Component Registry in the same change. Record controls
that belong in a protected action bar or native editor in the view's coverage
matrix. Protect the original data owner, validation, license and write boundary.
Optional additions belong in the delivered standard where useful. Existing
custom publications keep their saved placements. Add a compatibility check for
newly mandatory input. See the [full article integration](../../../docs/ORBIT_STUDIO.md#studio-03-full-article-workspace).

Use shared `DateField` and `DateInput` for date-only editors, movement forms,
and article filters. Preserve the ISO form value and test the localized Orbit
description after editing or resetting an uncontrolled filter.

For a Studio-enabled table, register new eligible columns and filters with
stable IDs, authorized projections and approved formats as part of the owning
feature. Preserve the native adapter for paging, category navigation, filters,
sort, record selection and actions. Validate saved layouts and user preferences
against the effective permissions. Update the table coverage catalog when
adding a supported control or a documented exception. See the [Orbit Studio
table integration guides](../../../docs/ORBIT_STUDIO.md#studio-04-table-layouts).

For Studio quick edit, use the existing sparse, versioned domain draft across quick and full detail. Guard context changes, preserve independent business actions and document layout-specific field and component eligibility in the registry coverage. See [Studio quick edit workspaces](../../../docs/ORBIT_STUDIO.md#studio-05-quick-edit-workspaces).

Use the central resolver for profile-enabled ERP views. Keep current authorization and the native editor for required controls. Route profile changes through the existing record transition guard and preserve device-scoped workspace preferences. See [Studio layout profiles](../../../docs/ORBIT_STUDIO.md#studio-06-layout-profiles).

For new explicitly Studio-enabled ERP views, apply the
[ERP Studio integration standard](../../../docs/erp/requirements/orbit-studio-07-integration-guide.md)
from the first vertical slice. Start with the native write contract and a
baseline coverage catalog. Register fields, components, tables and stable
view layouts in that slice. Keep business logic, document positions, computed
totals and workflow transitions in the owning module. Apply this boundary
to ERP AP08 sales and document processing.

For ERP dashboards, register the dashboard and widgets in Orbit Studio.
Keep the existing registered ERP targets and shared favorites provider.
Use documented, authorized domain read APIs and bounded lists. Cover
the project dashboard, appropriate ERP subdashboard, Studio preview and
feature-off path in local acceptance. See [Studio dashboards](../../../docs/ORBIT_STUDIO.md#studio-09-dashboards).
