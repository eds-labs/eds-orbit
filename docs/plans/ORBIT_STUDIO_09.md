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

## Delivered references

| Area | Layout | Sources in the delivered standard |
| --- | --- | --- |
| Project Home | `orbit.home` | Assigned work, authorized inbox, ERP quick access and project system status when available. Greeting, assistant, status and attention stay protected. |
| ERP | `erp.overview` | Shared ERP favorites, Purchasing and authorized Finance review. |
| Purchasing | `erp.purchasing` | Five newest authorized orders of status `open`, plus the source's full total for that filter. Links to the registered open order worklist. |
| Inventory | `erp.inventory` | Registered authorized stock overview link. |
| Marketing | `marketing.overview` | Stored Matomo trend, Marketing overview, scheduled Social posts, CMS summary and Ads account status where licensed. |
| Support | `support.overview` | Existing ticket/SLA summary and recent ticket links. |
| Work | `work.overview` | Existing personal task and project issue cards. |
| Communication | `communication.overview` | Existing inbox and shared mailbox summaries subject to mailbox grants. |
| Finance | `finance.overview` | Existing receipt/overdue invoice summary. |
| Knowledge | `knowledge.overview` | Existing knowledge overview. |
| System | `system.overview` | Existing project-level system status. |

The registry has 11 dashboards and 16 widgets. It carries forward all
13 Home widget definitions and adds three renderers. The supported pilot
types are KPI, line and bar chart, list, status and navigation. Widths
are 3/4/6/8/9/12 grid units and have compact and tall variants.
Desktop positions are determined by section and placement order with
CSS grid auto-placement. Tablet and phone follow the same reading order.

The Matomo widget uses visits (`VisitsSummary.get` sessions) or page views
(`Actions.get`) per completed day in the scheduled site's timezone. The
chart shows the source date window, coverage and missing days. Collected
zeroes remain distinct. Reports without a configured bounded site window
have an unavailable state. Time presets are 7 and 28 days. The two
registered dashboard filters are period and metric. Only widgets that
support and inherit a filter respond. The browser's temporary filter
choice is local to the current view. A global copy uses the saved source
instance and saved effective filters.

The Purchasing widget reads the existing price-gated order listing,
bounded to five rows sorted by issue date descending. It stores no order
records. It renders a separate failure state, known empty result or
authorized total and list. Stock overview is a navigation contribution.
Inventory threshold, forecast, total and warning definitions remain
domain dependencies. Sales, Shipping, Returns, Payments, E-commerce
and Administration retain their existing views and targets. New
subdashboards can register when their source and permission contracts
are ready.

No additional schema migration or dependency is required. The flag is
off by default. Published and archived layouts remain in the existing
Studio tables. Personal layouts use the existing scoped preferences
under `studio.dashboard:<dashboardId>`. Legacy Home records keep their
revision and original payload. A modern save or reset protects the key
from an old-client write. During a rollback, users see the existing
Home and ERP presentation and can still use the common ERP favorites.

The Studio request queue limits concurrent `WidgetResource` reads to
four and deduplicates identical in-flight requests in the active scope.
The context keeps no shared persistent result cache. Current dashboard
metadata is rechecked on focus and every 60 seconds while visible.
Unchanged responses preserve mounted widgets. Denied data is dropped
when the API rejects a read or authorization metadata changes.
Authorized visible widgets can refresh manually or on changes. Matomo
and Purchasing can opt into a 5- or 15-minute interval. Legacy widgets
with custom resource loaders keep their existing bounded source contracts.

## Local manual acceptance

Use Node from `.nvmrc` and the lockfile. Start only the local development
infrastructure. The browser server requires the dedicated browser
PostgreSQL database and Redis database 1 on loopback port 59609. Keep
the integration runner on the separate worktree database and Redis
database 0. No external provider connections are seeded.
For a fresh fixture, start a loopback-only Redis container with
`docker run -d --name eds-orbit-studio09-test-redis -p 127.0.0.1:59609:6379 redis:7.4.7-alpine`
if the dedicated instance does not already exist. The production-style
local acceptance uses the same API with `pnpm --dir apps/web build`
and `ORBIT_API_ORIGIN=http://127.0.0.1:4391 pnpm --dir apps/web start --hostname 127.0.0.1 --port 4390`
in place of the development server.

1. Run `pnpm install --frozen-lockfile`, `pnpm db:generate` and
   `node scripts/test-db-for-worktree.ts` with the local test database
   environment available. Then run
   `node --import tsx apps/web/tests/studio-dashboard-server.ts --prepare`.
