# Orbit project guidance

Consult the relevant section for the current task. The [root instructions](../AGENTS.md) define the default workflow.

- Orbit is a modular enterprise platform for SaaS and self-hosted installations. The authoritative implemented/planned module definitions are in `packages/module-contracts/src/catalog.ts`; consult `docs/architecture/MODULE_CATALOG.md` and the current implementation status instead of historical module lists. Platform owns project containers, Work owns project execution, and Collaboration owns meetings/chat. The shared **Orbit Assistant** coordinates module-contributed capabilities. "Orbit Core" retains its historical meaning and is not a synonym for the platform kernel.

## Sources of truth and working state

- For tasks affecting tracked scope or acceptance, read the relevant sections of `docs/IMPLEMENTATION_STATUS.md` and `docs/REQUIREMENTS_TRACEABILITY.md`. Entries can describe historical local checkpoints: reconcile them with current code, Git/PR state and, when needed, independently verified runtime state.
- `docs/EDS_ORBIT_UNIFIED_CODEX_MASTER_v3.md` is the original product baseline and supersedes earlier master tasks. For the platform expansion, also read `docs/adr/0009-modular-platform.md` and the task-relevant documents in `plans/orbit-modularization/`, particularly `03-module-contracts.md`, `07-roadmap.md` and `08-risks-and-decisions.md`. Consult later accepted ADRs and feature plans for changes to that baseline.
- For Orbit web UI implementation and review, use [`orbit-ui-ux`](../.agents/skills/orbit-ui-ux/SKILL.md) for the design system, navigation, shared components, personal table views, record editing and responsive verification. Preserve existing deep links.
- For Inventory article, category and stock workspaces, and for adapting the ERP record pattern to CRM, Sales or Logistics, also use [`orbit-erp-ui`](../.agents/skills/orbit-erp-ui/SKILL.md). Check its source map against current code before offering a workflow or changing a contract.
- Studio-enabled ERP views use stable field and component IDs, versioned standard layouts and the existing domain form for data, permissions and validation. Preserve published revisions and a functional standard fallback. See [Orbit Studio](../docs/ORBIT_STUDIO.md) for registry, migration and integration rules.
- Inspect the checkout path, branch, worktrees, uncommitted changes and current upstream before editing. The primary checkout may lag behind active Claude worktrees. Do not reset, switch or overwrite another task's worktree; use an appropriate isolated worktree when needed.
- Open PRs are not merged capabilities. Verify the selected base before relying on new provider adapters or other in-flight features. Keep implemented, tested, merged, deployed, enabled and live-accepted states distinct.

## Architecture and ownership

