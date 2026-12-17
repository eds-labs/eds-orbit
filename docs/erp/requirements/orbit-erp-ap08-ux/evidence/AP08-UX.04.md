# AP08-UX.04 · Compact sales position editor

| Local checkpoint | Value |
| --- | --- |
| Status | DONE · locally accepted |
| Branch | `codex/orbit-ap08-ux-04` |
| Start | `f4556aab2c36ad22be18fc9bd1dc800c4a6e43bb`, locally accepted AP08-UX.03 |
| Implementation | `9c86563f94540b3eac5f2cd233e5dd2321a18706` |
| Requirements | SAL-002 and the Sales part of UX-007 |
| Original reference | [AP08 editor and assistant board](../../orbit-erp-ap08/references/supplementary/03-editor-assistant-board.png) |

## Scope

The matrix belongs to the existing native position component in offer and direct
order drafts. Each row keeps its article, description, sales quantity and unit,
net unit price, discount and net amount in view. The heading and the toolbar
with Add line and document totals stay at the top of the desktop scroll area.
The stacked form uses the same controls when space is limited. The article
disclosure opens with F2. The line disclosure contains tax, supplemental
texts, unit conversion, applicable location, price provenance and native
line actions. The native validation event opens a collapsed panel before
focusing a required field. The order editor also opens the exact invalid
field inside the active Studio section.

Line net and the toolbar totals use the existing server calculation for
the current inputs. The row value stays unavailable while the calculation
is incomplete. The order and offer payloads, authorization and save
versions are unchanged. The source-bound invoice editor already uses
an aligned table with an editable invoice quantity, so it retains that
component. Posted records keep their existing presentation.

## Studio

[Coverage](../studio-ap08-ux.04-coverage.json) describes the two editors
in Quick and detail. The Component Registry descriptions reflect their
responsive rendering. Existing stable placements, versions and data needs
are unchanged. The separate Studio totals component still owns the
calculation feedback and retry button. The toolbar reuses its result.

The local `studio-compatibility.mjs` check loaded the layout factories
from `f4556aab`. All 24 localized offer, order and invoice layouts
match their current equivalents and pass publication validation.
Registered component metadata matches apart from the two descriptions.


## Local verification

The checkout started clean and the remote main still matched the brief's
baseline. Node 24.18.0 and the worktree database setup command were used.
The previous optimized web build is retained under
`.runtime/ux04/baseline-next` for like-for-like captures. The first
attempt to capture the baseline was interrupted when Docker's storage
reported I/O errors. The test API readiness endpoint reported PostgreSQL
and the worker unavailable. The test scripts use synthetic data.

Static browser diagnostics loaded the edited component and its CSS
with a local harness and synthetic rows. Chromium and WebKit verified
column alignment, row height, the sticky toolbar, Tab, F2, automatic
reveal and focus of an invalid tax field, and 320/390/760/1440/2560 px
widths. The harness has no database connection and supplies test
amounts. These observations supplement the application acceptance.
They do not establish persistence, permissions or Studio behavior in
the running application.

An early harness run showed that opening a disclosure in the native
invalid event did not always focus its input. The first invalid control
now receives focus on the next frame when the browser did not focus it.
The reopened control passed the focused browser diagnostic in both
engines.

Typecheck, lint and the optimized build passed. The focused Vitest run
passed 251 tests across 33 Sales and Studio files. The framework, ERP
catalog and AP08 package validators passed.
After the authorized Docker Desktop restart, the existing PostgreSQL and
Redis containers started with their original volumes. PostgreSQL completed
automatic WAL recovery. The worktree migration and role checks passed
against the restored test database. Local acceptance then resumed.

## Visual review

The local comparison in `.runtime/ux04/abnahme.html` pairs 15 PNG views.
Both builds used the same saved direct order drafts and the same synthetic
offer entries. The old build uses the accepted AP08-UX.03 revision
`f4556aab`. The current build is the optimized AP08-UX.04 application.
The viewport height was 900 px for every capture.

| View | Lines | Viewport widths in pixels |
| --- | ---: | --- |
| Direct order editor detail | 1 | 390, 1440 |
| Direct order editor detail | 20 | 390, 1440 |
| Direct order editor detail | 50 | 320, 390, 760, 1024, 1280, 1440, 2560 |
| Direct order quick editor | 20 | 390, 1440 |
| New offer editor | 1 | 390, 1440 |

The 390 and 2560 px views use dark mode. The comparison opened at the
position editor on narrow screens so the fields and focus are visible.
Chromium decoded all 30 images at the recorded dimensions. The full
order views matched the viewport width without lateral page scrolling.

At 1440 px, the first stock line measured 554 px before the change and
45 px with the matrix. The heading and the fields follow the reference's
article, description, quantity, unit, price, discount and net order.
The stable screenshot record with 50 positions has a first line net
amount of EUR 721.08 and a document net amount of EUR 4,841.00.
The editor used the matrix at 1280, 1440 and 2560 px in that workspace.
At 1024 px the navigation and workspace rail left too little room for
the matrix. The stacked fields also remain in use at 760, 390 and
320 px and in narrow quick panes. At 320 px a single control occupies
each line. The narrow quick pane still requires its own vertical scroll.
The order title, customer fields and Orbit navigation remain part of
the existing record workspace.

