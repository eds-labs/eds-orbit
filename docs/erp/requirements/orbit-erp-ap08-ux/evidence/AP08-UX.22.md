# AP08-UX.22 Offer, order and confirmation

| Item | Value |
| --- | --- |
| Starting revision | `8feccf16`, the locally accepted AP08-UX.21 checkpoint descended from fetched `origin/main@d9d2e7ef`; local `main@4532889d` was inspected and left untouched |
| Branch | `codex/orbit-ap08-ux22` |
| Risk / environment | Medium, local. Native Sales UI initiates existing, permission-checked lifecycle writes. Loopback Web and API, migrated worktree DB and scoped Redis. |
| Profile / workflow | Web frontend supported by backend API and full-stack SaaS rules. Feature workflow. |
| Scope | [Package](../AP08-UX.20-26.md), [baseline contract](../AP08-UX.20-contract.md) and [Studio coverage](../studio-ap08-ux.22-coverage.json) |
| Implementation revision | See the implementation commit in [STATUS.json](../STATUS.json). |
| Next defined part | AP08-UX.23. |

## Baseline and changes

| Requirement | Delivered behavior |
| --- | --- |
| Exact source review | An accepted offer opens a protected review of its stored identity, revision, customer, addresses, currency, document language, quantities, units, prices, discount, tax and commercial conditions. It previews the existing process profile and discount gates before the explicit conversion. Legacy Sales Operations uses the same review. |
| Existing order writer and outcome | The writer consumes the accepted revision ID and retains its own current-revision eligibility, project serialization and linked-order uniqueness. The existing outcome is an already released order from the accepted offer. The native review opens that order directly. In Sales Operations success refreshes the existing work list. |
| Lost response and related records | The UI reads the authorized offer again to reconcile a lost or ambiguous response. A linked result opens the existing order. A failed read requires checking status before another explicit attempt. The order's native Follow-up action opens the exact source offer. Existing list-return and work-tab context is reused. |
| Confirmation and history | The Output action opens a verified current revision archive when it exists. Otherwise eligible roles can choose the released issuer and explicitly issue the pinned revision. An issued receipt opens its exact archive. Older revisions stay selectable in the existing confirmation history and are distinguished from the current revision. |
| Scope guards | Current revision, Sales role, module and license rules continue to be enforced by the existing readers and writers. Confirmation output, mail, inventory and financial actions remain separate explicit operations. No API payload, MCP exposure, persistence or schema changes were needed. |

## Sales workflow

1. Release the current offer and record acceptance. Choose **Create order**,
   review the exact offer revision and its conditions, and confirm the conversion.
2. The released order opens. Use **Follow-up documents** to return to the source
   offer. An already converted offer provides **Open order**.
3. In the order's **Output** group, choose **Issue order confirmation**, select
   the released issuer and confirm. The issued record opens. Use **Open order
   confirmation** for the current archive, or the confirmation history to select
   an older revision.

## Reproduction

Prepare the isolated worktree database as described in the repository README. Use `scripts/ap08-order-list-fixture.ts` with `E2E_AP08_MODE=studio`, `E2E_AP08_ORDER_WORKSPACE=1`, `E2E_AP08_INVOICE_ISSUANCE=1` and `E2E_AP08_OUTPUT=1`. Seed and serve locally with this worktree's own DB and Redis namespace. Start the frontend at port 4320 with its API origin pointed at loopback port 4321. Set `E2E_SEED=.runtime/ap08/browser-user.json`, `PLAYWRIGHT_BASE_URL=http://localhost:4320` and `PLAYWRIGHT_CHANNEL=chrome`. Run the two workflow specs `ap08-offer-lifecycle` and `ap08-order-confirmation`. For the before capture use the start-revision UI and `E2E_AP08_UX22_PHASE=before`. Add `E2E_AP08_ADVANCES=1` and its separate seed for discount-approval coverage.

