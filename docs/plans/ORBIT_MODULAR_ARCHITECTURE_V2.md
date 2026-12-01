# Orbit Modular Architecture V2

Status: phases 0–6 completed locally with the explicit test exclusions and release boundaries
recorded in the validation report. Local branch
`codex/orbit-modular-architecture-v2`, baseline `235331057ad44df3eb8e0b188752bcd14feda061`
(fetched origin/main, 2026-12-01). No push, deployment or production migration authorized.

## Authority and approach

Mario's 2026-12-01 commission extends ADR 0009 and EOP #34–37. Keep the modular
monolith, existing Next.js/Fastify/BullMQ/Prisma/PostgreSQL stack and static registration.
Risk: **high** for local permission, entitlement and migration work; production effects
are **critical** and separately gated. Primary profile: fullstack-saas; supplementary
backend-api, web-frontend, ai-agent-app and data-pipeline. Preset remains
web-next-custom-postgres. Workflows: refactor, feature and additive migration.
Alternative rejected: separate services/identity stores/second billing service would
split tenant transactions and duplicate existing infrastructure.

## Baseline state and target

The server currently registers eleven modules: knowledge, marketing, support, finance,
work, issues, social, webmail, ads, cms and seo. Preserve **Issues and SEO** in addition
to the requested existing modules; they contain working functionality. Some AGENTS
and historical plans describe only three modules; current executable registries and
later accepted feature decisions take precedence for the inventory.

Finance currently owns forty tables, including CRM, sales, stock, commercial contracts,
shipping and customer access. Work also owns employee/attendance records, equipment,
quality, meetings and chat. See MODULE_CATALOG for exact ownership and source mapping.

Platform already centralizes auth, organizations (Workspace), project containers,
membership, module roles, audit, files, jobs, notifications, integrations, AI provider
management, API, MCP and agents. Project containers remain platform-owned; project
execution (initiatives/tasks/milestones/time) belongs to Work. Knowledge retrieval is a
platform service; Knowledge remains its management module. Marketing brand assets are
not operating equipment and retain their existing owner.

ServerModule currently declares identity, dependencies, tables, entity kinds and
permissions. Runtime contributions are separately registered in the same composition
root; web metadata duplicates identity/navigation. Extend the existing contracts and
registration validation rather than inventing a second plugin framework.

The existing entitlement port in platform/entitlements/entitlements.ts currently returns
an unrestricted default. It mainly guards agent configuration; ordinary API module
gates are not commercial enforcement. ORBIT_MODULES=false also short-circuits the API
route gate. These are explicit gaps, not evidence that licensing is already safe.

## Critical couplings and decisions

- CRM owns the existing FinanceCounterparty identity and CrmCompany/CrmContact records;
  customer and supplier are roles of that identity. Keep IDs and physical names.
- Sales currently requires stock item and finance category on every line, and an issued
  invoice requires an immediate Finance invoice FK. Directory moves alone cannot make
  service sales independent. Add nullable references deliberately and preserve the
  existing goods path; handoff is an idempotent public contract using immutable issued
  document identity, source hash, organization and project scope.
- Inventory owns stock/reservations/movements; no commerce connector or EOP #40–46
  implementation is included. Logistics owns shipping/tracking/physical returns. Sales owns FinanceDelivery fulfilment snapshots.
- Contracts' managed customer/supplier license seats are business records, never Orbit
  product entitlements. Avoid confusing both types in API and UI labels.
- Customer Portal retains invitation/session/object grants and rechecks source release
  at each read/download. It uses registered owner contracts rather than foreign tables.
- HR's explicit WorkHrGrant and hr.user/hr.admin RLS remain mandatory. Project owners
  do not implicitly gain personnel access. Project time is allocation, attendance is
  authoritative personnel time; do not generate duplicate attendance from task timers.
- Quality's current direct WorkTask creation becomes an optional registered Work contract.
  Quality records retain their own lifecycle even without Work.
- Meetings/chat move to Collaboration. Existing private Work tasks remain in Work until
  a unified task contract can preserve privacy/handoffs; this is a bounded deviation,
  not a second personal task implementation. Calendar aggregation stays shared.
- Service, Representatives and Commerce have catalog definitions only until usable
  functionality exists. No empty modules or placeholder navigation are registered.
- Use the exact stable `customer-portal` key; extend identifier validation consistently.

## Phases and ownership

| Phase | Deliverable | Acceptance gate | Status |
| --- | --- | --- | --- |
| 0 | Source inventory, target graph/ownership, license model, threat model, migration/rollback | Cross-check three specialist source audits and define baseline tests | complete |
| 1 | Shared authoritative definitions; existing entitlement port extended; independent org/project/permission gates; compatibility migration | Catalog/dependency/license/role negative tests | implemented and locally validated |
| 2 | CRM, Sales, Inventory, Logistics, Contracts, Customer Portal extraction and contracts | Existing EOP business flows plus independent activation | implemented and locally validated |
| 3 | HR, Assets, Quality, Collaboration extraction; Work boundary | Restrictive HR tests, time semantics, optional Quality handoff | implemented and locally validated |
| 4 | Grouped navigation, canonical module routes/legacy aliases, module/license management | Permission-aware routes, settings and responsive browser tests | implemented and locally validated |
| 5 | API/MCP/agent/worker contribution ownership; recovery/reconciliation lifecycle | Denied direct access and queued-job revocation matrix | implemented and locally validated |
| 6 | Full regression/security/migration/rollback evidence; docs and traceability | All mandatory checks pass or explicit unresolved gates | locally validated; release gates remain |

Central coordinator owns shared catalog/schema, central registration, shell routing,
compatibility integration and consolidated documentation. Separate implementers own
Finance extraction, Work extraction and entitlement/runtime enforcement. No concurrent
edits to shared files without an explicit handoff. Each phase records actual results in
[validation](../evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md).

