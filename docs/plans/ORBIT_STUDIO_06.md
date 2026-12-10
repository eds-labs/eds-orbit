# Orbit Studio 06 · Layout profiles

## Repository audit

The local AP06 branch starts from the complete AP05 commit `96e2f44c`. The current `origin/main` is AP04 at `53432b5f`. AP05's reviewed code is a local dependency of AP06.

The current Studio platform stores one layout series per workspace, project and registered view key. `StudioLayoutRevision` keeps drafts separate from project publications and retains published history. Forms and tables use the same validated lifecycle. The active routes authorize their business module before finding a compatible project publication or the delivered standard. A designer entitlement controls editing independently of the runtime read.

Orbit supplies organization ownership through `WorkspaceMember`, project membership through `ProjectMember`, and optional overrides through `ProjectMemberModuleRole`. The role can therefore differ by module and must be evaluated using the existing server scope. Licensing is checked in the owning route. AP04 stores revisioned personal tables in `ProjectListPreference` under the signed-in user and table ID. AP05 stores pane dimensions, collapse and tab position as device preferences scoped to the signed-in user, organization, project and view. Draft article records stay in the module's in-memory store.

## Architecture and safety plan

Risk is high in a local environment. AP06 adds profile and profile-history persistence alongside the existing layout records. References to historical layouts identify a published revision in the same project and view, including revisions later archived by the original publisher. Profile activation still relies on the module route and its current member and entitlement checks. Default-off introduces no new layout resolution for existing projects.

1. Add bounded profile documents, project-scoped optimistic publication and deterministic per-view resolution. Validate sources against the existing Field, Component, Table and Filter registries. Under conflict, choose the next valid level and expose a diagnostic.
2. Add administration and personal editor flows using Studio's current surfaces. Authorization remains server-owned. Compose restrictive policies across level and view, with protected controls retained.
3. Exercise Inventory and CRM references through the existing routes, using synthetic data, real-role isolation, dual user preference checks, compatibility/rollback and a full regression.

For cross-project use, organizations provide controlled templates. Only compatible presentation may be copied. Copying produces an independent project snapshot. User and role assignments are scoped to the receiving project, and project-bound values must be rejected or removed by a defined rule. The app database role retains enforced workspace and project predicates.

The main risks are cross-scope references, current membership drift, unsafe personal changes after a new publication, and shared-cache leaks. The write path checks role/entitlement, within-project references and optimistic revisions. Runtime rechecks current module access, applies bounded and validated personal variants to a known basis, and falls back when a reference becomes unusable. Runtime data is private. Existing AP04 preference records stay in their namespace. Disabling the AP06 flag restores the previous resolver while retaining additive profile data. The local migration is additive and deployable ahead of code. Rollback uses the flag or prior app images and retains the database records.

## Effective layout hierarchy

| Order | Source |
| --- | --- |
| 1 | A valid private form variant or a permitted table preference on the resolved basis |
| 2 | Explicit user assignment for the current project |
| 3 | Explicitly offered selection still allowed for the current member |
| 4 | Existing project or module role profile |
| 5 | Explicit project-default profile, then the original project publication |
| 6 | Organization template explicitly applied and published in this project |
| 7 | Delivered Orbit standard |

Role candidates are ordered by explicit priority. Publication rejects obvious same-priority overlaps for a view. Current role changes can create overlaps after publication. A tied tier then falls back and emits a conflict diagnostic. Missing entries fall through while inherited policy follows the active context. Project and organization restrictions are intersected, and locked IDs are combined. User profile selection does not change module entitlements or member roles.

The API reads only active profile publications and projects the requested view out of the stored document. Profile selection and preferences are scoped by the signed-in user and project. The server resolver re-evaluates those inputs on each request. Responses carrying active personal state are private and non-cacheable. The browser invalidates its active layout paths after profile selection and after local publication, restoration or archiving. AP05 keeps the existing pane preferences and business draft store. The existing transition guard handles a profile change with an open draft.

## Publication and migration

