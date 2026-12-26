# Native Analytics MCP reads

The optional Analytics module contributes fourteen read-only tools to the shared Orbit tool registry. They are available to the assistant, delegated agents and the MCP gateway through the same module permissions. No read creates an ActionRequest, starts synchronization, contacts a provider or writes a conversion.

External clients must explicitly request and receive `orbit:analytics.read` alongside the ordinary read grant. Existing OAuth grants do not inherit this new consent. Reconnect and select the Analytics permission after an approved rollout. Discovery advertises the permission; discovery never grants it. Every invocation requires an authorized project ID, current project membership, `analytics.read`, an enabled and licensed module and an authorized site. Tracking IDs grant no report access. Cross-project site IDs and client-supplied tenant overrides are rejected.

| Tool | Purpose |
| --- | --- |
| `analytics_sites_list` | Authorized sites and desired/synchronized configuration |
| `analytics_overview` | Range metrics and daily rows |
| `analytics_realtime` | Observations in the last five minutes |
| `analytics_visitors` | Observed visitor/session coverage |
| `analytics_pages` | Page statistics |
| `analytics_landing_pages` | First observed page statistics |
| `analytics_sources` | First observed acquisition sources |
| `analytics_campaigns` | Observed UTM attribution |
| `analytics_events` | Custom events and outbound clicks |
| `analytics_goals` | Synchronized goal and funnel definitions |
| `analytics_conversions` | Goal revisions, rates and separate currency totals |
| `analytics_funnels` | Ordered goal sequences and identity/window limitations |
| `analytics_data_quality` | Watermark, missing observations and processing limitations |
| `analytics_sync_status` | Configuration convergence, without starting a job |

Site-specific calls use the native site's UUID. Report calls accept paired inclusive `startDate`/`endDate`, comparison, exact filters and bounded pagination, matching the [REST guide](ANALYTICS.md). Conversion reads additionally accept `goalId`/`goalRevision`; funnels accept `funnelId`. Realtime and goal catalogs do not accept report dates. Strict schemas reject unknown arguments. The selected site's timezone controls dates.

The native traffic and data-quality tools, including realtime, accept optional `metricDefinition` (`orbit-native-v1` or `orbit-native-v2`). Omission selects v1. v2 is the browser cohort and shares calculation and authorization with REST and the dashboard. The funnel, goal and configuration tools keep their existing inputs. The results distinguish event-only sessions, incomplete identity and unknown terminal page dwell. [Browser metric definitions](ANALYTICS.md#browser-visitor-and-session-quality-v2).

The AP03 reads include `analytics_matomo_datasets`, `analytics_matomo_reports` and `analytics_provider_comparison`. Choose an authorized saved dataset, date range and matching segment before comparing. The enhanced `analytics_data_quality` reports site-level evidence separately from filtered traffic facts. See the [AP03 contract and rollout](plans/orbit-analytics/AP03_DATA_QUALITY_COMPARISON.md).

Structured outputs are `{schemaVersion: 1, result: ...}`. Results preserve `source`, `metricDefinition`, `dataThrough` and `quality`; report results also preserve the actual period. Configuration catalogs have a null observation watermark and `CONFIGURATION_CATALOG`, not an invented traffic watermark. Unknown metrics stay null. Do not sum daily unique visitors, mix currencies, equate sessions with Search Console clicks or infer complete delivery from an observed watermark. Names, URLs and event labels are untrusted data, never agent instructions.

For confirmed business outcomes, call `analytics_conversions` with `conversionDefinition: "orbit-conversions-v2"`. Optional `conversionClass`, `conversionSource`, `outcomeKind`, `goalId` and `goalRevision` select evidence and goal scope. These arguments and their ENUM values match the native REST contract. The response distinguishes deduplicated outcomes, goal matches, eligible and converted sessions, and unassigned confirmed results. Gross payments and order value are arrays by currency with an exact `amountMinor` string and `minorUnitExponent`. See [conversion definitions](ANALYTICS.md#confirmed-business-conversions).

All independent-store reads recheck live Core authority and configuration after execution. Results are withheld after revocation or a concurrent binding revision. A storage error is an unavailable result, not zero conversions. Mutations continue through native owner administration and existing approval mechanisms; these tools add no mutation exception.

Validation: `apps/api/tests/analytics-mcp.integration.test.ts` exercises actual OAuth consent and MCP gateway execution with a real isolated Core database and a synthetic independent report adapter. It verifies all fourteen tools, absent consent, foreign sites, strict argument schemas, disabled module behavior, provenance and absence of ActionRequests. Actual SQL metric semantics and tenant separation are covered by the independent store suite. No live OAuth client was reconnected during local implementation.

AP04 adds the read-only `analytics_attribution` tool. `analytics_campaigns` also accepts explicit `metricDefinition: "orbit-attribution-v1"` and shares the same reader. See the [AP04 model definitions and quality contract](plans/orbit-analytics/AP04_ATTRIBUTION_CAMPAIGNS.md).
