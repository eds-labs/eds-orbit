# AP07 Representatives contract for AP08.40

This local increment implements version 1 of the AP07 contract used by
[AP08.40](orbit-erp-ap08/tasks/AP08.40-vertreter.md). Representatives owns
effective assignments, references to commission rule revisions and durable
receipts for native commercial events.

## Availability and assignment history

Representatives is an independent project module. Set
`ORBIT_REPRESENTATIVES=true` in the server process, provide the
`module:representatives` entitlement and enable the module for the organization
and project. The installation flag and the project default are off.
`representatives.read` permits authorized owners and editors to read
assignments. `representatives.settings` permits owners to append a revision.
Writes resolve the canonical CRM partner identities in the same project.
The identifiers represent CRM partners and are independent of Sales user
assignments.

| Operation | Contract |
| --- | --- |
| `GET /api/projects/{projectId}/representatives/customers/{customerId}/assignment` | Read the current assignment or pass an ISO UTC `at` timestamp to read the revision effective at that instant. An authorized result is either `assigned` or `unassigned`. Responses use `Cache-Control: private, no-store`. |
| `POST /api/projects/{projectId}/representatives/customers/{customerId}/assignment` | Append `{ expectedRevision, assignment: { representativeId, ruleKey, ruleVersion } }`. Passing `assignment: null` revokes the assignment from the new effective time. Use revision zero before the first write. A stale revision yields `REPRESENTATIVE_ASSIGNMENT_REVISION_CONFLICT`. |
| `registeredRepresentativesContract().resolveAssignmentForRelease(tx, scope, customerId, at)` | Trusted native Sales operation with Sales write access. Returns the effective assignment or `unassigned`. If AP07 is inactive, it returns `unavailable`. The ID is the canonical customer partner ID from the Sales release. The assignment response carries opaque IDs and the declared rule key and version. |

The server chooses the effective timestamp after it obtains the project write
lock. Every revision is immutable. Historical partner references prevent hard
deletion through the CRM reference guard, including after revocation or module
deactivation. The project deletion cascade remains available for regular
project cleanup. A rule key and version identify the rule selected by the
Representatives owner. Rates, bases, eligibility by article and settlement
require separate AP07 domain work.

## Native event input and receipt

Call `registeredRepresentativesContract().acceptRepresentativeEvent(tx, scope, event)`
inside the native Sales or Finance project write transaction. There is no
public event endpoint. The receiver checks the producing module and the
actor's native write permission, the Representatives gate, the original
Sales release and the effective AP07 assignment at the release time.
The stored release and linked Sales allocations provide order attribution.

Every event carries `schemaVersion: 1`, `orderId`, `releaseVersion`,
`assignmentRevisionId` and `sourceId`.

| Event kind | Native source ID | Original source |
| --- | --- | --- |
| `invoice_issued` | Sales issued invoice ID | Each affected order supplies its allocation relationship. |
| `payment_recorded` | Finance payment allocation ID | `originalSourceId` is the accepted Sales issued invoice ID for the same order. Finance verifies a positive incoming allocation to the invoice's linked receivable, with a live payment. |
| `invoice_corrected` | Sales invoice correction ID | `originalSourceId` is the accepted original invoice ID. The persisted correction must include the affected order. |

Source identity is scoped by workspace, project, event kind, source ID and
order ID. A successful response is `accepted`. An exact retry is
`replayed` with the same receipt ID. A conflicting retry yields
`REPRESENTATIVE_EVENT_CONFLICT`. Payment and correction require a matching
accepted issue for the same order, release and assignment. They can be retried
after that prerequisite is in place. A consolidated invoice can therefore
produce one receipt per affected order for the same source. The event contract
carries references only. Finance retains the money and AP07 owns any future
commission basis, reversal or settlement calculation.

## Handoff to AP08.40

1. Resolve the reference at order approval and binding release with the
   existing Sales snapshot and hash rules. Use the same release timestamp for
   the final lookup and the persisted `releasedAt`. Keep exact release replay
   tied to the existing snapshot.
2. Emit the V1 events from authoritative Sales issuance and correction and
   Finance incoming allocation. For a consolidated invoice, derive each
   affected order from the native allocation records. Check optional provider
   availability within the transaction. Preserve the native business operation
   when the optional module is outside the configured workflow.
3. Display the frozen reference only after authorized object read on
   `sales.order.quick` and `sales.order.detail`. Keep configuration and any
   protected commission data with Representatives. Verify profile,
   publication and fallback behavior in Studio when AP08.40 adds the views.

## Local migration and verification

`202612140001_representatives_contract` is additive. It creates two empty
tables with forced workspace/project RLS, scoped foreign keys and matching
unique keys and indexes. Existing records need no backfill. The app role has
read and insert privileges and the auth role has no business-table grants.
Use `node scripts/test-db-for-worktree.ts` before local integration. For a
later rollout apply the schema before enabling the code. A code rollback or
disabling the installation flag retains the records. The migration and
privilege enrollment were verified on the isolated worktree database.

Catalog scope is partial for KUN-049 and PRO-020. PRE-019 and PRE-020 cover
article eligibility and individual rates and remain follow-up requirements.

### Verification commands and scope

Use the repository-pinned Node and the local Orbit test configuration.

- `pnpm exec vitest run` with
  `representatives.integration.test.ts`, `representatives-events.integration.test.ts`,
  `access-matrix.integration.test.ts` and `rls-matrix.integration.test.ts`.
  All 50 integration tests passed. Contract coverage includes signed licensing,
  separate role gates, historical selection and revocation, guarded partner deletion, concurrent revision and
  receipt conflicts, native document/allocation/correction identity,
  consolidated-order attribution and cross-project denial.
- Eight CRM tax and Studio partner master regression tests passed.
- The module catalog, module availability, route table and web navigation
  suites passed 72 tests. The targeted Representatives manifest/ownership test
  passed. The full registry suite reproduced the two Sales baseline failures
  documented in [the AP08.40 prerequisite review](orbit-erp-ap08/evidence/AP08.40.md).
- `pnpm lint`, `pnpm typecheck` and `pnpm build` passed with Node 24.18.0
  and an 8 GiB V8 heap limit. ERP catalog, AP08 v2.0 package, framework,
  formatting and diff checks passed.
- Native OpenAPI generation verified both assignment operations. The checked-in
  generated client matches the updated OpenAPI source. The access fixture
  change contains the two Representative route entries.