2. Run `node --import tsx apps/web/tests/studio-dashboard-server.ts`.
   In a separate shell run
   `ORBIT_API_ORIGIN=http://127.0.0.1:4391 pnpm --dir apps/web dev --hostname 127.0.0.1 --port 4390`.
   The fixture writes temporary synthetic account credentials to
   `.runtime/studio09-user.json`.
3. With the synthetic owner, open Home, ERP and Purchasing, Marketing
   and Support. Add a Marketing chart twice, change one width, give one
   chart its own period and move a chart into another section. Publish a
   standard or profile variation and open the runtime route. Use version
   history to restore the previous publication.
4. Save, discard and reset a personal change. Copy an eligible Support
   or Marketing widget onto Home and remove only the Home instance.
   Verify favorites in the tree and the ERP dashboard.
5. Switch to the synthetic viewer for role resolution and inspect the
   authorized registry. Check desktop, tablet and phone. Restart the
   synthetic API with `ORBIT_STUDIO_DASHBOARDS=false` for fallback.
6. Run `PLAYWRIGHT_BASE_URL=http://localhost:4390 E2E_STUDIO_DASHBOARDS=on pnpm test:e2e studio-dashboards.spec.ts`.
   Set `PLAYWRIGHT_BROWSER=webkit` for the WebKit check and use
   `E2E_STUDIO_DASHBOARDS=off` with the disabled synthetic API.

## Local verification and performance

Production-build Chromium passed seven enabled scenarios and two
disabled scenarios, including the matching Home benchmark in both cases.
Relevant WebKit coverage passed five scenarios in the local development
build. The separate browser PostgreSQL and Redis context used synthetic
project and organization accounts. Screenshots cover the five reference
dashboards, editor controls, dashboard filters, personal and global
placement, a role layout, tablet and phone. No production service was used.
A focused production-build Chromium rerun passed the designer and two
access-revocation scenarios. The dashboard closes drafts based on revoked
widget metadata. The mail widget drops a denied mailbox and suppresses its
polls until an explicit fresh access check. Three additional deterministic
mailbox projection tests passed.

Registry, designer, queue and Home compatibility unit checks passed
17 tests. The targeted Dashboard, Home and AP06 API suites passed
14 tests and the access matrix passed seven checks. It lists all 11
Dashboard API operations. Lint, TypeScript, the production web build,
Framework, both Compose definitions, the machine-readable dashboard
catalog and the ERP catalog (598 source requirements) passed.

The serial repository-wide Vitest run started during implementation and
reported a failure in the dashboard AP06 role-profile scenario. That test
passed when rerun individually on the final implementation, and all 14
tests passed in the subsequent isolated Dashboard, Home and AP06 run.
The serial run was interrupted before its final summary when the local
volume fell to roughly 120 MiB free. A clean whole-suite run against the
unchanged final revision remains an open release verification item.

Single measurements on the local production build with stored synthetic
data. Timing includes document load, the shell and the first visible
widget with data. Request counts are browser API requests through
that point.

| Chart instances | First content | API requests | Matomo reads on open / filter | Filter to render |
| ---: | ---: | ---: | ---: | ---: |
| 5 | 2,766 ms | 13 | 1 / 1 | 144 ms |
| 10 | 1,667 ms | 13 | 1 / 1 | 121 ms |
| 20 | 1,654 ms | 13 | 1 / 1 | 116 ms |
| 40 | 1,639 ms | 13 | 1 / 1 | 116 ms |

The first sample includes a cold load. The benchmark makes zero external
provider requests. A 6-to-8-unit designer resize reached the changed
element bounds in 17 ms. Three SPA returns from Home to the 40-chart
dashboard took 825, 215 and 833 ms. After-GC heap for those returns was
13.38, 13.61 and 13.71 MB. This is a short retention sample.

| Matched Home placements | Legacy first content / API requests | Studio first content / API requests |
| ---: | ---: | ---: |
| 5 | 444 ms / 21 | 443 ms / 22 |
| 10 | 436 ms / 29 | 484 ms / 30 |

Legacy Home allows distinct definitions only. The 20- and 40-instance
cases therefore measure Studio's repeated-source behavior. The browser
harness can repeat the measurements in an isolated installation.

## Next dashboard work

Define and test scoped business sources before adding finance,
purchasing, sales, inventory and support entity filters. A future
package can add source-approved comparison periods and chart formats.
Move legacy card-specific loaders to the shared visibility-aware
resource path where that preserves their existing source contracts.
