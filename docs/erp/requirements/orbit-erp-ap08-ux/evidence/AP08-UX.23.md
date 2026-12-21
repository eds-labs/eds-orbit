# AP08-UX.23 Fulfillment to billing

| Item | Value |
| --- | --- |
| Start | Local .22 checkpoint `38b8f49d`, based on refreshed `origin/main@d9d2e7ef` |
| Branch | `codex/orbit-ap08-ux23` |
| Risk / environment | High / local. Read models and navigation sit next to inventory and invoice actions, and the added exact filters return tenant data. Existing transactions, approvals, permissions and durable identities govern writes. |
| Profile / workflow | Web frontend, supported by backend API and full-stack SaaS rules. Existing Next.js/Fastify/PostgreSQL stack and feature workflow. |
| Scope | [Work package](../AP08-UX.20-26.md), [baseline contract](../AP08-UX.20-contract.md), [Studio coverage](../studio-ap08-ux.23-coverage.json) |
| Implementation | See the revision in [STATUS.json](../STATUS.json). |
| Next | AP08-UX.24 |

## Behavior

| Area | Delivered |
| --- | --- |
| Delivery | The existing assistant exposes read-only stock locations where available, opens the exact source revision for review, keeps the approval and confirmation steps, and shows the registered delivery and separate booked/remaining quantities. Retries reuse the existing attempt identity. |
| Invoice from an order | Follow-up actions open the existing draft editor for a single verified source. For several sources, choose delivery notes for the existing grouping check or select an eligible service proof. The review shows open quantities per source and explains incompatible groups. Existing drafts and issued invoices are linked from the exact Order ID. The order return carries the existing list visit so its active filter and Quick selection can be restored. |
| Invoice from the source | Delivery notes and service proof projections expose existing draft and invoice references. Opening, reviewing, saving and issuing remain distinct. The longer flow restores the Order or Delivery context after opening the issued invoice. |
| Rights and operations | The current scoped readers and owners enforce Sales, Inventory, Logistics, Finance and project permissions. Source filters are optional parameters on the existing Sales read route. They use persisted scoped identities and retain paging. MCP capabilities and writers are unchanged. The read filters use the persisted allocation/draft source IDs inside the existing workspace/project predicate and RLS transaction. User-entered references do not select a different document. |

## Local reproduction

Use the repository worktree database procedure. Seed and serve
`scripts/ap08-order-list-fixture.ts` with `E2E_AP08_MODE=studio`,
`E2E_AP08_ORDER_WORKSPACE=1`, `E2E_AP08_INVOICE_ISSUANCE=1`,
`E2E_AP08_OUTPUT=1` and `E2E_AP08_DELIVERY_FOLLOWUP=1`.
Start the script's local worker for prepared delivery scenarios. Set
`ORBIT_API_ORIGIN=http://127.0.0.1:4321` for the Web app on 4320 and use
`PLAYWRIGHT_BASE_URL=http://localhost:4320`, `PLAYWRIGHT_CHANNEL=chrome`
and `E2E_SEED=.runtime/ap08/browser-user.json`.

Compare the start revision's UI with the current UI using the
`E2E_AP08_UX23_PHASE=before` capture mode with `ap08-order-invoicing`.
The development logs and screenshots are kept in ignored
`.runtime/ap08-ux23/` and use synthetic records.

## Verification

The local screenshot gallery is `.runtime/ap08-ux23/index.html`. The selection
baseline uses the same synthetic 5-unit scenario on .22. The final images show
the source revision, warehouse location, 2 booked units and 3 remaining units,
the order billing group, and the 390 px review. The grouped workflow also
asserts no page overflow at 320 px and restores the filtered Orders list.

