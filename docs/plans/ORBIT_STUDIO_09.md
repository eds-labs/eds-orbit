# Orbit Studio 09 · Dashboard and widget designer

GitHub's `main` and the local starting point for `codex/orbit-studio-09`
were verified at `c27003c1b872b8c360ad752d06b7b27ad1d4f78b` on
December 12, 2026. The audit below describes that revision. AP09 uses a
dedicated local worktree and synthetic fixtures.

## Repository audit

The project Home has a protected greeting, assistant draft entry, project
status strip and cross-module attention list. Each module contributes its
own attention items. The optional card grid is rendered below those
surfaces. `ORBIT_HOME_WIDGETS` selects the revisioned personal grid when
enabled and the original default cards when disabled. ERP already has a
dashboard and its own navigation tree. No central editable dashboard
registration or dashboard kind in Studio's profile schema existed at the
audited revision.

### Existing dashboards and area overviews

The route column names existing shell keys. The shell builds the
project-relative URLs from its registry.

| Surface | Route | Existing content and access |
| --- | --- | --- |
| Project Home | `home` | Project membership. Protected project context and attention plus visible Home cards. Attention and connector responses apply their own permissions. |
| ERP dashboard | `erp-dashboard` | `/erp`. Available ERP targets or retained favorites. Shared ERP favorites and Finance summary when the `invoice-payments` target is available. |
| ERP functional areas | Existing [ERP targets](../../packages/module-contracts/src/erp-navigation.ts) | Sales, Purchasing, Inventory, Shipping, Returns, Payments and Administration have registered operational targets with source permissions. E-commerce has a reserved area and no eligible target. There are no independent dashboard layouts at baseline. |
| Marketing overview | `marketing-overview` | Marketing scope. Project dashboard, missions, approvals, scheduled content and restricted AI spend. Analytics `analytics` and SEO `seo` are dedicated native views. |
| Support overview | `support` | Support ticket summary and ticket stats. `support.tickets.read` governs summary and tickets. `support.stats.read` governs stats. |
| Work overview | `work` | `work.read`. Project-scoped Work overview, with separate initiatives, milestones, task boards and personal worklists. |
| Issue center | `issues` | `issues.read`. Existing project overview, triage, issue list and release views. Diagnostics have a separate permission. |
| Finance overview | `finance` | `finance.read`, Finance enablement and existing setup. Native summary, document review, invoices, recurring entries and reports retain their own read contracts. |
| Knowledge overview | `knowledge` | Knowledge module access. Workspace or legacy overview selected by `knowledgeWorkspace`. Detailed index generation data has owner gates. |
| Communication / Webmail | `webmail` | `webmail.use` with mailbox grants. The Webmail landing is a mailbox workspace. The Home picker contributes its two existing cards. A general communications dashboard is absent. |
| Social overview | `social` | Social access. Native status, calendar, accounts and analytics. Analytics has an independent read permission. |
| Ads overview | `ads` | Sensitive `ads.read`. Native status and accounts. Campaign, unit, creative and performance navigation contains planned views. |
| CMS overview | `cms` | `cms.read`. Native status, publishing summary and content views. |
| System / project operations | `operations` | Project operational view and the separate organization management surfaces. Home's status card uses only selected project attention and connections. |
| Other business modules | Existing module manifests | CRM, Sales, Inventory, Purchasing, Logistics, Contracts, Customer Portal, HR, Assets, Quality and Collaboration keep their native workspaces. Their manifests contributed no Home widget at baseline. |

### Home widget inventory

All reads below are relative to `GET /api/projects/:projectId`. Module
activation, licensing and effective member access apply in addition to the
source gates in the table. The Home widget catalog is assembled from
`homeWidgets` on the shell [web module registry](../../apps/web/src/modules/registry.ts)
and its modules. The existing renderer remains the owner of the source's
meaning and individual navigation links.