The additive migration `202612100001_orbit_studio_profiles` adds project profile heads, immutable revisions, exact layout pins and workspace-scoped organization templates. Composite keys constrain reference scope. Database grants allow only the head's authorized lifecycle updates and inserts to immutable revision tables. The API checks exact previously published revisions and registered view compatibility under current tenant authority.

The organization owner exports a published profile to a separate template. The export strips local authored labels, help and descriptions and rejects project-bound table filter defaults and governed form rules or properties. Applying a template creates an independent destination draft and validates it against the destination project. Editing or exporting again cannot change the prior destination copy. Existing personal preferences remain scoped through `ProjectListPreference`. AP05 device preferences retain their original scope.

With the designer entitlement removed, viewing an existing publication still follows the business route. New profile administration and personal layout authoring are gated by that entitlement. The independent module license continues to govern business views. With the new flag off the old resolver and AP04 preference paths remain in effect. Rollback uses `ORBIT_STUDIO_PROFILES=false` or the previously deployed app and retains the new tables for a later reactivation.

## Reference profiles

| Profile | Article list | Quick workspace | Full detail | CRM |
| --- | --- | --- | --- | --- |
| Sales | Identification, available stock and registered sales eligibility | Master data | Commercial information within master data | Authorized partner names, CRM labels and types |
| Purchasing | Manufacturer, brand, manufacturer part number and existing purchasing eligibility | Commercial data | Authorized supplier and purchasing section | Inherited |
| Warehouse | SKU, GTIN, on-hand, reserved and available quantities | Stock | Stock positions | Inherited |

These are code-owned synthetic templates. They add no automatic user or role assignments. The purchasing reference uses existing authorized supplier data without adding protected cost or margin columns to the article list. Native transaction boundaries remain in charge of stock and other business actions.

## Manual acceptance

1. Prepare an isolated repository database using `node --env-file="$ORBIT_CONFIG_FILE" --import tsx scripts/test-db-for-worktree.ts`. Build the web app and run `E2E_STUDIO=profiles E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar` with that local configuration.
2. In System → Orbit Studio → Layout profiles, pick your synthetic project. Create a draft, add a registered view, use the existing form or table editor, set policy and publish. Restore a previous revision.
3. As the workspace owner, export the published presentation to a template and apply it to a permitted project. Inspect its new draft and verify the source publication still exists.
4. In Inventory, choose each offered profile. Check the article list, selected record, lower pane and full detail. Try changing profiles with an open draft. In CRM, select the Sales reference and check the directory source label.
5. On a permitted form, open the personal designer, save an allowed change and reset it. Verify the shared profile revision. Return to the original table context and check its saved AP04 view.
6. Restart against `ORBIT_STUDIO_PROFILES=false` and check the AP01–AP05 layout and preference paths. No synthetic data needs to be moved out of the isolated environment.

## Implementation files

| Area | Sources |
| --- | --- |
| Profile contracts and precedence | [Profile schema](../../packages/studio/src/profile.ts), [active resolution](../../apps/api/src/platform/studio/profile-runtime.ts), [profile catalog](../../apps/api/src/platform/studio/profile-catalog.ts) |
| Project and organization persistence | [Migration](../../packages/db/prisma/migrations/202612100001_orbit_studio_profiles/migration.sql), [profile store](../../apps/api/src/platform/studio/profile-store.ts), [administration routes](../../apps/api/src/platform/studio/profile-admin-routes.ts), [platform table ownership](../../apps/api/src/platform/modules/platform-declaration.ts) |
| Editor and preferences | [Profile administration](../../apps/web/src/platform/studio/profile-admin.tsx), [personal forms](../../apps/api/src/platform/studio/profile-personal.ts), [table preferences](../../apps/api/src/platform/studio/table-preferences.ts), [programmatic form policy](../../packages/studio/src/profile-personal.ts) |
| ERP references and acceptance | [Templates](../../packages/studio/src/profile-references.ts), [browser scenarios](../../apps/web/tests/orbit-studio-profiles.spec.ts), [migration rehearsal](../../scripts/test-studio-profile-migration.ts), [API integration](../../apps/api/tests/orbit-studio-profiles.integration.test.ts) |

