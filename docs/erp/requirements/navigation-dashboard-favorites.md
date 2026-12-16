# ERP navigation, dashboard and favorites

Independent workspace package, reviewed against `ba95712a` (2026-12-06).
The current business sidebar and project home widget picker are already present.
AP03's separate worktree contains additional purchase and return work outside this baseline.
The existing personal table layouts store columns and sort, and Inventory remembers its
current list in memory. None of the reviewed ERP workspaces has a named, reusable
filter-view store.

| Previous entry | Project-relative route | ERP location and supported views | Read gate |
| --- | --- | --- | --- |
| Sales | `/sales` | Sales → Cockpit, Offers, Orders, Delivery notes, Invoices, Backlog & clarification | `sales.read` |
| Sales pilot | `/sales?erpView=sales-operations` | Sales → Sales operations retains offer, fulfillment and invoice actions | `sales.read` and the existing action gates |
| Finance → Invoices | `/finance/invoices` | Sales → Outgoing invoices, Purchasing → Incoming invoices, Payments → Invoices and payments. Outgoing invoices include overdue, paid and voided presets. Existing direct status queries retain their behavior | `finance.read` |
| Customers & suppliers | `/crm/partners`, `/sales/customers`, `/purchasing`, `/crm` | Administration → Business partners, Customers, Suppliers, Contacts and documents | `crm.read`, `sales.read`, `purchasing.read`, `crm.read` respectively |
| From supplier or article workspace | `/purchasing/orders` | Purchasing → Purchase orders. The list supports open, partial, completed and cancelled statuses | `purchasing.prices.read` |
| From purchase orders or sales | `/purchasing/direct-fulfillment` | Purchasing → Dropshipping orders | `purchasing.read` |
| Inventory | `/inventory` | Administration → Articles and Categories. Inventory → Stock overview in the article workspace with its existing location and quantity support | `inventory.read` |
| Inventory classification and manufacturer links | `/inventory/{manufacturers,brands,item-groups,article-tags,attributes,variant-groups}` | Administration → Manufacturers and brands, and article classification | `inventory.read` |
| Logistics pilot | `/logistics`, `/logistics/direct-fulfillment` | Shipping → Shipments and Supplier dispatch. Returns → Customer returns from the existing shipping projection | `logistics.read` |
| Project home | `/erp` | ERP Dashboard with the same project-scoped favorites as the tree and an optional widget on project Home | Any available ERP target or retained favorites |

Finance accounting, document review, recurring costs, reporting and general settings keep
their existing areas. Existing expert and record URLs remain addressable. This package
uses the current Inventory article, manufacturer and partner workspaces
(see `ART-005`, `UX-003`, `UX-006` and the AP01/AP02 implementation evidence).
The catalog references retain their existing AP assignments.

## Plan and risk

Local full-stack feature with high risk because writes carry personal, multi-tenant
preferences. Use a central route-target registry with an allowlist of query values.
Reuse the existing scoped preference row and project lock. The server derives owner
and workspace from the authenticated project membership and checks the owning
module's live read permission. Cover concurrent writes, revoked access, invalid
targets and cross-context requests with isolated local tests. Reverting the code
removes the UI and endpoints while retained names and ordering remain in the
preference row.

## Implementation

- `packages/module-contracts/src/erp-navigation.ts` defines the nine ordered areas,
  stable target IDs, approved query presets and existing permission gates. Empty areas
  and ordering groups are omitted. The existing business sidebar links to one
  project-scoped ERP dashboard. The working context uses the same rail for category
  navigation, record navigation or the ERP tree.
- The GET/PATCH endpoints at `/api/projects/:projectId/erp-favorites` reuse the
  `ProjectListPreference` row for list ID `erp.favorites`. FORCE RLS scopes the row
  to the session user, workspace and project. The project lock serializes changes
  against a common revision. A repeated add does not duplicate the target. A move
  submits the complete ordered set of owned entry IDs.
- The web shell resolves favorites only to registered current routes. The API checks
  permissions, license and activation before advertising a target. Unavailable favorites
  keep their personal name and place in the list and can be removed, renamed or moved.
  Existing business APIs continue to authorize their own data and actions.
- The ERP dashboard and selected Home widget use the same state and mutation results
  as the tree. The project Home widget is available through the existing Home Widgets
  picker in that project's scope. The Finance summary below Quick access uses the
  existing Finance card and is gated by Finance read access.