The fixture uses synthetic records and test-mode write gates. The before/after comparison records the conversion dialog and the issued confirmation under the ignored `.runtime/ap08-ux22` directory. The lifecycle test starts with UI creation, editing and release, and records browser requests to ensure conversion and confirmation do not initiate an output or stock write. A test intercept drops the browser response after a real API conversion, then observes the recovered scoped record. The follow-up revision uses the existing preview and approval API and compares the SHA-256 and exact bytes from the original archive. Direct order drafts retain the existing separate release review, exercised in the confirmation suite.

## Verification


The local logs and captures are under `.runtime/ap08-ux22/`. The `index.html`
gallery shows the .21 baseline dialog beside the exact-revision review, the
390 px review and the issued confirmation. The before/after exercise used the
same scenario with synthetic records. The dialog body scrolls at narrow
widths and the wide position table has its own horizontal scroll region.

| Local check | Exit / result |
| --- | --- |
| Frozen install, Prisma generation and worktree migration/grants (`setup.log`) | 0. Existing migrations applied to the isolated test database. |
| `CI=true node --env-file=.runtime/local.env --env-file=.runtime/test.env node_modules/vitest/vitest.mjs run` with focused Sales, Studio, queue and RLS filters (`regression.log`, `access.log`) | 0. 325 tests in 40 suites plus 7 route access matrix tests. The offer integration covers rejection, expiry, stale revisions and simultaneous conversion. The regression includes order release, immutable confirmations, document dispatch and Sales MCP. |
| Vitest focused on the Offer header, commercial approval, pricing, trade sets and process profiles (`offer-unit.log`, `commercial.log`) | 0. 9 header tests and 41 commercial tests. |
| `pnpm test:e2e ap08-offer-lifecycle -g 'revises an offer from Quick and full'` with the before switch on .21 (`before.log`) | 0. 1 real Chrome scenario and before capture. |
| `pnpm test:e2e ap08-offer-lifecycle ap08-order-confirmation ap08-order-revision ap08-ux-09-case-a ap08-sales-quantities` with Studio enabled (`studio-final.log`) | 0. All 10 passed in one run, including Quick/Full, Studio publication/restoration, conversion and recovery, both confirmation revisions, order amendment, quantities and the sale through payment. Initial runs exposed fixture language and stale route/selector setup for the mobile back link and compact draft/review modes. |
| `E2E_AP08_ADVANCES=1 pnpm test:e2e ap08-discount-approval` (`discount-final.log`) | 0. 3 passed, including conversion preview, direct sale and restore of older layouts. |
| `E2E_AP08_MODE=unlicensed pnpm test:e2e ap08-offer-lifecycle ap08-order-confirmation` (`unlicensed.log`) | 0. 3 passed, including confirmation issuance and real recovery after a committed conversion. Two Studio Designer publication cases skipped by design in this entitlement variant and passed with Studio enabled. |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` (`lint.log`, `typecheck.log`, `build.log`) | 0 for each, including source boundaries, root and web TypeScript, Prisma client generation and the optimized web build. |
| `pnpm framework:check`, `pnpm secrets:check`, `python3 scripts/erp-requirements/cli.py validate`, `python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py`, `git diff --check` | 0 for each. 621 catalog entries and 47 core AP08 tasks validated. |

## Boundaries and rollback

The two additional browser specs for EOP 36 Operations and Inventory trade sets
have updated selectors for the shared conversion review. The previous EOP 36
seed stops at issuer release with `SALES_DISABLED` (`legacy-seed.log`) because
it activates Finance and Work without activating Sales. The separate Operations
browser case was therefore not run. With the AP08 fixture, `E2E_INVENTORY=1
pnpm test:e2e sales-trade-sets.spec.ts` passed the shared review and created
the linked order, then timed out at the Inventory product-safety link
(`trade-set-browser.log`, exit 1). The AP08 carton scenario passed the legacy
conversion, delivery and invoice controls. The focused API suites also passed
for EOP 36 and trade sets. The
common PDF and mail workflows remain assigned to AP08-UX.24 and .25.

A local revert restores the prior UI and tests. The existing protocol, archive,
queue and data formats remain compatible. The isolated fixture creates no
production records. No push, merge, production deployment or real mail was
performed.
