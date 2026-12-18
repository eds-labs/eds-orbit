# AP08-UX.14 fast order entry and keyboard editing

| Item | Value |
| --- | --- |
| Starting revision | `45b56e4c5f73cfd06a6eb97d4c7e35a51c606f38` |
| Implementation commit | `45eb75ac31755a3954bbcc1e29bb390286f9f796` |
| Status | DONE locally. AP08-UX.15 remains TODO. |
| Environment | Isolated local Orbit web, API, PostgreSQL and Chromium with synthetic orders |
| Risk and workflow | Medium, local feature workflow. Web frontend primary, backend API and tenant boundaries reviewed, existing Next/PostgreSQL stack |
| Studio | [Coverage](../studio-ap08-ux.14-coverage.json) |
| Traceability | UX-006, UX-007, UX-015 and SAL-002 |

## Implementation

- The order line component exposes direct article intake above the positions.
  A single result commits a row and focuses Quantity. Staged selection spans
  queries and requires the separate Insert selected items action. An untouched
  initial row is reused. Manual entry, explicit duplication and deletion are
  still available, subject to the 100-line draft limit.
- Native Inventory search and scoped stock references feed the editor. A
  specific or sole stock position displays its actual available base quantity.
  Where there are multiple positions, the existing stock-position chooser
  gives per-location availability. AP03 prices and native unit conversions
  still apply. The server quote supplies each row's net amount and tax.
- F2 opens intake from an editable cell. Enter advances to the following
  visible editable field or next row. Tab and arrow keys retain native unit
  select behavior. Alt+Up/Down moves between rows while preserving the caret
  in text inputs. Escape dismisses the active picker before line details.
  The line actions, totals and table headings (or labeled cards at narrow
  widths) remain available during scrolling.
- Ctrl/Cmd+S invokes the visible Save draft submitter in the owning order
  form. The existing customer and line validation, conflict protection,
  pricing review, version checks and permissions govern the request. The
  separate release action stays in the record workflow.
- Full create/edit and Quick edit share `sales.order.line-editor`.
  Its existing Studio placement, permissions and synthetic preview are
  preserved. Direct sales retain their existing physical-stock workflow.

The main change paths are
`apps/web/src/modules/sales/order-draft.tsx`,
`apps/web/src/modules/sales/order-draft-fields.tsx`,
`apps/web/src/modules/sales/sales-position-editor.tsx`,
`apps/web/src/modules/sales/sales-position-intake.tsx` and
`packages/studio/src/sales-order-record.ts`.

## Browser sequence

1. Open a new order with Enter. Type the synthetic customer's name, select
   the result with Down and Enter, then Tab to Search and add item. Type the
   SKU, press Down and Enter, and confirm the focus is on Quantity. On the
   first line type `12`; Enter reaches Sales unit and Tab reaches Net unit
   price. F2 returns to intake. Repeat for 10 separate items and enter
   `2.5` for the final service. A sole stock position displays 32 pieces.
   Ctrl+S with repeated keydown sends one draft POST. The draft stays at
   version 1. The native net preview and the saved API result both total
   227.25 EUR. GET returns all ten lines in order, including the 8.00 EUR
   tier and the 12.50 EUR service price. The request trace contains zero
   release or booking calls.
2. Enter a query with zero matches and press Escape. Start Select multiple
   items with Enter, stage the carton article, toggle it off and back on,
   and stage the bundle. Escape closes the picker and keeps both selections.
   Insert selected items adds two rows. Type `1.2`, press Enter and select
   Carton. Open Details with Enter and close with Escape. Duplicate line 1,
   remove line 2 and add a free line. Enter `0` for its quantity and press
   Cmd+S. The quantity receives focus with the accessible error and no draft
   write occurs.
3. In 20- and 50-line drafts, navigate from the last quantity with
   Alt+Up/Down and compare the preserved cursor offset. With focus on the
   Shell's Sales overview link, Ctrl+S sends no draft request. Enter opens
   the unsaved-changes guard. Keep editing restores the current order with
   the unsaved `12.50` quantity. Cmd+S from the quantity input sends one
   versioned PATCH for each draft and preserves its line count.

## Verification

| Check | Result |
| --- | --- |
| Repository lint, TypeScript and optimized build | Passed. The build used the repository's Node 24 runtime and local configuration. |
| Sales, Studio and PostgreSQL API regressions | 313 Vitest tests across 43 files passed. Includes native order drafts and release, AP03 pricing, Inventory article selection and the access matrix. |
| Chromium functional acceptance | Six checks in Studio mode and the standard intake in native mode. The publication test renames a registered field, uses the same line editor and restores the standard publication of the test project. |
| Existing Chromium regressions | 15 passed across the position editor, work tabs, article catalog, AP08-UX.11 search and AP08-UX.13 pricing. |
| Requirements and package | Catalog validation, AP08 package validation, 11 requirements tests, diff and secret-pattern checks passed. |
| Framework scan | Three pre-existing diagnostics remained. Two documents reference a missing Analytics pilot file and the Analytics Compose check reports a YAML list entry on line 55. The owning files are outside this task and unchanged from the starting revision. |
| Full monorepo suite | The 43 affected Vitest files and Chromium flows were run. Unrelated monorepo suites were outside this verification run. |

## Visual acceptance

The same saved synthetic 20- and 50-line drafts were captured in optimized
Chromium against the starting revision and the implementation. The open
article lookup, 20-line grid and 50-line grid yielded 36 matched pairs
(72 screenshots) in light and dark at 1366×768, 1440×900, 1920×1080,
760×900, 390×844 and 320×740. All scene/theme contact sheets and
representative full-size screenshots were opened and reviewed. No horizontal
page overflow was observed. At desktop widths the line headings remain
visible during table scrolling. Narrow layouts use individually labeled
controls and a compact pinned Save bar.

The extra Quick split (1440×900) and mobile full (390×844) screenshots show
row 50, position totals, search and Save at the same time. Browser hit
testing confirmed each is unobstructed. The Quick scenario also checks the
search label below the Save bar. A separate capture shows focus in the
tenth item of the keyboard-only order before persistence.

The ignored local runtime directory contains the gallery at
`.runtime/ap08-ux14/abnahme.html`, raw images in `.runtime/ap08-ux14/browser/`
and paired dimensions, build IDs and checksums in
`.runtime/ap08-ux14/capture-manifest.json`.
The repeatable browser suite is `apps/web/tests/ap08-ux14.spec.ts`.
Use the worktree's isolated AP08 browser setup and
`pnpm exec tsx scripts/ap08-ux14-fixture.ts` to prepare the additional fixture.
Set `E2E_AP08_FAST_ENTRY=1` for the functional suite and
`E2E_AP08_FAST_ENTRY_VISUAL=before` or `after` for paired captures.
Use `E2E_AP08_MODE=native` with the native API configuration for the
fallback case.

## Local rollback

Revert the AP08-UX.14 commits in reverse order. This change uses existing
API routes, database schema, Studio IDs and stored layout placements.