- `erpView` identifies an explicit workspace entry. The owning lists continue to apply
  their supported filters. Reopening a favorite restores its canonical filter state.
  Returning from article details restores the preceding list context. Existing route
  and legacy compatibility mappings remain in the route table.

## AP08-UX.01 Sales context (2026-12-16)

The Sales tree uses the same server-authorized targets and scoped favorites as
the dashboard. The existing `sales-operations` favorite keeps opening the native
actions. Bare `/sales` and `sales-cockpit` open the cockpit. Valid `customer`,
`offerDraft` and `offerRevision` links still enter the original editor. Sales
invoices are distinct from Finance's existing outgoing invoice presets.
`shipments` and `customer-returns` open the owning Logistics views only when
the shell and the current project's authorized target list both allow them.

Above 1020 px the selected entry hosts the native list filters through the
existing record navigation slot. On narrower screens a disclosure above the
list opens the tree and the filter selectors stay accessible when it closes.
A full record keeps its own section navigation. The [coverage and browser
checks](orbit-erp-ap08-ux/evidence/AP08-UX.01.md) cover this change.

## Deferred views

- AP08 Sales and the applicable invoicing packages own the order, invoice, credit,
  subscription and commission worklists and their business-specific filters. In
  particular, Finance presents overdue as a separate status, so open-balance and
  partial-payment views across all due dates require their own query.
- Purchasing and warehouse packages own dedicated demand, supplier requests, receipts,
  reservations, transfers, counts, tracking and adjustments. The existing order
  lifecycle, stock view and quick workflows remain linked to their source screens.
- The relevant shipping and returns packages own picking and packing worklists, delivery
  notes, extended return stages, supplier returns and exchanges. Existing customer
  return and shipment pilot screens are available in their respective areas.
- Payment reconciliation, payout, dunning, refund and independent financial worklists
  depend on the appropriate Finance functionality. The dashboard reuses metrics from
  the existing Finance card. E-commerce stays hidden until its module supplies routes.
- AP05 / `UX-003` retains named personal filter views and the save-and-pin workflow.
  Existing column/sort preferences remain in their current workspace contracts. The
  overdue invoice preset keeps the server's date-relative evaluation. An
  organization-wide dashboard would need its own explicit project selection.

## Local verification

See the [ERP favorites browser scenario](../../../apps/web/tests/erp-favorites.spec.ts),
[route projection tests](../../../apps/web/src/platform/erp/navigation.test.tsx) and
[API integration tests](../../../apps/api/tests/erp-favorites.integration.test.ts).

- Isolated PostgreSQL passed the five favorites integration cases and 33 access
  and RLS matrix cases. Covered fresh login, duplicate add, concurrent revision
  conflict, exact reorder validation, user/project/organization separation,
  role downgrade, license/activation changes and obsolete targets.
- Chromium and WebKit passed the favorites scenario on the synthetic fixture
  from `scripts/business-sidebar-browser.ts` with `ORBIT_HOME_WIDGETS=true`,
  `E2E_ERP_FAVORITES=1` and that fixture's `E2E_SEED`. Covered both favorite
  surfaces, the opt-in project Home widget, rename, keyboard moves, remove,
  a rejected write, browser history, invoice and Inventory filter restoration,
  unsaved drafts, category navigation and record return. Checked 320, 390, 760,
  761, 1440 and 2560 px.
- The existing business sidebar browser configuration passed 9 cases. The AP02
  browser fixture passed both customer/supplier navigation cases with
  `E2E_AP02=1` and its own seed.
- The focused route, sidebar, Home and Finance component run passed 73 tests.
  `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm framework:check` and the
  ERP catalog validator passed.
- The full serial Vitest run covered 807 files. It reported 8,977 passing,
  nine skipped and three package-level failures. The ERP dashboard now registers
  in the project group, the cache test checks the no-store directive, and the Home
  widget requires ERP availability from the scoped preferences provider. See the
  focused rerun for the corrected state.
  The corrected run passed all 140 tests across eight affected suites. The
  optimized build, source guard and catalog validation passed again. The final
  Chromium rerun passed the full favorites scenario, including adding the widget
  to Project Home and opening its saved destination.