| Stable widget ID | Baseline placement | Data and source gate | Registered target |
| --- | --- | --- | --- |
| `support.overview` | Compact, default 5 | `/support/summary` gives open, unassigned, at-risk and breached counts. `/support/tickets?openOnly=true&limit=3` supplies recent tickets. Both require `support.tickets.read`. | `support` and authorized ticket detail links |
| `work.overview` | Compact, default 8 | `/work/my`, `work.read`. Counts the current member's open, overdue and due-this-week buckets. | `work` |
| `issues.overview` | Compact, default 9 | `/issues/overview`, `issues.read`. Critical, awaiting triage and ready-to-fix work awaiting release. | `issues` |
| `marketing.overview` | Compact, default 10 | Mission collection and permission-filtered attention counts. Agent activity and assignment posts use their own gated reads. Publications are the existing fallback for upcoming posts. | `marketing-overview` |
| `knowledge.overview` | Compact, default 20 | `/knowledge-workspace` when enabled. Legacy uses `/knowledge-health`, sources, `/dashboard` verified facts and owner-only `/indexes`. | `knowledge`, plus `knowledge-import` for eligible owners |
| `finance.overview` | Compact, default 25 | `/finance/summary` for the established 12-month range. Receipt review and overdue invoice counts. Sensitive `finance.read` and effective module access of editor or owner. | `finance` |
| `platform.system-status` | Compact, default 100 | Shared project attention and connector collection. Worker alert and configured connection status. Mailbox addresses and ambiguous AI cost details are restricted. | `operations` |
| `erp.favorites` | Wide, optional | `/erp-favorites`, scoped to project and member. Each target has independent registered module permission checks. `erpFavorites` is the web availability signal. | Validated ERP targets |
| `social.upcoming` | Compact, optional | `/social/calendar` bounded to seven days and scheduled status, displaying at most three upcoming posts. `social.read`. | `social.calendar` |
| `webmail.mailboxes` | Compact, optional | `/webmail/mailboxes` returns the member's readable mailboxes. `webmail.use` and mailbox-specific grants. | `webmail` |
| `webmail.inbox` | Compact, optional | `/webmail/mailboxes`, shared `/webmail/unread` and selected mailbox `/inbox-summary`. Up to five mail envelopes. The inbox endpoint rechecks access after IMAP. Unavailable counts remain unknown. | `webmail` |
| `ads.accounts` | Compact, optional | `/ads/accounts`. Authorized connected account data. Sensitive `ads.read` and effective module access of editor or owner. | `ads.accounts` |
| `cms.publishing` | Compact, optional | `/cms/summary`, `cms.read`. Draft, waiting and scheduled publishing counts. | `cms.entries` |

The audit found 13 existing contributions, including two platform
contributions. `HomeCard`, `WidgetResource` and the shared shell attention
context provide existing presentation and resource patterns. Legacy data
loading is mixed. `WidgetResource` refetches on workspace revisions and
window focus, individual cards use `useResource` or `useCollection`,
and Webmail maintains its own visible-tab refresh. The existing Marketing
card polls while a run is active. AP09 needs to respect the source's
existing cadence and suppress hidden or unauthorized work. Existing resource
requests abort on cleanup when their path changes, and per-widget React
error boundaries already isolate render exceptions on Home.

### Personal layouts, Studio and favorites

- [Home layout API](../../apps/api/src/platform/home/routes.ts) exposes
  revisioned `GET/PUT /api/projects/:projectId/home-layout`.
  [Migration 202611230001](../../packages/db/prisma/migrations/202611230001_project_home_layout/migration.sql)
  enforces workspace, project and user via FORCE RLS. The project transaction
  lock serializes even concurrent first writes. The format is an ordered list
  with up to 100 unique widget IDs and two widths. A missing row returns
  revision 0. `null` selects the default, `[]` is an explicit empty layout,
  and syntactically valid unavailable IDs continue to round-trip.
- [ERP favorites](../../apps/api/src/platform/erp/favorites.ts) have their own
  revisioned `GET/PATCH` and reuse the per-member `ProjectListPreference`
  with list ID `erp.favorites`. The available registry targets are derived
  server-side. The ERP tree, ERP dashboard and optional Home widget already
  share the frontend provider and displayed results.
