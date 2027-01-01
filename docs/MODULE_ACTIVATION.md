# Module activation and entitlement enforcement

Modular Architecture V2 extends WP2.4 / ADR0009. The current authority is the
[shared catalog](architecture/MODULE_CATALOG.md), [license policy](architecture/LICENSING_AND_ENTITLEMENTS.md)
and [ADR0030](adr/0030-modular-architecture-licensing.md).

## Independent gates

Installation availability, verified organization entitlement, organization activation,
project activation and effective user/object permission must all allow an operation.
No UI flag, project owner or module role bypasses a missing license.

`ORBIT_MODULES` controls legacy project switching. With it off, historical default-enabled
modules retain their former project-switch behavior; extracted opt-in modules still honor
explicit/inherited choices. Organization deactivation and license checks apply **regardless**
of this flag. Setting it false is not a licensing rollback or an all-modules grant.

| Entry point | Unavailable module behavior |
| --- | --- |
| Module HTTP routes, generic collections/actions and API keys | live server gate after membership; old URL uses its new owner |
| MCP discovery/call and agent capability execution | hide/deny and recheck each actual call |
| Module worker jobs, schedulers and automation | block new work with explicit reason; no automatic deletion |
| Platform queues carrying business-owned webhook/email/notification work | check the payload's registered module owner before external delivery |
| External portal | portal and source module, current release and per-object grant |
| Explicit recovery | current member/module permission and object checks; content-free audit |
| UI | effectiveEnabled/blockedReasons plus role determine navigation/settings availability |

A registry dependency never activates or licenses another module. Marketing still requires
Knowledge. Optional integrations degrade explicitly. Turning off a module deletes no data;
reactivation restores access to retained IDs and histories. Retry of blocked work is explicit.
Captured outcomes of already transmitted external effects may settle; an uncertain effect
must be reconciled under its original durable identity, never resubmitted as new business.

## Recovery and platform safety

Pause, security withdrawal and required retention remain platform safety operations.
The public project export is an explicit `project.public-export` recovery policy: it reads
only existing public projections, excludes exported:false and role-hidden kinds, rechecks
current membership and records `platform.recovery_export`. It does not expose credentials,
HR/private module tables or grant mutation. Financial exports/files and released Sales/CRM
files use separate module recovery policies. Existing platform Knowledge search remains
its documented shared capability; ingestion and module jobs still need their own gates.

## Administration and presentation

Organization owners manage modules and signed license evidence in Settings → Organization
→ Modules and licenses. Project owners manage project activation. API module state separates
requested `enabled`, `entitled`, `organizationEnabled`, `effectiveEnabled` and `blockedReasons`.
Project/module roles and sensitive HR/object grants remain independent.

Feature advertisements (including agents, knowledge workspace and home widgets) continue
to filter their existing UI contributions. Missing feature data never grants a server right.
Planned modules have no empty production views or menus.

## Validation and rollback

The access, RLS, boundary, worker-dispatch and entitlement matrices are recorded in
[validation](evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md). Tests exercise explicit denies,
flag-off license bypass attempts, module reactivation, stale jobs and role preservation.
See [migration/rollback](architecture/MODULE_MIGRATION.md): retain additive schema, inspect
new nullable-domain records before reverting an image, and never switch a commercial
installation to internal mode as an automatic error fallback. Production needs approval.

## Installation switches (ADR 0015)

`ORBIT_MARKETING=false` removes Marketing from the whole installation, as `ORBIT_SUPPORT` and `ORBIT_FINANCE` do for their modules. It applies whatever `ORBIT_MODULES` says.
- Its routes, actions and collections answer `404 MODULE_DISABLED`.
- Its tools, jobs, scheduler and navigation are gone.
- Support and Finance keep their own codes (`SUPPORT_DISABLED`, `FINANCE_DISABLED`, `unavailableCode` in their contributions).
- The platform's `knowledge_search` and the AI spending authority (Settings → AI & budget) stay.
- Without Marketing, the dashboard shows the platform's AI readiness (spending authority and text model) instead of Marketing's go-live readiness.

## AI image labelling (platform feature flag, 2026-11-13; flag on in production since 2026-11-13)

