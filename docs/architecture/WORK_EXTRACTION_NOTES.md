# Work extraction implementation notes

Status: local implementation and scoped domain/browser acceptance passed. Repository-wide
acceptance is recorded separately. No deployment or production migration. This note
complements the V2 plan and validation record.

## Ownership and compatibility

HR, Assets, Quality and Collaboration now own their service implementations, manifests,
permissions, canonical routes and web views. Existing Work tables keep their names and
IDs. Old HTTP paths register under the new owner contributions, so an old bookmark or
API path cannot bypass the target module gate. Seven export-only legacy TypeScript
entrypoints retain existing test/import compatibility; they contain no domain logic.

Equipment uses `/api/projects/:projectId/assets/equipment`, including its members and
object routes. The historical Marketing `/assets` collection and detail paths retain
their meaning. Its web module still starts at `/p/:projectId/assets`. Access-matrix
review identified and removed the initial API namespace collision before acceptance.

Work keeps initiatives, tasks (including the existing private capture/handoff), milestones,
project time, project reports, AI PM and its task API. `/work/integrations` contains the
existing project report and Webmail-to-Work intake. Chat/meetings/calendar moved to
Collaboration. Notifications preserve their stable kinds and move registration ownership;
old user preferences continue to apply. Reminders use the common scheduler and existing
`Project.workDueAt` wake-up marker; the historical column name conveys no Work license
requirement.

`platform/tenancy/module-members.ts` is the shared membership implementation, parameterized
by module. Work delegates to it too. HR, Assets and Collaboration no longer obtain their
members from Work settings/roles. Web membership and effective module access likewise use
canonical module IDs. Existing shared form controls moved into platform UI.

## HR and time

HR preserves `WorkHrGrant`, transaction-local `hr.user`/`hr.admin`, restrictive RLS and
all correction/absence approval checks. Organization ownership only allows explicitly
naming or revoking a custodian; it does not confer personnel read access. Canonical and
legacy personnel responses retain no-store. There is no migration granting HR custody.

Attendance is the personnel ledger; project time is task allocation. A registered HR
`timeAvailability` contribution offers a self-only interval projection after fresh
membership, HR module availability, permission and row policy checks. It discloses only
available minutes, clips attendance/breaks to the interval and never writes records.
Work's `/time/reconciliation` reports allocated minutes, optional available minutes,
overlapping allocations and over-allocation. Missing HR returns explicit unavailable
status. It does not duplicate attendance, change historical entries, infer consent,
auto-approve a correction or sum both ledgers as independent work hours. Time allocation
reads retain task audience filtering.

## Optional task integration

`work/contract.ts` rehydrates the caller's current project membership and Work role,
checks Work availability and permissions, applies task audience RLS, and provides task
creation and completion/history evidence. Quality and Collaboration import this public
entrypoint, not Work services or tables. The source object is serialized by the existing
scoped transaction and records the returned task ID atomically, retaining retry safety.

Collaboration continues meeting/chat activity without Work. Explicit task conversion is
unavailable when Work is inaccessible, and the UI hides that conversion control. Chat
thread creation and meeting decisions remain usable.

Quality owns corrective measures independently. The additive migration
`202612010003_modular_work` makes taskId nullable and adds title, assignee and due date.
Existing task-linked measures still require their Work task to be completed; new measures
without available Work can be completed by their assignee or a Quality owner. Independent
effectiveness review remains mandatory. Export includes task history only when the caller
can access it. Released document references use the registered CRM reference contract.

## Validation and release limitations

New tests: `modular-work.integration.test.ts` exercises HR without Work, explicit HR
custody, independent Assets, canonical and legacy deactivation, data-preserving
reactivation, Collaboration without Work, inaccessible task conversion, Quality local
measures and time allocation reconciliation without duplicate attendance.
`hr-time-allocation.test.ts` covers clipped shifts/breaks. A cross-module privilege
regression gives a project viewer Collaboration and Quality editor overrides and verifies
that message conversion cannot acquire Work write access and Quality keeps a local
measure without creating a Work task. Both reload current project membership in the
public Work contract.

The initial integration run encountered an unmigrated dedicated test database. After
all three additive V2 migrations and Prisma regeneration, 49 tests passed across the new
Work/HR suites and existing Work module, routes, services, integrations and MCP suites.
The Work web component suite then passed its eight tests after a detected global route-key
collision was fixed (`assets.home` preserves Marketing's older `assets` view key).
Total: 57 distinct passing tests in eight files. Subsequent targeted rerun of the new
integration suite and Work web suite passed 13/13. The final extraction suite passed 7/7 after adding both source-role escalation cases
and changing the equipment API prefix. Full access/RLS/worker matrices remain consolidated
gates, not implied by these passes.

`apps/web/tests/modular-work.spec.ts` prepares enabled HR/Assets/Quality/Collaboration
with Work disabled, checks old links and canonical routes with query/hash preservation,
and checks populated views at 320, 390, 759, 761, 1280 and 2560 px. All 24 route/viewport
combinations passed in the isolated local browser stack, including preserved query/hash
and no document overflow. A second case covers organization activation and the license
mode at four widths. The suite requires the synthetic browser seed and
`E2E_MODULAR_WORK=1`; the consolidated validation records final execution status.

Existing Collaboration browser tests now follow the canonical SSE route and navigate to
Work integrations for project search. Meeting-to-task conversion, two-tab timer
idempotency, approval/CSV export, bounded SSE replay and immediate room access loss all
passed. The initial local run exposed missing Assistant/administration test flags and
stale route/selectors; these are recorded as fixture updates, not bypassed checks.

Rollback preserves additive columns and rows. An old application cannot represent a
new Quality measure without a Work task; before an old-image rollback, quiesce Quality
writes and explicitly assess such records. Never delete those records or force-link them
to invented tasks to make rollback appear compatible.

Personal task storage remains Work-owned to preserve the EOP34 privacy/handoff model;
no second personal task service or Collaboration task table has been introduced. This is
the documented bounded deviation in the V2 plan.

## Final browser acceptance (local, 2026-12-01)

Eight distinct affected browser tests passed: new independent-module navigation and
organization module management (2), existing Work (3), existing Collaboration (2), and
the complete Sales/operations flow (1). The latter includes delivered-quantity invoicing,
idempotent Finance handoff/PDF, HR correction approval, equipment assignment/return,
Quality task creation and 30 populated viewport checks. The final new-module/Sales run
passed 3/3 in 1.9 minutes after the API namespace correction. Screenshots are in ignored
`.runtime/playwright-modular-final/`; final log `/tmp/orbit-modular-browser-final.log`;
prior Work/Collaboration evidence `/tmp/orbit-modular-browser-tests-v2.log`. Organization
module administration at 320 px and populated Assets at 320 px were visually reviewed.

The local test API and Next dev server (4381/4380) were stopped after acceptance, with no
listeners remaining, before the coordinated production build. Synthetic records live only
in the dedicated test database; no global data was truncated, no external writes enabled,
and no deployment or production migration performed. Failed intermediate runs retain
explicit causes: missing local feature flags, stale search/SSE selectors, an unscoped asset
selector, and one responsive run spanning the equipment route change before API restart.

The broader regression is reconciled in
[`MODULAR_ARCHITECTURE_V2_BROWSER.md`](../evidence/MODULAR_ARCHITECTURE_V2_BROWSER.md):
93 distinct browser tests passed, 48 explicit configuration skips, no unresolved failures
or prerequisite-related unexecuted tests. This includes independent Contracts at 320 px
and the dedicated Customer Portal/Logistics fixture. All temporary servers/workers were
stopped before the final build.