- Stack: TypeScript/pnpm monorepo, Next.js web, Fastify API, BullMQ worker, PostgreSQL/pgvector with Prisma, Redis and Better Auth. Read actual versions and commands from `package.json`, `apps/web/package.json`, `.nvmrc` and the lockfile; do not assume older profile version strings remain current.
- `apps/api/src/platform/` owns shared tenancy, governance, assistant, AI budgets, knowledge services, connections, files, email, notifications, realtime and MCP/auth infrastructure.
- `apps/api/src/modules/` contains domain-owned product functionality. `apps/api/src/modules/registry.ts` binds implementations to the shared catalog and registers manifests/contributions; `packages/module-contracts/` defines shared contracts. Older Finance/Work and top-level module paths can be compatibility entrypoints: inspect actual ownership before adding logic there.
- `apps/web/src/platform/` owns the shell; `apps/web/src/modules/` owns module UI contributions. The web app must not access the database or import server code.
- Respect the import rules in `scripts/boundaries.json` and `scripts/boundaries.mjs`: no platform-to-module, worker-to-module, shell-to-web-module, package-to-app or undeclared cross-module imports. Use registries and declared contracts. Do not add baseline exceptions merely to silence a new violation.
- Knowledge services are shared platform capabilities; the Knowledge module supplies management UI/routes. Source rights and invalidation must propagate to dependent content. Generated content is not verified evidence.
- Support is Orbit's own ticket and communication system, not a Chatwoot-backed module. Read `docs/SUPPORT.md`, `docs/SUPPORT_WIDGET.md`, `docs/EMAIL_AND_NOTIFICATIONS.md` and `docs/PLATFORM_FILES.md` as applicable. Preserve project-scoped file access, composite tenant foreign keys, FORCE RLS and content-free audit records.
- MCP is a protocol/authentication adapter over shared capabilities, with a separate service entrypoint at `apps/api/src/mcp-main.ts`. Read `plans/orbit-modularization/09-mcp-gateway.md` and `docs/deployment/MCP_ROLLOUT.md`. External client confirmation is not Orbit authorization; proposals retain the server-side ActionRequest approval path. The default-off per-inbox Support rule `SupportInbox.rules.mcpOwnerRepliesWithoutApproval` (current ticket inbox only, no project fallback) permits a recorded standing owner decision only for new personal MCP customer replies; delegated agents and other operations still require individual approval (`docs/SUPPORT_MCP.md`).
- Support category/tag definitions are managed through owner-approved MCP tools in `apps/api/src/modules/support/mcp-taxonomy.ts`, sharing native settings schemas and versioned writes. Keys remain stable; deletion is blocked by ticket/inbox references. These project-wide actions never inherit the per-inbox reply exception (`docs/SUPPORT_MCP.md`).
- MCP 2.0 delegated work orders are documented in `docs/MCP_2_0.md` and `docs/plans/MCP_2_0.md`. They reuse private conversations, the native chat worker, module registries and ActionRequests; keep `ORBIT_MCP_TASKS` off unless rollout is authorized. Preserve delegation scope checks before model/tool execution and exact owner approvals for mutations.

## Activation, authority and data

- Module availability, per-project activation and member module roles are separate checks. Read `docs/MODULE_ACTIVATION.md`; do not bypass these checks when adding routes, tools, jobs, exports or navigation.
- Feature flag defaults in code do not establish production flag state. Support, MCP and other gated capabilities require their own rollout evidence; a merge or passing CI alone is not live acceptance.
- Paid AI calls retain server-side mandate, source-use rights, reservation, settlement and budget checks. Read `docs/MODEL_ROUTING.md` and actual provider routing before changing a call path. Ambiguous transmitted calls or external writes require reconciliation before retry.
- The historical 2026-09-17 authorization covered local application auth/schema/policy code, isolated migrations, test credentials and stack dependencies. It is not blanket permission for new tasks or production actions. Follow the current task's scope; never copy existing secrets or infer deployment/publishing authority from local implementation approval.

## Verification and parallel worktrees

- Use pnpm and the repository's runtime pins. For broader changes, the standard code checks are `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`; use `pnpm test:e2e` for affected browser flows. Use the scope-based verification in the root `AGENTS.md` for low-risk and documentation-only changes.
- Integration tests in a worktree use its own local test database: run `node scripts/test-db-for-worktree.ts` before the suite and after pulling migrations (README, "Parallel worktrees"). It also isolates Redis queue namespaces. Never redeploy or reset the shared `orbit_test` for another branch; follow the README for local environment loading without printing credentials.
- Preserve the safety nets: `apps/api/tests/rls-matrix.integration.test.ts`, `apps/api/tests/access-matrix.integration.test.ts` and `apps/worker/tests/queue-dispatch.integration.test.ts`. Review intended access-matrix fixture changes as security changes, not mechanical test updates.
- After API contract changes, regenerate the OpenAPI/client artifacts with `pnpm api:generate` in the configured local environment and review their diff. Run relevant module, permission, disabled-feature and cross-project negative tests.
- For Compose/MCP changes, run `pnpm test:coolify-compose` and the applicable conformance tests. Follow the rollout runbook for production checks; do not flip flags or call paid providers as an implicit smoke test.

## Main delivery workflow (Mario, 2026-10-19)