AI image labelling ([AI_IMAGE_LABELING.md](AI_IMAGE_LABELING.md), [ADR 0028](adr/0028-ai-image-labeling.md)) is a platform service used by Marketing and Social. It adds no module, manifest entry, permission or project row; the platform owns the table `ImageProvenance`.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_AI_IMAGE_LABELS=true` (default `false`). While off nothing is labelled, recorded or checked, and stored bytes are the same as before. Needs migration `202611130001_image_provenance`. |
| Project | No per-project switch: with the flag on, every project's new AI images are labelled and every project's outbound AI images are checked (a legal requirement, not a preference). |
| Member | No new role. Labelling runs inside the existing creation paths; the publish gate applies to everyone, owners included. |

## Released-post watch (platform feature flag, 2026-11-18, local; flag off)

The released-post watch is a Marketing feature plus a Knowledge warning; it adds no module, manifest entry, permission or project row ([design](superpowers/specs/2026-11-18-released-post-watch-design.md)).

| Layer | Rule |
|---|---|
| Installation | `ORBIT_RELEASED_POST_WATCH=true` (default `false`) covers the watcher and the "before" warning. While off there is no task, `GET /api/projects/:projectId/knowledge/release-impact` answers `enabled: false`, and no dialog or `releaseImpact` appears. Changing a source's audiences (`source-audiences`) never shows the dialog: audiences are not part of the index manifest. No migration, no schema hash; a restart switches it on. |
| Installation | `ORBIT_DRIVE_WATCH=true` (default `false`) enables the Drive connection watch: a token refresh per connected project at most every six hours, one owner notice per outage and recovery, and verified local copies of approved Drive-only images. While off nothing is checked or copied. No migration, no schema hash; a restart switches it on. |
| Project | Runs for projects where Marketing is active. The route's `count` is returned to every caller allowed to change the corpus (`PROJECT_WRITE`); `dependents` (titles, slots, channels) only with Marketing active in the project and the Marketing module role check passed. |
| Member | Notices go to the project's owners only (Marketing access required). Kinds `marketing_post_at_risk` and `marketing_post_at_risk_cleared` can be muted per member. |

## Creative Studio (Marketing feature flag, 2026-10-27, local; flag off)

The Creative Studio ([MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md)) is a feature of the Marketing module, not a module of its own. It adds no manifest entry and no project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_CREATIVE_STUDIO=true` (default `false`). While off, every creative route answers 404 `NOT_FOUND`; the creative tools and UI are absent; the draft and strategy prompts and schemas and the assignment and MCP configuration tool schemas are those from before the studio (pinned by `creative/flag-off.test.ts`); Instagram and Facebook stay unknown providers. The one intended change with the flag off: a partial MCP configuration change no longer carries zod defaults (a data-loss fix, see [MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md#flag-scope-and-rollback)). |
| Project | Marketing must be active for the project (`MODULE_DISABLED` otherwise, after the membership check). With the flag on, the manual studio needs the project's brand kit (an approved primary logo). Automatic creatives (copy craft, the strategy's art plan, composed package images, the assignment field `creative`) need the project's opt-in `visualIdentity.creative.enabled` (Settings → Brand, owner; else `CREATIVE_STUDIO_NOT_ENABLED_FOR_PROJECT` for an assignment), and per assignment its `creative`. |
| Member | Existing Marketing roles: any member reads; editor composes, recomposes and attaches; owner generates art, reviews and accepts findings. |

Rollback: pause the assignments with `creative` first (with the flag off their review no longer holds a creative that failed its checks), then flag off and redeploy; stored creatives are ignored. See the guide for redeploying an older image.

## Rollout

1. Merge with the flags off. No behaviour change, except the Creative Studio's one intended fix with its flag off: partial MCP configuration changes no longer carry zod defaults.
2. Turn the flag on in staging. Turn marketing off and on again on a test project, and check the acceptance list above.
3. Production: turning the flag on is a separate, approved step (`AGENTS.md`). Turning it on alone changes nothing until an owner disables a module.

## Adding a module (WP4.1)

A module plugs in through its manifest (`ServerModule`) and its contributions (`ModuleContributions`), registered in `apps/api/src/modules/registry.ts`. The test-only fixture module `apps/api/tests/fixtures/modules/tasks` shows every part:
- entity kinds (`collection: true` makes one readable through `GET /api/projects/:id/<kind>`);
- permissions with the module's prefix;
- routes (guarded by activation);
- actions with their `actionPermissions`;
- assistant tools (own namespace);
- action types and a scheduler contribution.

Writes to the generic collection route stay per-kind code; a module writes through its own actions and routes. Tests add modules with `registerTestModules()`; production never calls it.

## Commerce (AP06.02 local)

The registered Commerce foundation uses `ORBIT_COMMERCE` in the API and worker processes. Its default is `false`. A `module:commerce` entitlement, organization activation and explicit project activation are required independently. The default internal compatibility grants exclude Commerce. An operator can grant one organization a noncommercial entitlement through `ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID` in internal mode. The existing module administration handles activation. Once enabled, Commerce contributes the installation, account, channel, proposal and channel synchronization interfaces. See the [AP06.02 contract and evidence](erp/requirements/orbit-erp-ap06/AP06.02.md).

## Purchasing (AP02 local)

[ADR 0031](adr/0031-optional-purchasing.md) defines the independent Purchasing module. `ORBIT_PURCHASING` defaults to false. A commercial entitlement for `module:purchasing` plus organization and explicit project activation are required. The frozen internal compatibility grant set remains unchanged, so enabling the installation switch alone does not grant Purchasing. Local tests use explicitly signed synthetic evidence without a billing provider.

`purchasing.read` allows authorized viewers to read supplier profiles. Editors manage profiles. Group administration is owner-only. Prices require the sensitive `purchasing.prices.read` and `purchasing.prices.write` permissions. Source, price and other Inventory-backed operations independently check Inventory activation and the author's Inventory role. Turning Purchasing off retains its rows.

## Finance (opt-in, 2026-10-23, local; flag off)

Finance (`docs/FINANCE.md`) follows the Support pattern: `defaultEnabled: false`, a flag and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_FINANCE=true` (default `false`). While off, the module is unavailable: contributions do not count even with `ORBIT_MODULES` off, projects do not list it, owners cannot enable it, routes answer 404. |
| Project | An owner enables it in Settings → Modules, which writes an `enabled = true` row. While `ORBIT_MODULES` is off the platform counts every module as enabled **except** off-by-default modules, which count only with this row. |
| Member | `finance.read`, `.write`, `.export` (owner, editor) and `.settings` (owner), all sensitive; module roles may narrow them (`none` hides the module). |
| Disabled project | 404 `FINANCE_DISABLED` (or `MODULE_DISABLED` while module switching is on), after the membership check. The upload route checks membership, module, permission and content type before reading the body. |
| Jobs, tools, attention | The `finance_mail_receipt` and `finance_extract` jobs, the FX periodic task, the four assistant tools and the attention items are contributions and obey the same activation. |

Switching finance off deletes nothing. A mailbox bound to finance keeps its owner claim, so its mail waits unprocessed until the module is on again or the mailbox is unbound.

## Project management (opt-in, 2026-10-25, local; flag off)

Project management (`docs/WORK.md`, ADR 0016) follows the Finance pattern: `defaultEnabled: false`, the installation switch `ORBIT_WORK` and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_WORK=true` (default `false`). While off, the module is unavailable: routes answer 404 `WORK_DISABLED`, tools, attention, notifications and the due scan are gone. |
| Project | An owner enables it in Settings → Modules (`enabled = true` row). |
| Member | `work.read` (all roles), `work.write` (owner, editor), `work.delete` and `work.settings` (owner); module roles may narrow them (`none` hides the module). |
| Jobs, tools, attention | The `work-due-scan` periodic task, the nine tools (feature `work`) and the attention items are contributions and obey the same activation. |

Switching it off deletes nothing; links to its objects stay and show as unavailable.

**AI project manager (ADR 0017, local; flag off).** A second installation switch, `ORBIT_WORK_PM` (default `false`), works on top of `ORBIT_WORK` and the project row. While it is off, every PM route except `GET /work/pm/status` answers 404 `WORK_PM_DISABLED`. The tool feature `work_pm`, the PM jobs, the monitor subscriber, the daily scan and the coding timeouts, and the PM attention items all stay quiet. Per initiative an owner switches monitoring on (`WorkPmState`). The permissions `work.pm.use`, `work.pm.apply`, `work.pm.manage` and `work.coding.dispatch` (owner, sensitive) follow the module role like the others.

## Issue center (opt-in, 2026-10-26, local; flag off)

The issue center (`docs/ISSUES.md`, ADR 0018) follows the same pattern: `defaultEnabled: false`, the installation switch `ORBIT_ISSUES` and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_ISSUES=true` (default `false`). While off, routes answer 404 `ISSUES_DISABLED`; tools (feature `issues`), the intake and AI jobs, the sync, erasure and triage subscribers, the retention task and the attention items are inactive. Webhook sources also need `ORBIT_PUBLIC_INGRESS`. |
| Project | An owner enables it in Settings → Modules (`enabled = true` row). |
| Member | `issues.read` (all roles), `issues.report` and `issues.triage` (owner, editor), `issues.diagnostics.read` (owner, editor; sensitive), `issues.github` (owner; sensitive) and `issues.settings` (owner); module roles may narrow them. |
| Cross-module | Support's hand-in needs Issues enabled and `issues.report`; a task from an issue needs project management enabled and `work.write`. Each side checks its own module through the handoff registry. |

Switching it off deletes nothing; links to issues stay and show as unavailable, and Support's "Report as product issue" disappears.

## Social module (opt-in, 2026-11-02, branch only; flag off)

The social module (`docs/SOCIAL.md`, ADR 0020) follows the same pattern: `defaultEnabled: false`, the installation switch `ORBIT_SOCIAL` and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_SOCIAL=true` (default `false`). While off, routes answer 404 `SOCIAL_DISABLED`. S1 has no tools, jobs or attention items yet. |
| Project | An owner enables it in Settings → Modules (`enabled = true` row). |
| Member | `social.read` and `social.analytics.read` (all roles), `social.compose` and `social.publish` (owner, editor), `social.approve`, `social.settings` and `social.accounts.manage` (owner; the last sensitive); module roles may narrow them. |

Switching it off deletes nothing.

## Webmail (opt-in, 2026-11-09, branch only; flag off)

[ADR 0026](adr/0026-webmail-module.md). `ORBIT_WEBMAIL` switches it on for the installation, a project owner enables the module, and `WebmailMailboxGrant` alone decides who reaches a mailbox: no grant means no access, for owners included. `webmail.use` opens the module, `webmail.settings` (owner) opens mailboxes for it. A Finance-owned mailbox also needs `finance.settings`. Taking a message over needs the Support module and `support.tickets.import`, checked with the member's role in Support, not in Webmail. Switching webmail off deletes nothing and revokes nothing until a session's next request, which is then refused.

## Ads module (opt-in, 2026-11-08, branch only; flag off)

The ads module (`docs/ADS.md`, ADR 0025) follows the same pattern: `defaultEnabled: false`, the installation switch `ORBIT_ADS` and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_ADS=true` (default `false`). While off, routes answer 404 `ADS_DISABLED`. A1 has no tools, jobs or attention items yet. |
| Project | An owner enables it in Settings → Modules (`enabled = true` row). |
| Member | `ads.read` and `ads.analytics.read` (owner, editor; sensitive; by default viewers see nothing, an owner can grant a viewer the editor module role, which includes spend data), `ads.compose` and `ads.manage` (owner, editor), `ads.approve`, `ads.accounts.manage` and `ads.budget.manage` (owner; sensitive) and `ads.settings` (owner); module roles may narrow them. |

Switching it off deletes nothing.

## Content module (opt-in, 2026-11-16, branch only; flag off)

The content module (id `cms`, [ADR 0029](adr/0029-content-module.md), plan `docs/plans/CONTENT_HUB.md`) follows the same pattern: `defaultEnabled: false`, the installation switch `ORBIT_CMS` and an explicit project row.

| Layer | Rule |
|---|---|
| Installation | `ORBIT_CMS=true` (default `false`). While off, routes answer 404 `CMS_DISABLED`. CH1.4 has only `GET status` and `PUT settings`; no tables, tools, jobs or attention items yet. |
| Project | An owner enables it in Settings → Modules (`enabled = true` row). |
| Member | `cms.read` (every member), `cms.compose`, `cms.publish.request` and `cms.publish.decide` (owner, editor), `cms.sites.manage` (owner; sensitive) and `cms.settings` (owner); module roles may narrow them. The project setting `publishApprovers` (default `owner_or_editor`, decision E-4) narrows deciding a publication to the owner; agents, API keys and MCP clients only propose. |

Switching it off deletes nothing.

## Module roles per member (WP4.5)

With `ORBIT_MODULE_ROLES=true`, a project owner can give a non-owner member a role in a single module (also from the organization settings and the system administration, ADR 0013, and as part of an invitation):
- `editor` or `viewer` replaces the project role in that module;
- `none` hides the module for that member, like switching it off for them alone.

**Where it applies.** The places activation covers, and a few more:
- module routes, actions and collections (`MODULE_NOT_AVAILABLE` for `none`);
- assistant tools and prompt fragments;
- conversation sections;
- the shell (`GET /modules` returns `access`);
- platform files, by the file's module;
- decisions on action requests, by the action type's module;
- the export, the dashboard and the member's notification list, which leave out the module's records.

**Rules.**
- Owners always keep their role.
- The API is `GET/PUT /api/projects/:id/members/:userId/module-roles` (owners only, audited); the UI is "Module roles" in the members list.
- With the flag off, stored rows are ignored and the API answers 404.
- The flag stays off in production until the security review in `docs/SECURITY_REVIEW.md` is done.

## Configured agents (ADR 0021)

Configured agents follow the same three checks on every tool call, for their sponsor and their requester: module availability, per-project activation and the member's module role. A disabled module makes its tools refuse with `AGENT_PRINCIPAL_FORBIDDEN`, keeps its tools out of the builder catalogue (`MODULE_DISABLED`) and stops its triggerable events from starting agents. See [AGENT_PLATFORM.md](AGENT_PLATFORM.md).
