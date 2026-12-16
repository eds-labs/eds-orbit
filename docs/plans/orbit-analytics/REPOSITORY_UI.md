# Repository inventory: analytics UI and Studio

Read-only inventory of base `b1bf1fe2`, 2026-12-16. Paths below were inspected; this is source evidence, not runtime acceptance.

## Existing surfaces

- `apps/web/src/modules/marketing/manifest.tsx` owns `/p/:projectId/marketing/analytics` and the legacy `/analytics` redirect. Preserve these routes when adding `/p/:projectId/analytics`.
- `apps/web/src/modules/marketing/insights.tsx` combines Matomo trends, sync, manual imports, schedules, CSV metrics, insights and experiments. Supporting implementations: `matomo-tools.tsx`, `matomo-sync.tsx`, `matomo-trend.tsx`, `reports.tsx` in that directory.
- `apps/web/src/modules/marketing/matomo-reports.ts` lists VisitsSummary, Actions summary, campaigns, page URLs, entry URLs, search engines, goals, and Google Search Console via SearchEngineKeywordsPerformance. The latter is excluded from scheduled Matomo reports.
- `apps/web/src/modules/seo/strategy-analytics.tsx` separates Search Console and analytics and displays source/state/warnings/coverage, goal selection, attribution and landing-page metrics. Explicit Matomo consumers also remain in `search-reports.tsx`, `records.tsx`, `settings.tsx`.
- `apps/web/src/modules/social/analytics.tsx` reports platform publication metrics with observation dates and unavailable/paid-read states. These are not website sessions; UTM website performance needs a separate semantic surface.
- `apps/web/src/modules/ads/manifest.tsx` marks performance as planned. Existing placeholder UI is not evidence that costs or revenue exist.
- `apps/web/src/modules/cms/manifest.tsx` contributes publishing/content, not website analytics. `entries.tsx` and `editor/panels.tsx` are integration candidates for authorized article analytics.

## Navigation and localization

`apps/web/src/modules/registry.ts` is the web composition root, checked against installed definitions in `packages/module-contracts/src/catalog.ts`. Every installed module needs a web implementation. `apps/web/src/platform/shell/types.ts` supplies WebModule, ViewDef, bilingual Label and NavEntry.section (localized subgroups). Native analytics can use Visitors, Behaviour, Acquisition and Administration sections without a new navigation framework. Use stable route keys and `hrefOf`; preserve existing deep links.

Use module-local bilingual `labels.ts`, `useWorkspace().locale` and `apps/web/src/lib/i18n.ts`. Shared PageHead, ResourceError, forms and tables are established patterns. Browser visibility never replaces server authorization.

## Studio/dashboard extension points and limits

- `packages/studio/src/dashboard.ts`: dashboard/widget registry, versioned layouts, stable definition IDs and distinct instance IDs.
- `apps/web/src/platform/dashboard/runtime.tsx`, `widget-context.tsx`, `widget-loader.tsx`, `widget-registration.ts`: shared runtime and manifest contributions.
- `apps/web/src/platform/ui/widget-resource.tsx`: scoped reads, stale/error/loading states and refresh.
- `apps/web/src/modules/marketing/dashboard-widget.tsx`: compact existing Matomo renderer.
- `apps/web/src/modules/seo/dashboard-widgets.tsx`: website context, source, freshness, unavailable/null versus measured zero.
- `docs/ORBIT_STUDIO.md`, Studio 09: registration and runtime contract. Regenerate `docs/orbit-dashboard-catalog.json` with `scripts/export-dashboard-catalog.ts` after registry changes.

Contribute native renderers through the analytics manifest's homeWidgets and studioWidgetContribution. Include orbit.home as an allowed placement target. Preserve revision checks, profile resolution, inherited policies, authorized placement and synthetic previews.

**Current limits:** dashboard configuration supports only 7d/28d periods, visits/pageviews metrics and 0/300/900-second refresh. No arbitrary date-range or site configuration exists there. Flexible ranges, realtime and persistent website selection need deliberate compatible contract extensions. SEO provides a runtime website context to reuse initially; do not put arbitrary URLs or business records in layout JSON. The shared loader bounds concurrent reads to four, deduplicates within authorization context and aborts obsolete work.

