# AP08-UX.18 Compact Sales draft workspaces

| Item | Value |
| --- | --- |
| Starting revision | `69b8a408b426124801b4c64ddd13eccbc03cc473`, locally accepted AP08-UX.17 with the single ERP sidebar and Orders toolbar |
| Implementation revision | `1e96aa421becf939e352a32dbb570536eaea8034` |
| Status | DONE locally. |
| Branch and environment | `codex/orbit-ap08-ux18`, local Web and API on loopback with isolated PostgreSQL, Redis and synthetic accounts and records |
| Workflow and risk | Feature workflow, medium risk, web frontend profile. The native Next.js, Fastify and PostgreSQL stack owns the same data, authorization and document transitions. |
| Requirements | UX-006, UX-007, UX-015, SAL-002 and SAL-003. [Package supplement](../AP08-UX.17-19.md) and [Studio coverage](../studio-ap08-ux.18-coverage.json). |
| Next task | AP08-UX.19 stays TODO pending Mario's authorization. |

## Functional acceptance

- The standard full Order and Offer editors expose one document heading with
  customer and status, a primary Save action, Save & close and Cancel. Less
  frequent editor actions are available from More actions. Order release and
  Offer review and lifecycle actions retain their native paths.
- Customer, currency, payment method and payment term are directly available.
  The Order uses its existing promised delivery date. The Offer retains the
  validity date and existing delivery terms and instructions. Its owning
  contract has no distinct promised delivery date field.
- Billing, delivery and extended terms retain the existing document values and
  permissions. The Order dialog and Offer conditions popover preserve the grid's
  y position, scroll offset and row count. The keyboard focus returns to the
  opening control on dismissal. A real configured method and term persisted
  with native customer defaults and the manual price and tax calculation.
- The integrated position grid exposes one server-calculated discount, net, tax
  and gross summary. Search, bulk and manual insertion, quantity, unit, price,
  line discount, availability and tax keep their existing controls and readers.
  Keyboard tests cover insertion, invalid input focus, explicit alternatives
  and reaching Save at position 50. Quick retains its own existing presentation.
- Live browser checks against the isolated API covered immutable order
  confirmation PDF and explicit reservation, offer revision, release and
  acceptance, exactly-once conversion, layout and profile changes guarded by a
  dirty draft, stale version recovery, and restricted module and project reads.
  Compatible published layouts and incompatible fallback use the existing IDs,
  reader and Studio resolver.

## Matched visual acceptance

Chromium ran via the repository Playwright workflow because the Browser skill
was unavailable in the session. Matching persisted fixtures used 20 and 50
positions in each document type. Quote totals were read before final capture.
The geometry counts a position only when its top, center and bottom on the
quantity column all hit the row within the viewport, including sticky chrome
and clipped containers. The initial viewport is used without scrolling.

| View | 1366 × 768 | 1440 × 900 | 1920 × 1080 |
| --- | --- | --- | --- |
| Order, Studio | 0 → 4 | 2 → 6 | 5 → 8 |
| Offer, Studio | 0 → 5 | 3 → 8 | 6 → 10 |
| Order, native | 0 → 4 | 2 → 6 | 5 → 8 |
| Offer, native | 0 → 5 | 3 → 8 | 7 → 10 |

Both line counts and color modes produced the displayed desktop values. At
1366 × 768 and 1440 × 900, customer, payment fields, save actions, totals and
the first positions are simultaneously reachable in the standard desktop
workspace. At 390 px, the single-column editor still requires normal scrolling
to the positions. Mobile browser checks cover entering the grid and editing
and saving visible rows without page-level horizontal overflow.

The final gallery contains 64 reviewed pairs at 1366 × 768, 1440 × 900,
1920 × 1080 and 390 × 844 in light and dark with Studio enabled and disabled.
Additional widths 320, 760, 761 and 2560 tested page overflow across the
four specimens. Successful captures resolved the correct Orbit routes, loaded
the editor and calculation, and recorded zero JavaScript exceptions. Local
artifact paths are `.runtime/ap08-ux18/index.html`,
`.runtime/ap08-ux18/comparison.png` and
`.runtime/ap08-ux18/row-comparison.json`. The two capture manifests and original
screenshots sit in the gallery's before and after directories.

## Automated verification

- Frozen dependency installation, lint, TypeScript, optimized build, framework
  gate, source import boundaries, secret-pattern scan and Compose checks passed
  with the repository's Node 24 runtime.
- 277 targeted Vitest tests passed across 43 files. They cover Sales order
  drafts, release, pricing, offer lifecycle and workspace, Orbit Studio layouts
  and profiles, and Sales and shared Web components.
- Studio Chromium contributed 29 distinct passing scenarios, including both new
  viewport checks. The browser reruns covered the isolated fixture's initial
  rate window, the secondary action disclosure, an unset quote, the revised
  terms assertion, keyboard focus restoration and visible Offer revision.
  The local fixture's request limit and origin checks remained in place.
- Native Chromium passed four distinct scenarios. The two desktop density
  scenarios also passed with the added resize regression. The other cases
  covered native Offer mobile editing and returning to an Offer from an Order
  work tab.
- The optimized build passed three Chromium cases without a Designer
  entitlement. The Orders list and both full editors remained available.
  Both editors passed the desktop, terms overlay and viewport-resize checks.
  The horizontal-overflow assertion uses the actual document width so browser
  scrollbar geometry is allowed. Across the three modes, 36 distinct
  functional browser scenarios passed.
- The 47-task AP08 core package validator and 11 ERP catalog tests passed.
  Test and capture logs are under `.runtime/ap08-ux18/`. The rest of the
  monorepo is outside this focused acceptance.

## Reproduction and rollback

Use the repository worktree database setup and
`scripts/ap08-order-list-fixture.ts` with the Order workspace, terms and
invoice fixture options. Serve the same synthetic database for the .17 and
.18 Web revisions. The local `.runtime/ap08-ux18/capture.cjs` creates the
matched 20/50 specimens and captures the matrix. Use that specimen file as
`E2E_AP08_UX18_SPECIMENS` or keep its default location. Set
`E2E_AP08_MODE`, `E2E_SEED` and `PLAYWRIGHT_BASE_URL` and run
`pnpm exec playwright test ap08-ux18-editor-density.spec.ts`. Studio,
commercial terms, keyboard entry, Quick, quote, work-tab and lifecycle
regressions are covered by the related AP08 Playwright specs.

The review covers responsive layout, focus, scoped data, stored Studio
layout compatibility and draft transitions. Both local commits can be
reverted. The task introduced no schema, business API or production
configuration change.
