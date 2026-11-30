# EOP #36 local validation — 2026-11-30

The subsequent owner-approved production rollout and live verification are recorded
in [EOP #36 production rollout](../deployment/EOP_36.md). This document preserves
the local acceptance checkpoint.

## Scope and source

EDS-Labs/EOP area task #36 and plans #13, #22, #21, #26, #27, #29 and #30 were read through the Orbit connector. Implementation started from `42dd08a7`; current upstream `8c5996a0` (independent CMS schema fix) was integrated before final validation. The work is local on `codex/orbit-eop36`. No production migration, enablement, customer send or real payroll/accounting data was used.

User-confirmed inputs: B2B and B2C; initially EUR and USD with currency support inherited from Finance; configurable tax with 19% in the sample; 480 scheduled minutes; explicitly selected issuer banking and contact data. Jurisdiction, HR location and statutory working-time/tax/invoice rules remain open. Europe/Berlin is a synthetic DST fixture only. See [pilot scope](../SALES_OPERATIONS_PILOT.md).

## Sales and Finance handoff

The isolated database integration fixture covers EUR/B2B and USD/B2C. In both:

1. Accept an immutable five-unit offer referencing the CRM party; reserve five.
2. Deliver three; persist a delivery with a stable request key and request hash.
3. Issue three at 100.00 net each and 19% tax: **300.00 + 57.00 = 357.00**. Two units remain outstanding and reserved.
4. Repeat the identical handoff concurrently and sequentially. It returns the same issued-document ID, invoice ID and original PDF; there is one Finance receivable and posting.
5. Record a 100.00 payment and 59.50 credit. Both the issued-document view and Finance report **197.50** open.
6. Change the protected company address. The archived original snapshot and PDF stay unchanged. Only the owner-approved bank account is in the released issuer; the unselected account is absent.

A competing reservation for the last unit has one winner. Stock return/adjustment ledgers explain the remaining balance. Immutable invoice updates and deletion grants are denied. Unauthorized issuer release, Finance viewer access, disabled module and cross-project requests are refused.

## Five internal acceptance cases

| Case | Observed result |
| --- | --- |
| #21 Personnel | Night shift and breaks produce 450 minutes; an independent approval preserves before/after and reason and changes actual time to 480 against 480 scheduled. DST cases yield 510/390 minutes. Ordinary project ownership sees no HR rows; project-time records stay separate. Absence request/approval is tested separately. |
| #26 Contracts | A released document amendment replaces the pending Dec 1 deadline with Dec 2 at 09:00 Europe/Berlin. The old revision is superseded; the new reminder is recorded once. A second contract cannot broaden the bound document's reader list. |
| #27 Subscriptions | Eleven competing assignments against ten seats yield ten. Returning one permits one new assignment. Repeating a contract/period produces the same frozen draft. Effective terms preserve historical periods. A delayed repeated payment reference creates one payment and changes no module entitlement. |
| #29 Equipment | One inventory item is issued, transferred and returned; the cutoff view retains the intermediate holder. Parallel issue requests have one winner; maintenance is notified once. |
| #30 Quality | Starting on V1 pins V1 after V2 is released. One failed step creates exactly one Work corrective task under retry. Implementation requires a completed Work task; effectiveness is a separate confirmation by another person. The scoped audit export includes source/version, results and Work events. |

## Verification

- Worktree-local database `orbit_test_eds_orbit_c8a897`, provisioned/migrated through `scripts/test-db-for-worktree.ts`; no shared test/production database reset.
- **87 tests in 10 files passed**: operations integration, access matrix, RLS matrix, queue dispatch, Finance ledger/integrity/routes, protected company data, Work services and shared money arithmetic. Command uses the configured local environment with `vitest run --hookTimeout=120000 --testTimeout=120000` and those ten test files.
- The access snapshot adds **44 method/route cases**, with **zero changed or removed existing cases**. Anonymous/outsider and disabled-module outcomes remain denied. Enabled-module authorization and all 24 new tables' tenant isolation/restricted grants have their own populated domain fixtures.
- OpenAPI regeneration adds **42 paths**, with **zero changed or removed existing paths**. The generated TypeScript client was regenerated too.
- The archived browser invoice was independently parsed by the existing isolated PDF parser: one page, quantity three, 19% tax and EUR 357.00 total.
- `pnpm secrets:check`: passed (runtime/dependencies excluded; bounded pattern scan).
- `pnpm lint`: passed; source guards and import boundaries report zero violations.
- `pnpm typecheck`: passed. The final `pnpm build` also reruns root and web TypeScript successfully.
- `pnpm build`: passed; Prisma client generation, optimized Next.js compilation and route generation completed.
- `pnpm framework:check`: passed with zero errors/warnings.
- `git diff --check`: passed.
- Full suite completed in two batches: **734 test files passed, one skipped, no remaining failures**. The first standalone batch passed 604 files / 7,973 tests, skipped one file and exposed one pre-existing CMS settings-label violation. The German and English hint now names the actual settings path. The remaining 130 files plus six affected CMS/API settings files passed (136 files / 489 tests, 111.21 seconds). The final Vitest result inventory contains all 735 discovered files with no failed result. The first batch took 2,015.92 seconds; this is not represented as a single uninterrupted green run.
- An earlier concurrent full-suite attempt hit five 30-second timeouts in `daily-social-automation.integration.test.ts` and was interrupted. The standalone suite used 120-second test/hook limits and that test passed; the interrupted attempt is not counted as a pass.

## Browser and accessibility

`E2E_OPERATIONS=1 PLAYWRIGHT_BASE_URL=http://localhost:4370 pnpm test:e2e apps/web/tests/sales-operations.spec.ts`: **passed (43.8 seconds; 44.3 seconds total)** against the final optimized production build (`next start`), using a real local API, database and synthetic login.

The browser creates the item and five-unit offer, accepts it, reserves five, delivers three and issues the three-unit invoice. An authenticated repeated POST returns the same invoice; the native page shows two outstanding. It downloads the archived PDF, approves the independent time correction, issues/returns a device and reads its history, completes one failed quality step and downloads its audit export.

All five populated views (`finance/sales`, `finance/contracts`, `work/personnel`, `work/equipment`, `work/quality`) were checked at **320, 390, 760, 761 and 2560 px**. There is no document-level horizontal overflow and no page error. Native inputs/selects have accessible names; confirmation checkboxes, pending buttons and error alerts are used. Details summaries and document/action links have 44 px minimum targets. Screenshots were visually inspected; panel insets and long labels were corrected and the test rerun.

- [320 px sales screenshot](sales-operations/finance-sales-320.png)
- [2560 px quality screenshot](sales-operations/work-quality-2560.png)

Reproduce fixtures with `scripts/seed-sales-operations.ts` only after loading this worktree's test configuration (`DATABASE_URL`/`AUTH_DATABASE_URL` mapped to its `TEST_*` URLs, `EXECUTION_MODE=test`, external writes off). Enable Work, Finance, Modules, Module Roles and Files only in that local process. File fixtures need a separate synthetic `FILES_ENCRYPTION_KEY` with the database backend. The script refuses a database other than its worktree test database. Synthetic credentials are written only to ignored `.runtime/e2e-user.json` with mode 0600. No worker or external provider is required for the browser test.

## Security, deployment and recovery

New models have composite tenant foreign keys and FORCE RLS. The business role cannot delete their history; issued documents, stock/equipment events, issuer releases and approved instruction/period snapshots are append-only. Correction decisions and revision reminders have column-level update grants. HR data additionally requires employee/assigned-manager/explicit-HR context. Finance files remain private to Finance's authorized document routes. The document registry adapter returns a pinned authorized reference without cross-module imports. Commercial document audience changes cannot silently widen an existing binding.

The migration is additive. Existing company-profile encryption and access routes are retained. Rollback must preserve the new histories and schema; do not drop tables or replay issued invoices. Main pushes auto-deploy production and therefore remain outside this local task without separate approval. The schema input hash is `87e06e3cf5e3e4274c2436208c368043760be48b5e74ecf2e5309b149225976c`; a production deployment requires approval of that exact hash and the usual backup/recovery checks in [Coolify deployment](../deployment/COOLIFY.md).

Remaining product scope is explicit in the pilot guide: jurisdictional compliance, structured e-invoice formats, customer email dispatch, HR availability calendar projection and barcode/camera scanning have not been accepted by this technical pilot.