Studio tables can reuse `apps/web/src/platform/studio/table-list.tsx`, `table-runtime.tsx`, `table-columns.tsx`, `table-native-filters.tsx`, `table-api.ts`. Register stable fields/filters with scoped server preferences. Preserve native off-flag fallback and published/personal layouts. Do not store analytics business data in localStorage.

## Regression and acceptance targets

- `apps/api/tests/orbit-studio-dashboards.integration.test.ts`: publication/restore, profile resolver, personal policy, global placement, denied/malformed placement, disable/re-enable, designer versus domain entitlement.
- `packages/studio/src/dashboard.test.ts`; `apps/web/src/platform/dashboard/widget-requests.test.tsx`; `apps/web/src/platform/studio/dashboard-designer.test.tsx`.
- `apps/web/tests/studio-dashboards.spec.ts`: synthetic designer, global placement, viewer restrictions, revoked access, off-flag fallback, 5/10/20/40 Matomo placements, refresh and collapsed sections.
- `apps/web/tests/home-widgets.spec.ts`, `marketing-matomo.spec.ts`, `marketing-reports.spec.ts`, `marketing-navigation.spec.ts`, `seo.spec.ts`, `seo-advanced.spec.ts`, `seo-strategy.spec.ts`, `cms.spec.ts`, `cms-agent.spec.ts`.
- `apps/web/src/modules/social/analytics.test.tsx`; `apps/web/src/platform/shell/routes.test.tsx`.

## Applicable skill and verification gaps

Read `.agents/skills/orbit-ui-ux/SKILL.md`, `docs/DESIGN_SYSTEM.md`, `docs/superpowers/specs/2026-10-18-orbit-ui-restructure-design.md` and `docs/ORBIT_STUDIO.md` before UI changes. Orbit's skill applies instead of the EDS website skill. Validate populated synthetic views at 320/390 px, both sides of 760 px, and 2560 px; long German/English labels, keyboard interactions, loading/empty/error/denied/partial/stale states. No browser or runtime acceptance was performed in this inventory.

## AP01 administration implementation and local UI verification

Added `apps/web/src/modules/analytics/{admin.tsx,api.ts,labels.ts,manifest.tsx,analytics.module.css,admin.test.tsx}`, plus web registry and module icon contributions. Native route keys are `analytics-sites`, `analytics-tracking`, `analytics-privacy`; Marketing's existing `analytics` key and legacy redirect remain unchanged. The UI supports website/app creation, versioned editing, origins, timezone, consent, enablement, retention, tracking examples, synchronization timestamps/status, and once-only credential issuance/replacement/revocation. Credential plaintext stays in component memory and clears on hiding, leaving the view, switching site or backgrounding the tab. Shared record-transition protection preserves drafts and provides explicit reload/discard recovery after conflicts.

`apps/web/tests/analytics-admin.spec.ts` uses the real Next.js Orbit shell with synthetic API/auth route responses. It passed three Chromium scenarios: create/edit with safe defaults, privacy changes, credential reveal/hide/revoke without browser storage, conflict draft preservation and explicit reload, and viewer read-only behavior. Tested populated long German labels at widths 2560, 1280, 761, 760, 390 and 320 px with no page overflow; dark rendering inspected at 390 px. Screenshots are `.runtime/analytics-ui-<width>.png` and `.runtime/analytics-ui-dark-390.png`. UI unit tests (four) cover origin validation limits, localized safe-default forms and route-key compatibility. Browser evidence does not establish backend authorization, actual synchronization, SDK delivery or production acceptance.

Commands: pinned Node 24, `PLAYWRIGHT_BASE_URL=http://127.0.0.1:4427 pnpm exec playwright test apps/web/tests/analytics-admin.spec.ts`; focused UI Vitest with `.runtime/analytics-ui-vitest.config.mts`. Initial default-heap web typecheck exhausted 4GB; a 12GB run passed. A later run during concurrent API edits saw a temporary API service diagnostic, subsequently fixed by its owner; final combined checks remain owned by the integration agent.

