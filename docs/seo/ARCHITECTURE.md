# SEO Intelligence architecture

## Baseline and decision

AP01 starts at Orbit main f42a92a4. The SEO module already owns project activation,
organization entitlements, website and Google property bindings, Search Console OAuth,
performance snapshots, separately retained query data, technical audits, rules, reports,
CMS mapping, scheduler and scoped tools. See [SEO](../SEO.md),
[SEO MCP](../SEO_MCP.md) and [SEO Intelligence V2](../plans/SEO_INTELLIGENCE.md).
Orbit Studio now provides shared table views, layouts, profiles and dashboard registries.

Use the existing TypeScript modular monolith, Fastify API, PostgreSQL and Prisma,
worker registry and Orbit web shell. The primary profile is fullstack SaaS, with
backend API, data pipeline, web frontend and agent guidance applied where relevant.
This is a high-risk local feature because it crosses tenancy, migrations, data retention
and separately billable execution. Verification includes restricted DB roles, concurrent
cross-project reservations, provider contract fixtures, approval tests, and existing
SEO regression checks. Revert local code to roll back the feature and retain the additive
tables. Disable the paid connection before a product rollback once it is in use.

## Four-package architecture

- AP01 owns keyword identities scoped by website and market, manual taxonomy,
  observations with provenance, explainable opportunities, and paid request admission
  through a shared SEO budget ledger. API, worker and capability tools share the domain
  service and central authority.
- AP02 can refer to tracked keyword IDs or website market coordinates and add independently
  typed, append-only SERP, ranking, competitor and landing-page observations. Google Search
  Console averages and explicit external rank observations have different contracts.
- AP03 can add project strategy, objectives, content briefs and measurement rules
  referencing website/keyword IDs and existing CMS, task, analytics and approval surfaces.
- AP04 can extend the capability registry with backlinks and AI search methods and
  attach capability entitlements to the existing platform gate.

## Baseline ownership and test inventory

| Layer | Reused implementation | AP01 extension |
| --- | --- | --- |
| Database | `SeoWebsite`, `SeoWebsiteProperty`, `SeoSnapshot`, `SeoPerformanceDaily`, `SeoIntelligenceRun` and `SeoRecommendation` with project RLS | Website-bound strategy and append-only keyword observations, paid research records and project/workspace counters |
| API | SEO routes, `requireSeoAccess`, provider registry and central connection and project-secret services | Keyword routes and adapters call those same authority and vault services |
| Jobs | Orbit's work queue, schedule and outbox plus SEO sync, crawl, recommendations and report jobs | Metered keyword jobs and periodic retention alongside the existing queue |
| Assistant and integration | SEO MCP read tools, Configured Agents, Orbit ActionRequests and asset/content mapping | Separate bounded read tools and approved proposals with an exact quote |
| Browser | SEO module, Orbit shell, existing project SEO route map, shared Studio tables and profiles | Bilingual grouped keyword routes, practical views and personal preferences |
| Data policy | Existing Search Console query retention, current authorization and existing Matomo and CMS route permissions | No copied GSC query text. Research visibility joins authorized raw snapshots only in memory or within a scoped read. |

The baseline already has independent CMS draft, analytics (including Matomo),
and project-management features. AP01 can coexist with these integrations.
CMS activation remains a separate decision and is unnecessary for keyword
research. Current SEO tests include the native workflow, module enforcement,
MCP tools, OAuth, retention, recommendations, technical audits and saved reports.
The AP01 acceptance adds cross-project cost admission and live-shaped provider
contract fixtures with controlled data.

## AP03 strategy

The SEO module owns goals, brief revision history, mappings, optimization
events and strategy reports. Work is integrated through registered links
and its existing handoff. CMS uses its existing draft editor, work order
execution, translation grouping and release flow. Marketing contributes
Matomo through the optional organic analytics adapter. These connections
are resolved from the module registry and checked in the caller's project.

Orbit Studio owns the layout and registration for all twelve widgets. Its
scope selector binds the data read to the chosen SEO website. The native
SEO strategy views share the same scoped API and access checks as the widget
read. The worker uses the durable job and scheduler infrastructure.

## AP04 advanced evidence and licensing

The SEO adapter registry includes backlink index reads and AI search
observations through the existing DataForSEO connection. Owner review binds a
typed, canonical target to a cost ceiling and current credential version.
A shared paid worker owns budget reservation, settlement and uncertainty
reconciliation. GEO questions are project and website data. Captures,
comparisons and quotes use the configured prompt revision.

The versioned organization entitlement port supplies a tier and scoped
limits. The SEO module enforces those rights on management, data, tool and
worker paths. Retained signals appear in the existing recommendations, brief,
goal and measure workflows and have compact derived MCP projections. Orbit's
shared application shell and Studio continue to own navigation and layout.