The migration rehearsal started on the AP05 schema and preserved four layout series, nine published, archived or draft AP01–AP05 revisions, and one named AP04 table preference with its default selection. The new tables were empty after migration. The rehearsal checked the application database role and revision grants. The active runtime continues to read the existing project tables and the existing user preference service. Package manifests and the lockfile are unchanged.

## Performance evidence

The checked-in Chromium scenario rotated three profiles, three articles and two tabs for 36 cycles on the local production build. It performed 72 profile API calls, 357 layout and preference reads, 36 selected article reads and zero ERP writes. The median from opening the profile chooser to seeing the updated table was 610 ms. The median through opening the article and reaching the stock tab was 1,977 ms. These timings include browser automation and the existing API read pacing.

Chromium DevTools measurements after forced garbage collection went from 12.74 MB heap and 5,393 DOM nodes before use to 15.78 MB and 7,751 nodes after six cycles. At cycle 36 the heap was 16.47 MB and 7,731 nodes, with three documents throughout. The DOM stabilized after warm-up. The measured heap grew by about 0.68 MB between cycles six and 36. This short synthetic run does not establish a long-session heap ceiling.

Eight batches fetched four registered views in each of two synthetic projects. Three competing role assignments per project exercised stable precedence. The median eight-response batch took 154 ms, and the median individual response was 120 ms. The server reads one projected published-profile query and one current selection per resolved view when candidates exist. It adds a role-module availability lookup when a module role is referenced and follows with only the needed layout or preference reads. Runtime does not persist personalized layouts in a shared cache. The browser request counts include separate active and preference endpoints and repeated stock-table mounting. Request coalescing for related views remains a performance opportunity.

The extra Chromium pass checked the published Sales and Warehouse full detail layouts and the 320, 390, 800 and 2,560 px viewports. The local Purchasing module gate suppressed the supplier area in that fixture. The Purchasing profile remained selected, and the full detail rendered its authorized Overview fallback. The table and quick references were both verified in that profile.

Screenshots, changed files and machine-readable performance evidence are in `.runtime/studio06-evidence/` in this worktree.

## Final verification

- The final Vitest sweep collected 831 files and 9,124 tests. It passed 9,115 tests with zero failures and nine default skips. The eight shards ran in distinct PostgreSQL and Redis databases. Matomo, MCP proposals and the agent runner ran separately in the same sweep. Each of the 11 runs exited successfully. Both opt-in Inventory benchmarks among the default skips passed in a separate run with 13 passing cases across their suites. The remaining seven cases require the optional n8n setup. The fresh database template verified 139 migration checksums.
- The first full sweep detected that the four new tables had yet to be declared in the platform ownership catalog. The catalog was corrected and the complete suite rerun against `1509fa1d8b01031b0de425106c1d86ae9b36d2d4`. The final AP06.3 commit adds this report. Application and test inputs are identical between those commits.
- Eight local Chromium profiles passed 29 applicable Studio cases, covering AP01–AP05 and AP06 with the profile flag on and off. The cross-project and viewport supplemental check passed. The separate navigation and settings suite passed 17 cases. The new profile API, personal form tests, access matrix and RLS matrix passed in the full sweep. A separate lifecycle check toggled the feature while a profile was published and confirmed recovery on reactivation.
- Lint, root and web TypeScript checks, the production build and the final web rebuild, Framework Check, 26 Python tests, VM102 and canonical Compose checks, and the ERP catalog with all 598 entries passed. Prisma generation ran before dependent test processes. The additive migration rehearsal and authorization tests used only isolated local data.
- The Fastify serializer emits strict-type diagnostics for generic profile JSON property names in some integration logs. The corresponding serialization and API cases pass. The local purchase view fallback, repeated layout reads and the limited duration of the heap observation are documented above.

## AP07 follow-up

Prioritize role-to-profile previews with explicit synthetic contexts, version-aware multi-project template propagation and longer performance workloads. Keep the approved permissions model and same-project publication checks as the boundary for any expanded administrative tools.
