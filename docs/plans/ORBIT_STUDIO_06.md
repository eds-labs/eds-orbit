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