| Local command / evidence | Exit / result |
| --- | --- |
| `pnpm install --frozen-lockfile`, `pnpm db:generate`, `node scripts/test-db-for-worktree.ts` (`setup.log`) | 0. Existing migrations and grants applied to worktree database `orbit_test_eds_orbit_86e815`. |
| `CI=true node --env-file=<local test config> --env-file=.runtime/test.env node_modules/vitest/vitest.mjs run sales-delivery sales-order sales-mcp sales-invoice sales-consolidated sales-service-billing sales-immediate-sale sales-operations sales-trade-sets rls-matrix queue-dispatch packages/studio/src/sales --maxWorkers=3` (`regression.log`) | 0. 386 passed in 43 suites, including replay, concurrent invoice allocation, stale preview, isolated scopes, RLS, MCP and queue. |
| Same Vitest harness with `run access-matrix sales-direct-fulfillment customer-shipping sales-final-invoice-advance sales-milestone-billing --maxWorkers=2` and with `run apps/web/src/modules/sales/order-header.test.tsx` (`boundaries.log`, `order-header.log`) | 0. 36 integration and 6 header policy tests passed. |
| `pnpm test:e2e ap08-order-invoicing` and `pnpm test:e2e ap08-delivery-followup -g 'books five units'` on .22 UI with before flags (`before.log`, `assistant-before.log`) | 0. Matching local baseline captures. |
| `pnpm test:e2e ap08-delivery-followup` and focused rerun using the isolated representative seed (`assistant-after.log`, `assistant-five-final.log`) | Final result across runs is 4 passed. Three existing cases include the real worker, authorized retry and published/profile/restored layouts. The new case delivers 2 then 3, drops the real post-commit response and verifies the replay receipt, stock and source link. |
| `pnpm test:e2e ap08-order-invoicing ap08-delivery-followup --grep 'selects order sources|books five units'` (`workflow-final.log`) | 0. Both final workflows passed. Invoice allocations remained attached to the two sources. Opening the saved draft through Quick and issuing it opened the retained PDF. The return restored the list filter and selected order. |
| `pnpm test:e2e ap08-consolidated-invoice`, `pnpm test:e2e ap08-service-billing`, `E2E_AP08_SERVICE_BILLING=1 pnpm test:e2e ap08-immediate-sale` (`grouped-final.log`, `service-final.log`, `immediate-final.log`) | 0 for each. 2 grouped, 3 service-proof and 2 native direct-sale cases. Conflicting currency is partitioned. Inventory-off sales cover service-only billing and direct sale, including Studio layouts. |
| `E2E_AP08_ADVANCES=1 pnpm test:e2e ap08-advances ap08-final-invoice` with the advance seed and corresponding API flag (`advance-final.log`) | 0. Five passed. Includes Finance authorization, changed order revision, advance application and separate Finance handoff. |
| `pnpm test:e2e ap08-invoice-issue ap08-invoice-allocations` (`invoice-final.log`) | 0. Five passed, including issued PDF content and sources, committed response recovery, competing invoice consumption, separate handoff and Studio accounting layout publication. |
| `E2E_AP08_MODE=unlicensed pnpm test:e2e ap08-order-invoicing ap08-delivery-followup --grep 'selects order sources|books five units'` (`unlicensed.log`) | 0. Both fulfillment and invoicing cases passed with the Sales capability and without a Studio Designer entitlement. |
| `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm api:generate` and generated-file diff (`lint.log`, `typecheck.log`, `build.log`, `openapi-final.log`) | 0. Source boundaries, TypeScript, optimized Next build and additive OpenAPI checked. The Node heap was raised for TypeScript. |
| Framework, secrets, ERP catalog, AP08 validator and `git diff --check` | 0. 621 catalog entries and 47 core AP08 tasks validated. |

The initial parallel browser runs collided with the test IP rate limit and
shared fixture changes to module activation and Studio profiles. Clean separate
fixtures and serial runs resolved those setup failures. The advance variant
requires the corresponding API fixture flag as well as an advance seed.


## Boundaries and rollback

AP04 follow-up acceptance here uses standard local Inventory and the native
durable worker. Deferred AP04.F live carrier and related external scenarios
remain tracked by their owner. AP06 commerce remains deferred and its blocked
AP08.38/.39 entries retain their existing status. No production execution,
provider call, migration or schema storage change was required. The OpenAPI description and generated repository client document only additive read parameters and preview fields. Reverting the
implementation commits restores the earlier read projections and controls.
