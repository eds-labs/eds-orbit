# AP08-UX.05 · Unified Sales quick views

| Local checkpoint | Value |
| --- | --- |
| Status | DONE · locally accepted |
| Branch | `codex/orbit-ap08-ux-05` |
| Start | `b0acc717d93870bfa04d812ac0fee0726b722b23`, locally accepted AP08-UX.04 |
| Implementation | `4cb781bf0920dbdc0c9c01abd3912e37f4234d0b` |
| Requirements | Sales parts of UX-005, UX-006, UX-014, UX-022 and ARC-004 |
| Environment | Isolated local PostgreSQL and Redis, synthetic Sales records, local web and API |
| Scope | Existing TypeScript and Next.js frontend and Studio registry, with the existing Sales read and write contracts |

The branch continues from the accepted UX sequence. Its common ancestor with the
checked `origin/main` is the package's AP08 baseline `b1bf1fe2`. The current
remote main was `4039c517` during the local review.

## Interaction

Offer, order, delivery and invoice lists share the existing master–detail
workspace with one record header for the reference, available customer, main
action and full-record link. The list and the detail body remain separately
scrollable. The separator works by pointer or keyboard, including at the mobile
breakpoint. Collapsing keeps the record identity and layout height. It preserves
the mounted editor and selected tab. A first visit on a phone starts with a
450 px pane so the native header leaves room for tabs. Saved heights retain
their value. Focus follows the collapse or expand control as it moves. Full-record return restores the selected row,
scroll and the list context. Customer quick uses the same workspace across
Studio and native layouts and restores the list position and focus after drilldown.

Bulk markers stay independent from the active order or delivery. A record switch
or a filter change that would close a dirty order editor uses the existing
record transition. A personal-table reset also waits for that decision before
changing preferences. Quick/full and open work tabs retain the existing
record-keyed drafts. Offer Quick uses the same native form, with Save in the
document header and errors close to that action.

## Data and Studio

Orders show Line items, Documents, available Delivery / shipping and authorized
Payments through the existing record and layout runtime. Delivery notes come
from the actual order relations. The transport line requires an authorized
result from Logistics. An invoice's source allocation tab is reachable in Quick
when the record has verified allocations or a visible consolidated source
list. The old full-record inspection remains available for unresolved invoices.
Dispatch evidence stays accessible through the associated confirmation or
invoice. Order-level correspondence has no scoped source in this version.
Customer correspondence remains associated with the customer.

[Studio coverage](../studio-ap08-ux.05-coverage.json) records the optional
`sales.order.delivery-shipping` placement and the protected native controls.
The existing view, table, tab, field and component IDs retain their meaning.
The compatibility check loaded 32 localized layouts from the start commit,
compared the existing definitions and validated the old layouts for publication.
The delivered order Quick adds one optional placement. Customer and document
form, list and pane preferences retain their scoped storage contracts.

## Original visual references

The five tracked images match the original downloaded AP08 images byte for byte.

- [Order workspace](../../orbit-erp-ap08/references/primary/01-order-workspace.png)
- [Order record](../../orbit-erp-ap08/references/primary/02-order-record.png)
- [Customer Sales record](../../orbit-erp-ap08/references/primary/07-customer-sales.png)
- [Editor and assistant board](../../orbit-erp-ap08/references/supplementary/03-editor-assistant-board.png)
- [Sales document board](../../orbit-erp-ap08/references/supplementary/06-sales-document-board.png)

## Local verification

| Browser run | Passed | Skipped |
| --- | ---: | ---: |
| Chromium, common Quick controls, order access, transport and Studio publication | 11 | 0 |
| Chromium, order worklist and the AP08-UX.04 position editor | 9 | 1 |
| Chromium, offer, order, delivery and invoice lifecycle and Work Tabs | 21 | 0 |
| Chromium, Studio customer Sales record | 3 | 0 |
| Chromium, native Quick views and customer return | 7 | 2 |
| Chromium, Quick views and customer return without a Designer licence | 7 | 2 |
| WebKit, master–detail and editing | 7 | 0 |
| Chromium, AP02 customer creation, preferences and stale draft | 5 | 0 |
| Chromium and WebKit, final touch-target and collapsed-link check | 6 | 0 |