The capture script is `.runtime/ux04/visual.ts`. After the first pass,
the narrow captures were repeated at the centered description field
and the Quick totals were allowed to resolve. Both builds were repeated
with the same fresh synthetic records. `comparison-check.mjs` verifies
dimensions and image loading in the local comparison.

## Acceptance

The editor reuses the project catalog's authorized stock location for
selected stock items. Sets keep their location selector. The draft
catalog provides eligible items and locations. Stock quantities and
fulfillment commitments require the existing reservation or booking
context. The rows never represent location membership as inventory
availability. The set, article relation and no-Inventory cases use
their original authorization checks.

The first live review found a line-number heading wrap and a dropdown
arrow too close to the selected item's text. The final header uses
`No.` and reserves space for the arrow. Wider editors cap the numeric
columns so the article and description receive the extra width.
The line amounts and document totals use the same server preview. A
worktree-scoped focus lookup opens the exact invalid row, including
when separate drafts contain the same line index.

The browser checks for 20 and 50 saved positions update the last line
from 1.5 to 2.5 hours and compare exact per-line and document totals
against the API. They reopen the saved draft and compare its version
and values. The 50-position case also closes an invalid tax field,
tries to save, checks that the original server draft remains intact and
verifies the editor's focus before correcting the field.

Legacy tests now open the relevant native action group under the
AP08-UX.03 header. The offer tests wait for address and localized item
texts to load before saving. Both changes use observable UI signals
and preserve their original API and persistence assertions.


### Browser and focused results

| Local run | Coverage | Passed |
| --- | --- | ---: |
| `matrix-chromium-final` | Chromium matrix and Studio publication | 5 |
| `drafts-chromium` | Order drafts, offer work tabs and order work tabs | 10 |
| `offers-chromium` | Offer lifecycle | 2 |
| `quantities-chromium` | Commercial units and order confirmation | 4 |
| `invoice-core-chromium` | Invoice draft and AP08 core acceptance | 4 |
| `profiles-chromium` | Process profiles and F06 | 3 |
| `direct-chromium` | Immediate sale | 2 |
| `matrix-webkit` | WebKit matrix and Studio publication | 5 |
| `matrix-native` | Chromium native fallback | 4 |
| `matrix-unlicensed` | Chromium unlicensed fallback | 4 |
| `legacy-ap02` | AP02 customer, conditions, addresses and commitment | 5 |
| `legacy-inventory` | Inventory article relations and trade set | 2 |
| `legacy-operations` | Sales Operations and Finance handoff | 1 |

All 51 executed browser checks passed on the reviewed application build.
The standard and fallback cases reuse the same native draft. Chromium and
WebKit covered the matrix and the stacked form. AP02, Inventory and Sales
Operations used their separate local pilot fixtures. No browser check in
the listed runs skipped.

The final focused Vitest run passed 310 tests across 43 files. It
included the real draft, offer, quantity, permissions, profile and Studio
integration tests. Typecheck, lint and the optimized build passed. The after images in all 15 comparisons and the supplemental focus images use
the reviewed build. The diagnostic runner split captures across sessions after a
Chromium screenshot protocol error. The mobile attempt subsequently
observed HTTP 200 on the server quote, EUR 4,841.00 in the compact
summary and the original tax and stock location in the expanded row.

The complete repository suite ran for 3477.84 seconds.
All 9,788 executed tests passed across 942 files. The Vitest reporter
finished successfully. The outer shell could not assign its reserved
status variable after that summary had been written.
The configured optional runs skipped 9 tests. They cover Inventory benchmarks and the separately configured n8n customer-context environment.
The PostgreSQL driver reported its concurrent-query deprecation warning.
The generated knowledge evaluation timing report was excluded from the change.

### Reproduction

```sh
node scripts/test-db-for-worktree.ts
pnpm lint
pnpm typecheck
pnpm build
bash .runtime/vitest.sh packages/studio/src/ apps/web/src/modules/sales/ \
  apps/api/tests/sales-{order-drafts,order-revisions,offer-lifecycle,offer-workspace,trade-sets,process-profiles,discount-approval}.integration.test.ts \
  apps/api/tests/orbit-studio{,-profiles,-personal}.integration.test.ts
source .runtime/ux03/validator.sh
bash .runtime/vitest.sh --reporter=verbose
pnpm framework:check
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
PYTHONDONTWRITEBYTECODE=1 python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py
```

Vitest used the repository's runner with the primary checkout's local
environment. The worktree setup overrides the integration database and
queue scope. KoSIT used the locally installed validator and rules
pinned by AP08.37. The browser fixture served the isolated Sales API
on port 4321 with external writes disabled. The optimized local web
app ran on 4320. The central runner commands are
`.runtime/ux04/ap08-run.sh`, `browser.sh` and `legacy-run.sh`.
They start the respective fixture configurations and invoke
`pnpm test:e2e`. Browser results are kept in `.runtime/ux04/`.


## Boundaries

The existing source-bound invoice editor retains its original layout
and workflow. Availability in the position editor uses authorized
catalog information. The actual stock check remains with the owning
fulfillment or booking workflow. The production environment is outside
this local acceptance. AP08-UX.05 remains the next task and was not
started.
