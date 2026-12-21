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

## Single ERP sidebar (2026-12-18)

The ERP shell exposes one tree with the dashboard, personal favorites and
authorized areas. The header's Orbit switcher opens the project navigation.
Above 900 px, drag the sidebar boundary or focus it and use the arrow keys to
change its width from 200 to 420 px. Home and End select the minimum and maximum
width. Orbit remembers the width per signed-in account on the current browser
across ERP pages and projects.
At 900 px and below, the ERP menu opens the tree in a focus-managed drawer
over the list. The order list keeps its position and width when that drawer
opens. The same disclosure gives keyboard access to the authorized routes,
including existing canonical links and draft transition guards.

Article categories and record sections remain available through their native
working context. Sales list filters use their native controls within the
sidebar on wide screens and within the list workspace from 1020 px down.
AP08-UX.17 moves the Orders filters into the list toolbar at every width and
favorite state. The full standard order and offer editors expose a collapsed
workspace context with optional section shortcuts. See the [AP08-UX.17
extension](orbit-erp-ap08-ux/AP08-UX.17-19.md).
This change covers the navigation portions of `UX-003` and `UX-006`.

**Local regression.** On the isolated AP08 fixture, use
`E2E_AP08_MODE=studio E2E_AP08_RETURNS=1 E2E_AP08_PROCUREMENT=1`,
`E2E_SEED=.runtime/ap08/browser-user.json` and
`PLAYWRIGHT_BASE_URL=http://localhost:4320` with
`pnpm test:e2e ap08-sales-navigation.spec.ts`. Set
`PLAYWRIGHT_BROWSER=webkit` to repeat in WebKit. The scenario covers 901 px and
900 px, focus and drawer dismissal, document navigation, favorites, missing
module access and a protected unsaved draft. All four scenarios passed in
Chromium and WebKit. A separate local layout check exercised 320, 390, 760,
761, 899, 900, 901, 1020, 1440 and 2560 px in both browsers. The favorites
scenario passed in both engines. Chromium also passed the nine project
navigation checks and three AP02 partner and supplier fulfillment scenarios.

## PR07.6 workflow navigation

The ERP sidebar orders its roots as Dashboard, Favorites, Articles & categories,
Procurement & suppliers, Inventory, Customers, Sales, Payments, Shipping,
Returns, E-commerce and Administration. The sidebar omits an area with no
available destinations. E-commerce currently provides no installed web views.

| Area | Available entries and retained workflows |
| --- | --- |
| Articles & categories | Article management, Categories and Article prices. Article prices opens the existing Sales pricing workspace in its article view. |
| Procurement & suppliers | Suppliers, Purchase orders with all four existing status presets, Purchase price lists, Dropshipping, Incoming invoices. |
| Inventory | Stock overview. Stock bookings and history stay in the article's stock view. Receipts and supplier returns stay in purchase order details. |
| Customers | Customer management, Customer groups, Customer conditions, All business partners, Contacts & documents. Customer groups reuse the existing Sales group editor. Customer conditions retain their owner-level Sales permission. The two CRM links also keep the directory and documents reachable in CRM-only projects. |
| Sales | Sales cockpit, Offers, Orders, Delivery notes, Invoices, Backlog & clarification, Sales operations, and Finance's separate outgoing invoices with the overdue, paid and voided presets. |
| Payments | Existing Invoices & payments workspace. |
| Shipping | Shipments and Supplier dispatch. |
| Returns | Customer returns. |
| Administration | General settings, Currencies, Tax rates, Units of measure, Item groups, Tags, Attributes, Variant groups, Discount groups, Payment terms, Manufacturers & brands, and Shipping settings. Shipping settings contains methods and classes, zones and tariff rules, carriers, carrier accounts, and packaging. General settings, currencies and payment terms use their existing Settings Center sections. The Inventory unit editor is shared with the article workspace. Discount groups opens the existing Sales pricing drafts view. |

The sidebar no longer groups links under Business partners. Role workspaces
continue to link to the same partner record and its existing contacts, documents
and histories. This change uses the same canonical URLs and IDs for existing
favorites, including the two CRM targets. Three new links lead to the Settings
Center, where the normal settings navigation and breadcrumbs apply.

Direct article detail links select Article management. Direct Sales document
links retain their document-list association. Logistics detail links select
Shipments or Customer returns according to the actual record kind. Finance
uses actual direction and status filters to select its entry. Legacy Sales pricing
links use the corresponding article, condition or discount-group context.

### Destinations pending their own workspaces

| Requested destination | Current access |
| --- | --- |
| Purchase suggestions | No purchase-demand workspace is registered. |
| Goods receipts, stock movements, transfers, inventory count, warehouse management | Existing receipt and movement actions remain in their order or article contexts. The other warehouse workspaces have no registered routes. |
| Representative management and commission settlement | The Representative module exposes assignment and event contracts. It has no web views for the requested worklists. |
| Open items, incoming payments, outgoing payments, dunning | Invoices & payments retains invoice filters and payment actions. Its `open` filter excludes partially paid and overdue items. No independent worklists for these destinations are registered. |
| Shipping overview | The current shipping root renders the same workspace as Shipments. |
| Supplier returns | The purchase order retains the supplier return action and history. |
| Shops & marketplaces, article mappings, synchronization | Commerce remains planned. |
| Tax rates, shipping methods | The project has no standalone administrative workspaces for these catalogs. |

### Risk and rollback

The local web frontend feature uses the existing Next.js stack. The visibility
change is permission-sensitive. The server derives target eligibility from the current project's
module activations, entitlements and member permissions. Existing business
endpoints and the Settings Center enforce their own access. The shared project
profile appears as an ERP shortcut only when the project has another eligible ERP
destination. The change needs no data migration. Reverting the code restores the
previous tree. Favorites for newly added targets retain their stored positions and
appear unavailable while the reverted version runs.

### PR07.6 verification

The [tree and destination scenario](../../../apps/web/tests/pr07-6-erp-navigation.spec.ts)
covers the ordered hierarchy and the 44 authorized destinations on the complete
synthetic fixture. It checks localized labels and breadcrumbs, the keyboard-operated
mobile drawer, the purchasing license difference between organizations, activation,
member permissions, and direct article, customer and supplier URLs. The
[shared partner logistics scenario](../../../apps/web/tests/ap02-partner-logistics-history.spec.ts)
checks real return and shipment records after a fresh load. The [favorites
scenario](../../../apps/web/tests/erp-favorites.spec.ts) checks persistence,
project scope, the ERP dashboard, Project Home and reopening a filtered view.

Run `E2E_ERP_FAVORITES=1 pnpm test:e2e:sidebar` with the isolated worktree database
and local runtime configuration. The fixture enables Home widgets and grants
Purchasing and Representatives in its primary test organization. The separate
organization retains the normal internal license. Set `PLAYWRIGHT_BROWSER=webkit`
to run the ERP scenarios in WebKit.

The final focused run passed 47 route, navigation and PostgreSQL API tests.
A comparison against the previous contract found 36 existing IDs with the same
route, query and pinning behavior. Eight new destinations bring the total to 44.
Lint, TypeScript, the production build and the framework check passed.
With `E2E_STUDIO_PRODUCTION=1`, the built application passed all 22 Chromium
sidebar, settings and ERP cases. WebKit passed the five ERP browser cases
across the final targeted runs. The Chromium AP02 and AP08 runs passed four
and five cases respectively on `main` base `9b130edc`.
The complete Vitest run in three isolated local shards passed 10,098 tests
across 988 passing files. The suite reported 40 skipped tests and no failures.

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
