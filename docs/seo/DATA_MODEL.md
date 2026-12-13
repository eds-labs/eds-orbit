# SEO keyword data model

Each website belongs to a project in a workspace. The tenant key is included in
foreign keys, unique identities and indexes. Database policies force row-level
security for both reads and writes.

| Model | Purpose |
| --- | --- |
| `SeoKeyword` | Website and market strategy. Identity is normalized keyword, country and language. The original label, market, stage, status, intent, business relevance, priority, target position, tags and landing-page roles remain editable as strategy evolves. |
| `SeoKeywordCluster` | Manual hierarchy with website-local parent references. Project transaction serialization protects cycle checks. |
| `SeoKeywordMeasurement` | Append-only observations with provider, capability, retrieval time and source update time when available. CPC, paid-ad competition and organic difficulty are separate fields. Monthly search counts retain their original month. |
| `SeoKeywordFavorite` | Personal favorite for a keyword within a site. |
| `SeoKeywordResearch` | Durable request, approval binding, status, idempotency keys, provenance, estimated cost and confirmed charge. Temporary responses remain within the website scope. |
| `SeoKeywordBudget`, `SeoKeywordBudgetMonth` | Configured monthly budget and per-month held and settled USD micros for organization, project and website. |

The same phrase can exist in several markets. Tracking stage marks a keyword for
future AP02 rank measurements. A missing measurement is represented by null and
an observed zero stays zero. Stored source values are neither generated nor
imputed. Research adoption can record another historical observation without
overwriting editorial metadata already on the keyword. Website or project
deletion cascades through dependent rows and its budget records. The
organization's counters survive project deletion until their own retention
window ends.

## Retention and deletion

- Search Console query rows continue to be owned by the existing snapshot
  retention setting. AP01 reads the current bound snapshot for local suggestions
  and exact-keyword visibility. AP01 creates no durable query copy and submits
  no query rows to DataForSEO. The visibility contribution is computed on demand.
- Unadopted external results and paid inputs are removed after 30 days.
  Adopted observations expire after 400 days. Finished request and cost metadata
  expire after 400 days. Monthly aggregates are cleared by closing month.
- Keyword strategy and user-supplied terms live until archive or the owning
  resource is erased through the platform. Backups follow the platform backup
  and expiration policy.

## Opportunity v1

The score is the weighted mean of known contributions, rounded to the nearest
integer from 0 to 100. Missing inputs reduce available weight. The response
contains the version, each operand, its weight, completeness, and trend context.

| Input | Weight | Contribution |
| --- | ---: | --- |
| Current search volume | 20 | Base-10 log of volume plus one, scaled to 100,000 searches |
| Trend | 15 | Three-month mean against the preceding three contiguous months |
| Site visibility | 10 | Search Console site-wide average position for an exact match, peaking at position 14 |
| Organic difficulty | 15 | Inverse of provider difficulty |
| Search intent | 10 | Explicit editorial intent or provider classification, with commercial and transactional intent weighted higher |
| Business relevance | 15 | Editorial value from one to five |
| Priority | 10 | Editorial value from one to five |
| Data quality | 5 | Fraction of volume, difficulty, provider intent and comparable trend available |

Trend detail shows growth or decline starting at ten percent, the same month
last year when comparable, and the strongest three observed months. Potential
quick wins have an observed average position between 4 and 20 inclusive. The
site-wide Search Console observation has its own source and period. It represents
the website's query aggregate across markets.

## AP02 competitive and website evidence

| Model | Purpose |
| --- | --- |
| `SeoRankTracking` | An independently authorized schedule for a tracked keyword and search context. Tracks store cadence, owner, revision, effective per-call maximum and next due time. |
| `SeoRankObservation` | Append-only dated measurement with organic position, observed own URL, prior comparable observation, comparison context, competitors, SERP features and verified coverage. |
| `SeoCompetitor` | Website and market strategy for competitor domains and suggestions. |
| `SeoContentPage` | Manually known exact website URLs, with optional language and page type. |

AP02 reuses the AP01 paid ledger for SERP and competitive actions. Complete
normalized provider results and request inputs share the existing 30-day
expiry. Site-bound rank observations have a 400-day window. Search Console
averages and external ranking observations keep separate data contracts.
AP02 joins authorized inventory sources on native URLs and preserves
metadata provenance. Audit-derived entries follow existing SEO audit
retention. Removing a manual entry removes only its manual source.

## AP03 strategy and outcomes

Migration `202612130006_seo_strategy` adds eight project-scoped models.
Migration `202612130007_seo_automation_version` adds an automation generation
that invalidates queued work after a settings change.

| Models | Purpose |
| --- | --- |
| `SeoStrategyGoal` | Period, metric, baseline, target, responsible member and one scope. Optionally binds to a website, market, keyword, cluster, landing page or mapped conversion. |
| `SeoContentBrief`, `SeoContentBriefRevision` | Website-scoped editorial identity, plan, current version and immutable brief versions. |
| `SeoConversionGoalMapping` | Reusable mapping from an active provider connection, site and external goal to a business category. Supports archive and an optional entry URL reference. |
| `SeoStrategyMeasure`, `SeoStrategyMeasureEvent` | Recommendation and Work references, state transitions and immutable assessment snapshots. |
| `SeoStrategyAutomation`, `SeoStrategyReport` | Opt-in schedule by website and kind, owner and notification policy, and one immutable output per due slot. |

Composite project and website references use cascade deletion at tenant
teardown. Runtime roles can insert and read history. Brief, goal, mapping,
measure and automation state support scoped updates. Dates are source-calendar
labels. Search Console property totals use its Pacific day labels, while
ranking observation periods use UTC and analytics declares its provider
timezone. A missing day is preserved as missing. Ranking progress uses one
comparable tracking context, with the most recent observation per tracked term. Landing-page rank requires the
actual observed URL. Project search totals deduplicate equivalent properties
and withhold aggregate values where different properties overlap.

## AP04 advanced evidence

`202612130008_seo_advanced_visibility` adds `SeoGeoPrompt` with website
and optional cluster foreign keys, forced project RLS, and role-scoped
read, insert and update grants. It also adds a bounded-slice index for
advanced paid history and an organization GEO usage counter to
`SeoKeywordBudgetMonth`. The counters participate in the existing budget
reservation transaction and use UTC months. A saved prompt archives by
status and preserves its own project and site identity.

`202612130009_seo_advanced_strategy` binds a citation goal to a prompt
with a composite website-scoped foreign key and deduplicates measures
originating from an advanced insight. Provider payloads and cost receipts
reuse the existing research ledger. AP03 measure and Content Brief revision
history retain the same lifecycle and permissions.
