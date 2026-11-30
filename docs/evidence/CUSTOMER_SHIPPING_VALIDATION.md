# EOP #37 local validation — 2026-11-30

The subsequent authorized production rollout is recorded in
[EOP #37 deployment](../deployment/EOP_37.md). This document preserves the local checkpoint.

## Risk level and environment

High risk: customer authorization, stock references and external booking recovery.
Isolated local worktree `codex/orbit-eop37`, based on current upstream `23b2f276`.
Plans #28, #31, #23, #25 and existing #22 were read through the Orbit connector.
The user explicitly deferred **all #28 implementation**. The selected service
path is a return, as permitted by the current “repair or return” instruction.
No production deployment, provider purchase, customer message or real customer
record was involved. See the [change plan](../plans/EOP_37.md) and
[pilot/runbook](../CUSTOMER_SHIPPING_PILOT.md).

## Duplicate message and booking recovery

The durable fake carrier's ledger is outside Orbit's transaction/database. Its
first booking commits a booking ID, tracking number, cost and synthetic PDF, then
throws to represent a lost network response. The fixture creates a fresh adapter
instance from the same ledger before recovery.

1. Submit two identical synthetic shop messages concurrently to the existing #22
   offer/order/reservation service. There is **one order and one reservation**
   (two units). This is a test fixture, not a shop adapter or ingress API.
2. Deliver one unit and prepare its package. Repeating the package returns the
   same ID; exceeding the delivered position is refused.
3. Book and lose the response. Orbit retains `uncertain`; the carrier has exactly
   one booking. An unknown lookup retains uncertainty without another book call.
4. Restart the adapter and resume concurrently three times. The stable reference
   resolves to the original booking: **one carrier booking, one label File and
   one encrypted FileBlob**, plus the original order/reservation. Replaying the
   shop fixture after delivery still returns the same order.
5. Synchronize duplicate/equivalent/stale tracking twice: the package reaches
   delivered without regression and has two forward status notifications, once
   each for transit and delivery. Notifications are visible portal records;
   outbound email/SMS dispatch is outside this pilot.
6. Deliver the second unit as a separate package. Create a return linked to the
   first package, reverse its addresses and book its return label. Three packages
   have three separate tracking numbers. Repeating physical receipt creates one
   stock return movement. No invoice/refund or repair authorization is inferred.

## Customer separation and live revocation

Customers A and B are separate CRM companies/contacts. Their accounts have **no
workspace or project membership**. One existing customer signs in and redeems an
invitation; another creates an account through its active invitation. Arbitrary,
expired, revoked, wrong-email and reused tokens are refused. Disabled portal or
Finance gates prevent customer access/account creation.

Each company receives an explicit released document version. V2 stays private
when only V1 is released/granted. Cross-company/project IDs, forwarded links,
anonymous reads and internal Finance endpoints are denied. The customer
projection excludes internal return reasons, shipping cost and raw file IDs.
Offer acceptance pins the current version and original actor/time; a stale
version is refused and a repeated decision is idempotent.

In two concurrent browser contexts, owner withdrawal removes A's document from
its already-open page, while its separately granted shipment and B's document
remain accessible. A's existing cookie and forwarded URL return 404. Member
revocation then removes all A's objects. Server checks take effect on the next
request; the visible UI refreshes at most every three seconds, on focus and on
return from a hidden tab, and clears data on failure/when hidden. Already
previously downloaded bytes cannot be recalled.

The integration suite also suspends object-storage IO, commits a grant revocation,
then resumes the download: the second authorization check refuses the bytes.
Source version withdrawal likewise stops access. FORCE RLS and composite project
FKs protect all five tables; the restricted app role cannot rebind grants or
rewrite/delete event history. Mutations use the existing project transaction
lock, and files/label pointers finalize atomically on the database file backend.

## Browser and accessibility

`E2E_CUSTOMER_SHIPPING=1 PLAYWRIGHT_BASE_URL=http://localhost:4370 pnpm exec playwright test apps/web/tests/customer-shipping.spec.ts` passed against the **optimized
production build** (`next start`): one scenario, 8.7 seconds total. It uses the real
local API/database/authentication without mocking HTTP responses.

Covered: lost booking response and recovery, archived label download, tracking,
return creation, invitation signup/redemption, offer acceptance, separate customer
contexts, live object/member withdrawal and same-session downloads. All three
populated views (`finance/shipping`, `finance/customer-access`,
`customer/[projectId]`) pass overflow assertions at **320, 390, 760, 761 and
2560 px**. The customer view also passes in German/dark at 390 px. Screenshots
were inspected; there are no browser page errors. Inputs/decisions have native
labels, confirmation checkboxes, visible status and shared focus/button styling.
Safari-specific acceptance was not performed.

- [German customer portal, dark, 390 px](customer-shipping/customer-dark-de-390.png)
- [Shipping and origin-linked return, 2560 px](customer-shipping/shipping-2560.png)

## Verification

- Isolated database `orbit_test_eds_orbit_f67eb7`; final migration replay and domain
  verification used a second fresh database `orbit_test_eds_orbit_37d169`. Migration,
  least-privilege grants and real-role isolation checks passed. The shared test
  database and production database were never reset or migrated. After the full
  run, the original worktree-only database was recreated from the final migration
  inputs; the temporary verification database/worktree were removed.
- **45 tests in five files passed** on the fresh database (51.97 seconds): customer
  shipping, existing sales operations, access matrix, RLS matrix and queue dispatch.
  This includes all nine customer/shipping scenarios. Test/hook limits were 120
  seconds; the earlier focused run with 30-second defaults also passed.
- Full regression attempt completed: **732 files passed, three failed, one skipped**
  (736 files; 8,432 tests passed, five failed, seven skipped; 2,353.51 seconds).
  It began before the invitation-bound registration endpoint was finalized. Its
  cached server lacked that route: the final snapshot expected `/register`, and
  the new signup test received route-not-found. These account for two access-matrix
  failures and one signup failure. **All seven access-matrix tests then passed on
  the unchanged final commit** (35.45 seconds), as did **all nine domain tests**
  (5.64 seconds, default 30-second limits), without snapshot regeneration or code
  changes. The same suites also passed on the fresh database above.
- The other two failures were 30-second timeouts in the unchanged daily Social
  automation suite; timeout cleanup also reported a transaction deadlock. Both
  affected tests and cleanup passed in a separate fresh-database run (15.38 seconds
  total, 120-second limits, 47 unrelated cases skipped). Thus every failed case
  has a successful final-commit follow-up, with no remaining reproduced failure.
  This is **not** represented as a single uninterrupted green full-suite run.
- `pnpm lint`: passed; source guards and import boundaries report zero violations.
- `pnpm typecheck`: passed; root/web types also passed again in `pnpm build`.
- `pnpm build`: passed; Prisma generation, optimized Next compilation and route
  generation completed, including the standalone customer route.
- The synthetic label was independently parsed with PDF.js: one page, the expected
  tracking number and an explicit “NOT FOR SHIPPING” marker.
- `pnpm secrets:check`: passed bounded pattern scan, runtime/dependencies excluded.
- `pnpm framework:check`: passed with zero errors/warnings.
- `git diff --check`: passed.
- Regenerated OpenAPI adds **17 paths**, with no existing paths changed/removed;
  the generated client was regenerated too. AST comparison confirms 35 added
  path/operation members and zero existing members changed/removed. Access matrix adds **18 method/route
  cases**, with no existing case changed/removed. Public invite-bound account
  creation is intentional; valid-token, module and identity restrictions have
  independent populated negative tests. No versioned commerce API was added.

## Security, deployment and remaining scope

Invitations contain random 32-byte secrets, stored only as hashes, passed in the
URL fragment and removed from browser history after reading. Responses are
private/no-store, documents remain version-bound, and no raw storage URL is sent
to the customer. Generic public signup remains disabled. New customer accounts
receive no internal membership. Existing origin checks protect mutation routes.
No new production dependencies, AI calls or agent/MCP capabilities were added.

The additive migration is `202611300003_customer_shipping`. It creates no
backfill and rewrites no existing rows. Deploy migration/grants before application.
Production requires explicit approval and schema input hash
`dd98edb167b79f26509fe3a6775dd897ec2149c0857debcace385edc0fb48216`.
Portal access defaults off. Rollback disables the portal/reverts application code
while retaining booking references, encrypted labels and audit history. Never
replace an uncertain provider reference to force another booking.

Open: real carrier selection/credentials and sandbox acceptance (idempotent
booking plus reference lookup required), database file backend requirement,
partial returns and full repair/warranty/costing flows, outbound customer messages,
legal retention rules, and production rollout. #28 remains explicitly deferred
to the later external e-commerce module/REST API. No overall area or provider
production acceptance is claimed.