Mode-specific skips are for native-only or Studio-only tests run under the
other configuration. Order row switching checked persisted versions and values
after keeping, saving and discarding a draft. The order preference revision
stayed stable when the reset dialog was cancelled. The offer test confirmed
that the save error gets focus in Quick, and discarding leaves the saved
revision unchanged. The Work Tabs suite confirmed two independent order drafts
and their shared Quick/full edit state.

The final build, lint and typecheck passed under the pinned Node runtime.
The focused Vitest run passed 257 tests across 34 files. Framework, ERP
catalog and AP08 package validators passed. The full Vitest suite passed
9,789 tests across 942 files, with 9 configured skips. The generated knowledge
evaluation report is retained in the local test artifacts.

```sh
node scripts/test-db-for-worktree.ts
export NODE_OPTIONS=--max-old-space-size=8192
pnpm lint
pnpm typecheck
pnpm build
pnpm framework:check
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
PYTHONDONTWRITEBYTECODE=1 python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py
node --import tsx .runtime/ux05/studio-compatibility.mjs
bash .runtime/vitest.sh packages/studio/src/ apps/web/src/modules/sales/ \
  apps/web/src/platform/ui/master-detail-workspace.test.tsx --exclude '**/*.integration.test.ts'
source .runtime/ux03/validator.sh
bash .runtime/vitest.sh --reporter=dot
```

Browser fixtures and logs are in `.runtime/ux05/`. The app uses localhost
port 4320 and the isolated API uses 4321. `browser-final.sh` runs the main
browser modes on the optimized local web app. `polish-checks.sh` covers the
legacy customer fixture and final touch targets. `visual-clean-final.sh`
produces the paired screenshots and checks their dimensions.

## Visual review

The local comparison is at `.runtime/ux05/abnahme.html`. The `before-*.png` and
`after-*.png` captures use the same local API, Sales member and synthetic
records. A separate seed serves only the visual comparison. The script compares
record responses, personal table preferences and the customer sales rollup
across both builds. The final mobile offer capture was repeated after the
fixture's read rate limit and matched the before-capture fingerprint. Height
is 900 px in each of the 19 pairs. Two additional
order pairs show the related documents and delivery tab, and the collapsed state.

| View | Widths in pixels |
| --- | --- |
| Order | 320, 390, 760, 1440, 2560 |
| Offer, delivery, invoice and customer Sales record | 390, 1440 |
| Order delivery and collapsed state | 1440 |
| Order and offer quick editors | 390, 1440 |

The 390 and 2560 px captures use dark appearance. The selected reference,
customer and permitted record action share one row when the available width
allows it. On phones the actions wrap and the pane can be resized or maximized
to reach the tabs and table. Tables that need extra width scroll inside their
regions. The historical invoice opens on Overview because it has no verified
source allocation. The captured order separates the booked delivery reference
from the transport status. The transport test covers the same view with a local
carrier fixture and an editor without Logistics access.

## Review and rollback

Risk is high in the local environment because the presentation handles existing
drafts and permission-dependent Sales, Finance and Logistics information. All
identity, version and mutation authority stays with the current API. The negative
checks exercise revoked access, missing records, project boundaries, missing
Logistics permission and absent source allocations. The implementation uses
the existing schema, providers and entitlement configuration with synthetic
records for local tests.

Review preserved the full-order link in the collapsed and loading states,
moved offer save feedback into the quick editor's header area, and moved the
personal-table reset behind the dirty-record decision. Rollback is a local
revert of the implementation commit and preserves stored business data.
The next task in the package is AP08-UX.06.
