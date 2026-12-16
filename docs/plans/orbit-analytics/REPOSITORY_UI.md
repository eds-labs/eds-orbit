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