- [Studio versioning](../../apps/api/src/platform/studio/layouts.ts) already
  accepts a layout contract and owns audit metadata, validation, draft and
  publication lifecycle, revision history and restore. Existing role,
  member, selected, project and organization precedence is implemented by
  [AP06's layout resolver](../../apps/api/src/platform/studio/profile-runtime.ts).
  Existing profile version rows store JSON. At baseline the profile schema
  recognizes form and table views. Dashboard presentation can extend the
  view kind in the existing resolver.
- [Home grid](../../apps/web/src/platform/shell/home-widgets.tsx) uses
  `@dnd-kit` mouse and touch sensors, stable ordered placements, and explicit
  keyboard reorder controls. This pattern fits a sectioned flow grid, with
  instance keys replacing definition keys as sort identities. The same
  order can drive desktop, tablet and phone layouts. Grid auto-placement
  avoids overlapping cards.

## Implementation plan

1. **AP09.1** establishes the shared Dashboard Registry, manifest adapter,
   typed layout and validation, deterministic compatibility mapping and
   source contracts.
2. **AP09.2** delivers the Studio grid editor, accessible arrangement,
   sections, size presets, instance settings and synthetic preview. The
   contextual personal editor reuses the relevant controls.
3. **AP09.3** connects the Studio lifecycle, AP06 profiles and per-member
   preferences. A global copy changes only the destination personal layout.
   Legacy client writes need a defined conflict or isolated storage strategy,
   including when the designer flag is disabled.
4. **AP09.4** integrates the real reference dashboards and source-owned
   renderers. It records local browser, access matrix, compatibility and
   performance evidence plus the widget registration guide.

### Candidate data sources and dependencies

- **Marketing** can reuse the existing stored-only `/marketing/matomo-trend`
  route. Its supported periods are 7, 28, 90, 180 and 365 days. With a
  configured scheduled site and a period, the backend filters by configured
  connector, site, timezone and currency, and uses completed days in that
  site's timezone. A bounded chart can use the 7- and 28-day periods. Require
  the returned site window for single-site presentation. Represent missing
  samples as gaps and distinguish incomplete coverage from zero visits.
  Existing `/marketing/matomo-sync` reports coverage for the same stored
  metrics. Campaign, site and channel selection needs an existing scoped
  choice model and explicit source validation before these filters are exposed.
  Social already offers a calendar; Ads account status is available while
  the general performance workspace is still planned.
- **ERP Purchasing** has a suitable bounded worklist through
  `/purchasing/orders` and `purchase-orders` or `purchase-orders-open`.
  It needs `purchasing.prices.read`. The list's page length is not a
  project-wide count. Finance payments also offers a real source through
  `/finance/summary` and `finance.invoices` with `finance.read`.
- **ERP extension** can use the authorized functional targets above. Sales
  fiscal metrics, accepted inventory thresholds, promised shipment dates,
  consolidated returns statuses, payout and refund reconciliation and
  E-commerce metrics need the owning modules' explicit business definitions
  and read APIs.
- **Work and Support** have existing personal tasks and ticket/SLA summaries.
  To expose a filtered list or chart, reuse each native endpoint's date,
  owner, status and inbox validation and respect its permission gates.
- **Communication and System** can start with existing project information.
  Calendar schedules, chat unread and worker or agent operations need
  explicitly authorized project feeds before they can be added as cards.
- **Finance and Knowledge** can reuse their existing cards. Multi-project
  aggregation, a new financial definition, raw system internals or
  separately governed knowledge or mailbox data require corresponding source
  changes and permission review.

## Local risk and recovery

Risk is high because layout writes and runtime reads cross project and module
boundaries. Full-stack SaaS is the primary application profile with web
frontend, backend API and feature workflow rules. Current concerns include
loss of opaque legacy placements, stale revisions, access or license loss,
an overly broad filter, and reuse of data from a different authorization
context.

Use the authenticated workspace, project and member context at both
read and write boundaries. Validate registry IDs, config shape, known sizes,
instance uniqueness and ownership before persisting. Authorize at the
owning API for each domain read. The preview mounts only synthetic content.
Keep source records and tokens out of layout documents. Skip disallowed
widgets at runtime while retaining their stored location. Use one scope per
shared read cache and invalidate it on authorization-context changes. Do
not retain responses to denied reads.

Keep the new flag inactive by default. Switching it off must return the
legacy Home and ERP paths, including their favorites and original
revisions. Personal and shared AP09 data need to survive disable and
reenable. If a separate schema migration proves necessary, validate a
synthetic upgrade and recovery before activation and apply the existing
schema approval workflow for any future rollout.

## Verification matrix

| Gate | Expected local evidence |
| --- | --- |
| Registry and schema | Unique dashboard keys and manifest references, known dimensions, validated options, explicit repeats only, unknown stored legacy placements retained, and deterministic responsive order. |
| Designer | Keyboard, drag-and-drop, sections, widths and heights, synthetic preview without business endpoints, responsive modes, configuration changes, undo/redo and personal save/discard/reset. |
| Persistence | Publish and restore project revisions, precedence of AP06 profiles, scoped personal writes, policy enforcement, independent global copy, two-client revision conflicts and legacy `null` / `[]` / custom round-trips. |
| Permissions | Unrelated organization and project, role and license loss, financial and purchasing authority, mailbox grant denial, forbidden config and refresh options, and hidden widgets ceasing requests. |
| Runtime | Global, ERP, a real ERP subdashboard, Marketing and another area. Existing Favorites state and registered drill-down destinations. Bounds, loading, no-data, time zone and refresh behavior. |
| Performance | Compare legacy and new dashboard with 5, 10, 20 and 40 synthetic cards. Record initial content latency, request counts, provider calls, resize and filter interaction, dashboard navigation and retained memory. |
| Regression | Lint, typecheck, Framework, Compose, ERP catalog, API integration, Chromium, relevant WebKit, complete Vitest and production build. Generate Prisma before dependent tests. Run build and tests serially where they share the generated client. |

Use the pinned Node and pnpm versions. Configure a dedicated local PostgreSQL
database and Redis context with synthetic users and provider mocks. Use
`scripts/test-db-for-worktree.ts` for the database and add every new method
and endpoint to the existing access matrix. Use the existing Playwright
Home and ERP favorites scenarios for feature-off and compatibility coverage.
Capture screenshots of the active product surfaces and the synthetic Studio
preview for the final evidence.