## Test strategy and threat model

An authenticated user can directly call legacy endpoints, MCP tools, agent actions,
exports, callbacks and jobs with missing or revoked module rights. Neither UI hiding,
project role, client-supplied module names nor stale queue payloads may grant entitlement.
Recheck organization, project, effective module role and object rights at the executing
service. RLS and composite foreign keys remain the last tenant boundary. Recovery is an
explicit read/export or reconcile-existing operation, never permission to start new
external work. Revocation overrides grace. Offline evidence is bounded and verified.

Tests: existing access-matrix, RLS-matrix and queue-dispatch; domain EOP34–37 regression;
module dependency cycles and missing optional integration; every independently usable
module; entitlement absent/expired/revoked/trial/perpetual/limits/grace; disabled flag
bypass; tenant mismatch; migration with explicit `none` roles; deactivate/re-enable
without deleting data; stale worker jobs; old/new routes; 320/390/760/2560px navigation.
Run pnpm lint, typecheck, test, build, framework:check, secrets:check, audit and relevant
Playwright suites in an isolated worktree database. No real providers or paid calls.

## Migration and rollback

Prefer logical ownership changes and additive nullable columns. Never rename/drop
existing business tables, rewrite issued invoices, replace identity IDs or erase audit.
Snapshot legacy Finance/Work activation and explicit roles for split modules, preserving
explicit target choices and `none`; do not automatically buy or enable dependencies.
Existing installs use an explicitly defined internal compatibility mode with a bounded
known-module grant. Commercial enforcement must fail closed without verified evidence.
See MODULE_MIGRATION and LICENSING_AND_ENTITLEMENTS for implementation details.

Rollback: preserve additive schema and legacy rows, return to the previous image; never
run destructive down migrations. New independent service-sale records may not be readable
by the old image, so rollback needs an explicit compatibility check/quiescence before
accepting those records. Production requires backup/restore proof, approved schema hash,
release review and Mario's separate approval. Push to main auto-deploys and is excluded.

## Progress log

- 2026-12-01: isolated current-main worktree created; framework and architecture reviewed;
  three parallel read-only audits cover Finance/data, Work/UI and entitlements/runtime.
- Found sales stock/account FK coupling, direct foreign-table portal reads, HR membership
  coupling, optional-quality task coupling and unconditional entitlement defaults.

## Phase implementation ledger

### Phase 1 — shared registry and licensing

Implemented 24 product definitions (21 runtime, 3 future), standardized server/web manifest
projections, independent org/project gates and explicit internal/licensed modes. Five
additive migrations preserve existing ownership IDs and role/activation choices. Signed
proof management is organization-owner-only with monotonic revisions and audit. Member
and agent quotas serialize admission. Tests cover cryptographic invalidity/replay,
activation, roles, direct transports and concurrent limits. Production enforcement remains
unapproved; no billing provider, issuer service or commercial prices were added.

### Phase 2 — Finance extraction

Moved CRM/Sales/Inventory/Logistics/Contracts/Customer Portal into independent implementations
and runtime owners. Contracts and public ports replace foreign implementation/table access.
Sales supports service lines, deferred immutable accounting handoff and credit idempotency.
Shared partner references remain one canonical CRM identity; Finance may use the bounded
reference capability without buying full CRM management. Contracts terms can be approved
without a CRM attachment; supplied attachments still require a released authorized version.
Logistics retains Sales-linked input as a documented pilot limit. Recovery is lookup-only
for already transmitted carrier intent. Domain and API regressions plus Sales browser flow
are tracked in the evidence report. Real carriers and future warehouse scope remain excluded.

### Phase 3 — Work extraction

Moved HR/Assets/Quality/Collaboration; Work retains project execution and shared private
tasks. Restrictive HR grants and RLS remain mandatory. Quality has local measures without
Work, and optional task creation rehydrates target rights. Attendance reconciliation reads
HR totals without writing attendance. Migration003 only adds/relaxes local Quality fields.
Standalone and cross-role tests pass; browser coverage includes six widths and old aliases.

### Phase 4 — navigation and administration

Catalog groups order navigation; canonical module roots redirect legacy bookmarks with
query/hash intact. Existing components/forms are reused. Requested activation and effective
availability are distinct, with license/dependency reasons. Owner organization settings
manage modules and verified evidence. Marketing media and business equipment retain distinct
API paths. Responsive browser fixtures cover 320, 390, 759, 761, 1280 and 2560px.

### Phase 5 — runtime and contracts

API contribution ownership, workers, scheduler, tools and MCP consume registered modules
and live entitlement decisions. Recovery intents are explicit registry data. Capability
metadata is derived without inventing future tools. Cross-module scopes preserve the original
project role. Source document providers check their owner's activation and object release.
Retained legacy API paths have new owner enforcement; no path was removed in API regeneration.

### Phase 6 — acceptance and remaining release boundary

Completed full integration/unit regression, access/RLS/worker matrices, migration replay/CP07,
framework/lint/typecheck/build, dependency/security checks and browser regression. The full
run plus consolidated correction and post-review runs validates 8,555 tests, with 7 optional
n8n tests skipped; all nine initially failing files pass their 49-test rerun. Final independent
security review adds 11 regression cases; affected domain and Knowledge runs pass 389/389
and 115/115 respectively. The final production
build, lint/typecheck and 93 distinct browser cases passed; 48 browser fixture skips are
explicitly documented. A pre-existing critical transitive cross-spawn advisory was fixed through the
existing override mechanism; final audit has no high/critical findings. Final aggregate
results are maintained in the validation report. No production migration, push or license
mode switch is part of this phase.