Configuration freshness correction: the compatibility field `sync.validUntil` is displayed as **Next configuration check expected / Nächste Konfigurationsprüfung erwartet**, not an expiry. An overdue timestamp shows a warning; last confirmed collector configuration continues through Core outages. Pending/error states show the requested collection state, so a queued disable is never presented as already effective. Server credential absence/presence likewise describes requested state until synchronized. The UI refreshes visible selected-site status every 30 seconds, pauses refresh while editing, and refreshes the overdue indicator as time passes. Unit and browser regressions verify overdue-warning and pending-disable wording; `.runtime/analytics-ui-stale-390.png` records the synthetic mobile state.

## AP02 reporting UI and Studio implementation

`apps/web/src/modules/analytics/report-api.ts`, `report-labels.ts`, `report-ui.tsx`, `reports.tsx`, `widgets.tsx` and `reports.module.css` implement native reporting. The manifest now has twenty distinct routes: dashboard, realtime, visitors, countries/regions, device/browser/OS, pages, entry/exit pages, events, sources, search engines, referrers, social, campaigns, conversions, reports and four administration views. The default `/analytics` route is the dashboard; site administration is `/analytics/sites`. Legacy Marketing route keys are unchanged. Conversions clearly remain unavailable until the later goals/attribution package.

Report controls use the authorized site list, inclusive calendar dates, previous-period/year comparison and exact server filters before pagination. Unknown explicit site IDs never fall back to a different authorized site. The initial completed-day range uses the selected site's timezone. Null metrics render as an em dash with unavailable context, while measured zero remains `0`; visitor identities are never described as verified people. Reports show source, latest observed event, timezone, identifier coverage, missing observation days and localized quality reasons. Observed data is explicitly not proof of complete capture. Optional authenticated server geography renders where supplied, otherwise the UI says unavailable; partial geography and lagging derived aggregates have distinct explanations. No geo provider or conversion computation is enabled by the UI.

All eleven analytics widget IDs use shared `studioWidgetContribution`, `WidgetResource` and bounded/deduplicated authorized loading. Native dashboard site/date/comparison controls feed the shared dashboard's additive external filters, so there is one period control; per-widget own filters retain their configured dates and site. A configured inaccessible site is never replaced with the default. The daily visitor trend requests the final fourteen calendar days of the configured range, because chronological server pagination must not truncate a long range to its earliest two hundred days. The displayed trend date range states the actual request. Counts in list widgets are explicitly pageviews. Native off-flag dashboard fallback uses the same widget renderers. Root-owned shared Studio additions replace the inventory's earlier configuration limits: site selector, custom dates, 1/7/28/90-day periods and 30-second realtime refresh are now supported.

The `analytics.report` Studio table uses the existing profile, preferences, visibility, order, width and pinning runtime; its native fallback remains available. No unsupported sorting is offered over a partial server result. Wider metric tables scroll in a named keyboard-focusable region, without horizontal page overflow. Native URL rows preserve original casing. Business report data is not persisted in browser storage.

Verification: `apps/web/src/modules/analytics/reports.test.tsx` plus administration tests pass **9 unit tests** with `.runtime/analytics-ui-vitest.config.mts`. `apps/web/tests/analytics-reports.spec.ts` passes **4 Chromium actual-shell scenarios**: responsive report comparison/filters/pagination, Studio and native dashboard/site/table integration, realtime/unavailable metrics/explicit unauthorized site, and widget own versus inherited configuration/hidden configured site/English optional geography. The previous combined run also passed all **3 AP01 administration scenarios**. These route fixtures supply synthetic API and authentication data; they do not establish actual API authorization, storage correctness, collector performance or production acceptance.

Report screenshots: `.runtime/analytics-reports-{2560,1280,761,760,390,320}.png`, `.runtime/analytics-reports-dark-320.png`; Studio mobile `.runtime/analytics-dashboard-390.png`. Report screens at 320 and 2560 and dashboard at 390 were visually inspected. Shared lazy dashboard rendering intentionally replaces offscreen widgets with skeletons; its full-page screenshot therefore documents only the visible loaded widgets, not all eleven rendered at once. Shared fixed mobile navigation appears at the viewport boundary in full-page artifacts. No page overflow was observed at all six tested widths. The local Next dev process on 4427 was stopped and its generated `next-env.d.ts` changes restored before the integration owner's full build. Final production/build authority remains with that integration gate.