- Deliver routine authorized changes by committing and pushing directly to `main`; a pull request, merge queue, and pre-push GitHub CI success are not required.
- A push to `main` can start a production deployment. Check the [current Coolify runbook](../docs/deployment/COOLIFY.md#current-production) and obtain explicit deployment approval before triggering it. Changes to schema, SQL migrations or grant scripts need a newly approved schema hash.
- Isolated worktrees may still be used to protect concurrent work. Before delivery, integrate the current `origin/main` and push the resulting fast-forward history to `main`; never force-push or overwrite another task's changes.
- Keep the relevant local checks and report their results. GitHub Actions remains enabled as background feedback after pushes and can be run manually; its completion does not gate the push.
- This owner-approved project workflow overrides the generic protected-branch/PR and required-CI merge recommendations in `.agentic/ci/`. Production deployments, migrations and other consequential actions retain their separate explicit authorization requirements.

## ERP requirements catalog

- Consult the [ERP requirements catalog](../docs/erp/requirements/README.md) for every ERP task. Reference the existing requirement IDs in implementation notes, issues, and pull requests.
- Review existing data models, migrations, functions, and tests before changing ERP behavior. A requirement may be derived, configured, or handled in the workflow without a persisted field.
- Follow the existing module boundaries, tenant isolation, activation, and licensing rules.
- For a Studio-enabled view, register every new business field and eligible UI component as part of the owning feature. Keep stable IDs, authorize reads and writes in the owning module, and update the delivered layout when required. An optional field must not rewrite a custom publication. Record protected controls and unsupported integrations in the view's coverage matrix, with evidence, and extend its coverage and compatibility tests.
- Update the separate implementation status after completing ERP work. Mark a layer verified only with a review date and reproducible evidence for that layer.
- Keep requirement IDs stable. Requirement removal or a substantive catalog change needs documented review. Use the validated import preview and changelog for reviewed changes.
- For a Studio-enabled table, register every eligible new business column and configurable filter with stable IDs. Use the central table preference and publication contracts. Preserve owning query, row and action permissions and record coverage or exceptions with tests. See [Studio table layouts](../docs/ORBIT_STUDIO.md#studio-04-table-layouts).
- For a Studio-enabled quick edit view, declare eligible fields and components per view and mode. Reuse the owning draft and authorized APIs, keep protected actions outside the layout, and update the quick coverage matrix and compatibility tests. See [Studio quick edit workspaces](../docs/ORBIT_STUDIO.md#studio-05-quick-edit-workspaces).
- For Studio layout profiles, declare supported views and personal policy through the central resolver. Preserve stable IDs, required controls and current domain permissions. Give new profile changes a validated default, tenant-isolation checks and backward-compatible preference behavior. See [Studio layout profiles](../docs/ORBIT_STUDIO.md#studio-06-layout-profiles).

## Studio-enabled ERP views

- For an ERP view explicitly designated as Studio-enabled, use the owning
  domain model, API and versioned draft. Register independent layouts,
  fields, components, tables and filters, and resolve presentation centrally
  through Orbit Studio. Reuse the master–detail workspace when suited to the
  domain.
- Keep lifecycle actions and complex editors in their owning native module.
  Designer previews use synthetic metadata. Cover activation, entitlement,
  module role, project and organization isolation, the off-flag path, and
  draft continuity in local verification.
- Follow [the ERP Studio integration standard](../docs/erp/requirements/orbit-studio-07-integration-guide.md)
  when building ERP AP08 and subsequent Studio-enabled workflows.

## Dashboard and widget contributions

Use the central Studio Dashboard and Widget Registries and the owning
module's `homeWidgets` manifest contribution. Register the source,
calculation and unit, existing permissions and licensing, supported
layouts, sizes, filters and refresh behavior. Supply a synthetic Studio
preview and exercise authorized reads, denied access, stale revisions
and feature-off rendering. Retain stable IDs and preserve explicitly
saved layouts. Regenerate the dashboard catalog with the guide in
[Orbit Studio dashboards](../docs/ORBIT_STUDIO.md#studio-09-dashboards).
