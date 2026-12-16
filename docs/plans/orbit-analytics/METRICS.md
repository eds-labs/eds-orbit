# Orbit Native metric definitions — orbit-native-v1

AP02 implementation contract. Source is `orbit-native`; these definitions must never be silently applied to imported Matomo aggregates. Metrics describe recorded observations, not estimates of all people or all traffic. Search Console clicks remain a different source and metric.

## Time and query scope

Reports accept inclusive calendar `startDate`/`endDate` in an explicit IANA timezone or the site's configured timezone, covering at most 366 calendar days. SQL converts the first local midnight and the midnight after the last date to UTC. The interval is half-open `[start,end)`: DST days can be 23 or 25 hours. Comparisons use the same timezone. Previous-period comparison uses the preceding equal number of calendar days; previous-year comparison shifts both endpoints one year and clamps February 29 to February 28. Each comparison includes its own quality and watermark.

Reports run in a read-only repeatable-read transaction with transaction-local workspace/project/site RLS. Values are parameterized. Full-range SQL counts, distinct identities and groups are computed before row pagination; `totalRows` remains exact even beyond the last page. Pagination is 1–200 rows, offset at most 10,000. Date rows are chronological ascending; other dimensions sort pageviews descending, then observations descending, then key. A database statement timeout returns an explicit query failure, never a partial number presented as an exact total. Row totals and distinct visitors/sessions must not be added across dimensions or days.

Filters match exact values: page URL, acquisition source, referrer URL, campaign name, device/browser/OS enum, event name, country, region, search engine and social network. Filters select events. Session statistics then refer to the full retained observations of identities represented by those selected events, rather than pretending the filter truncates the session itself. Page filters on entry/exit reports select the cohort of sessions which visited that page; their actual entry/exit can be a different URL.

## Totals and denominators

| Field | Definition |
|---|---|
| `pageviews` | Count of selected deduplicated `type=pageview` events. |
| `events` | Count of selected non-page interactions: custom `event` and automatic `outbound` events. `quality.coverage.totalEvents` additionally includes pageviews. |
| `identifiedSessions` | Exact distinct explicit session UUIDs among selected events; UUID text is normalized to lowercase. No IP/UA or inactivity heuristic creates identities. |
| `sessions` | Same distinct count only when every selected event carries a session identifier; otherwise `null`. Empty observations also return `null`, because capture completeness is unknown. |
| `identifiedVisitors` | Exact distinct explicit visitor UUIDs among selected events. This measures identifiers, not proven unique natural persons. Cookie clearing, separate clients and publisher identity choices affect interpretation. |
| `visitors` | Same distinct count only when every selected event carries a visitor identifier; otherwise `null`. Never the sum of daily uniques. |
| `averageDurationSeconds` | Arithmetic mean of each represented identified session's last retained event time minus its first retained event time. The span can extend outside the selected window because this is a statistic of sessions observed in the window. Single-event observed duration is zero. This is not estimated dwell time or foreground time. Returns `null` when session identity coverage is incomplete. |
| `bounceRate` | Fraction in `[0,1]`: represented sessions having exactly one pageview and exactly one total recorded event, divided by represented sessions having at least one pageview. Event-only sessions are excluded from the denominator. Outbound/custom interactions make an otherwise single-page session non-bouncing. No eligible sessions or incomplete session coverage returns `null`. |
| `conversions` | AP03: distinct persisted `(event, goal, revision)` facts in the filtered observation interval. Null when no goal was active in that interval or durable conversion work is pending. See the conversion extension below. |

A session is the supplied identifier, not an inferred human visit. Retention can remove its earliest observations and shorten the retained observed duration. Query quality flags a requested range beyond configured retention; it does not reconstruct deleted observations. Derived visitor/session tables use the same retained-event identities. Session entry/exit fields are null when no pageview exists.

## Dimensions

- **Pages:** exact sanitized page URLs, without query strings, credentials or fragments.
- **Entry/exit:** first/last retained pageview URL of each represented session; the endpoint must fall in the requested interval. The last observed page is not proof that the visitor left. Row `sessions` counts endpoints, row `visitors` counts endpoint identities with coverage checks, and row `pageviews` is the actual selected pageview count for that URL (not the endpoint count). Event-only sessions have no page endpoint.
- **Date:** local calendar date. Distinct daily identities are correct for each day but not additive across days.
- **Events:** named custom events and `outbound:<hostname>` keys for automatic external-link events. Outbound events retain the source page URL and only the destination hostname as their label.
- **Acquisition:** first retained event of an explicit session supplies referrer/campaign attribution across the session. Events without a session use their own supplied attribution. A late earlier event can change first-observed attribution; retained history is not fabricated to preserve a previous result.
- **Sources:** explicit UTM medium (`organic`, paid search, paid social, email, social), otherwise explicit campaign source, otherwise known search/social referrer, otherwise direct/internal-referrer or referral. Keys are `organic_search`, `paid_search`, `paid_social`, `email`, `social`, `campaign`, `direct`, `referral`.
- **Search engines/social networks:** versioned known-domain rules, never matching arbitrary substring lookalikes. Unknown engines/networks are not invented. Search-engine rows list only recognized engines; social rows list recognized networks. Unknown referrals remain visible through general source/referrer reports.
- **Referrers:** sanitized first-observed referrer URL, or `direct`. **Campaigns:** explicit first-observed campaign name, or `unassigned`; source/medium remain available in stored campaign facts.
- **Device/browser/OS:** bounded supplied classification enums; missing classification is `unknown`. Raw user agents are not persisted or used to identify visitors.
- **Country/region:** optional coarse geography supplied by an authenticated server publisher, with explicit server provenance. Country must be an assigned ISO alpha-2 code; an optional bounded region code must have the same country prefix. Browser geography is rejected. No language-based inference, IP retention or geo provider is enabled. Publisher authentication proves the submitting source, not geographic correctness; the publisher must supply a reliable measurement. If no selected observation has usable geography, rows are empty with `GEOGRAPHY_UNAVAILABLE`. Mixed coverage groups unknown observations as `unknown` and adds `GEOGRAPHY_PARTIAL`. Coverage counts expose both country and region support.

## Realtime

`readRealtime` uses the last five minutes ending at query time and returns its exact UTC start/end. It uses the same identity and source definitions. A number of observed sessions/visitor identifiers is not a fabricated live concurrent-user count. Cookieless realtime traffic remains observable as pageviews/events even when sessions/visitors are unknown.

## Quality, missing days and freshness

`dataThrough` is the newest receive timestamp among the selected processed events, or null. It is not a guaranteed event-time completeness watermark. `missingDays` lists dates without any processed site observation, independent of filters; absence is unknown traffic, not proof of zero visitors. `coverage.totalEvents`, session/visitor identified counts and country/region identified counts provide explicit measurement coverage.

`quality.status` is `empty`, `partial` or `observed`. `observed` never means complete. Reasons include:

- `NO_OBSERVATIONS`, `SESSION_IDENTIFIERS_INCOMPLETE`, `VISITOR_IDENTIFIERS_INCOMPLETE`.
- `PENDING_EVENTS`, `QUARANTINED_EVENTS`: site-level capture-processing backlog can affect totals, including late arrivals.
- `AGGREGATES_PENDING`: durable materialization work remains. Reports still compute exact observed results from raw SQL, so a failed cache rebuild cannot change or quarantine raw capture.
- `CONFIGURATION_STALE`: expected Core synchronization deadline has passed; capture continues under the last confirmed configuration. `TRACKING_DISABLED` covers explicit site disable/suspension.
- `RETENTION_LIMIT`, `OPEN_PERIOD`, `OBSERVATION_COVERAGE_UNKNOWN`.
- `GEOGRAPHY_UNAVAILABLE` / `GEOGRAPHY_PARTIAL`, `GOALS_NOT_CONFIGURED_FOR_PERIOD`, `CONVERSIONS_PENDING`.

Without an independently proven delivery-completeness signal the engine never marks a period complete or invents missing events. Aggregates therefore retain `complete=false` alongside their measured watermark.

## Aggregation and late arrivals

Raw event insertion and durable dirty markers commit together. They do not perform a full-day scan per event. The independent worker coalesces at most 300 due marker rows per pass into unique affected days/sessions/visitors, then recomputes materializations idempotently. Dirty work is discoverable after a crash even if the inbox is empty. Failed materialization rolls back only derived work and backs off; valid raw events remain committed and are never quarantined merely because reporting failed.

Hourly buckets use UTC hour boundaries; daily buckets use the site's timezone. Aggregate identity includes timezone and definition version. Non-hour-offset timezone boundaries expand hourly recomputation to complete UTC hours. Dirty day markers retain the event's UTC instant and derive the current local day at processing, so a configuration edit cannot misplace pending events. A timezone edit does not mix older cached daily timezone definitions: historical caches can be explicitly rebuilt; raw reports always apply the requested timezone directly.

`rebuildAggregates(scope,startDate,endDate)` validates calendar bounds and rebuilds the range, using exact distinct raw identifiers. The explicit bulk path refuses more than 10,000 identifier pairs rather than truncating; normal durable dirty work remains bounded per pass and processes identities independently. Query consumers use raw report SQL, not sums of aggregate uniques. Derived tables, dirty markers and raw facts participate in bounded retention.

## Verification

`packages/analytics-store/src/reporting.integration.test.ts` uses a dedicated temporary PostgreSQL database and restricted report/worker/provision roles. Fixtures cover spring/fall DST, leap-day/year comparison, exact filter isolation, row pagination, range uniques, coverage nulls, duration and bounce denominators, true entry/exit pageviews, late earlier events, replay/idempotent rebuild, trusted/unknown geography, realtime, worker materialization failure and recovery with an empty inbox. Existing AP01 durability/RLS/revocation tests remain in the same suite.


## AP03 conversion definition extension (orbit-native-v1)

Goal and funnel semantic revisions are immutable. URL goals match exact sanitized pageview URLs; event goals match exact approved custom/outbound names. Categories are custom, registration, download, store_click, purchase and subscription. Purchase/subscription goals always require authenticated server provenance and an opaque conversion key. Names and enabled state may change without semantic revision; matching, category, server requirement, expected currency, funnel steps and window require a greater revision. Removal closes activation windows and preserves history. Reintroduction cannot reuse a revision with changed meaning or regress revisions.

A goal matches only observations whose event time lies in its activation window and whose receipt is after that window began. Late observations for an old revision retain that revision. New definitions never retroactively label already received observations. Conversion facts retain the matched definition snapshot. Idempotent dirty work creates facts uniquely by event/goal/revision, independently of raw event persistence; failures remain durable and retry with an empty inbox. Reports expose `CONVERSIONS_PENDING` and null conversion totals/rates while pending inbox or in-period conversion work remains; monetary arrays are empty during that state. `dataThrough` remains the raw observation watermark, with explicit materialization quality.

Backend `conversion.key` is an opaque random UUID, never a raw order/customer ID. The site-scoped key ledger deduplicates replay using a different event ID as well as ordinary event UUID replay. It commits atomically with the sanitized inbox and remains for at least eight days and the site's longer retention policy. Publishers must keep the same key on retry. It is not a permanent accounting ledger; newly generated keys represent distinct observations. No refund, subscription lifecycle or order reconciliation is inferred.

`convertedSessions` is the distinct explicit session IDs attached to matching conversion facts. `conversionRate` is that count divided by all distinct selected sessions, only with complete selected-event session coverage, a positive denominator and no pending work. It is a fraction in [0,1]. Anonymous conversions remain counted but cannot fabricate sessions. Goal rows use the same traffic denominator. Overlapping goals create multiple conversion facts; total revenue deduplicates the underlying event, while each goal's revenue attributes the event to that goal. Therefore per-goal counts/revenue must not be summed to derive unique orders or overall revenue.

Amounts are optional nonnegative integer minor units with a recognized ISO currency, supplied only by the authenticated server. Exponents follow the runtime's currency metadata (EUR 2, JPY 0, KWD 3), returned explicitly in every money row. Currency totals are separate; no FX conversion or mixed-currency sum exists. SQL uses exact numeric sums and rejects totals outside JavaScript's safe integer range with `ANALYTICS_AMOUNT_RANGE_EXCEEDED` rather than rounding. Unvalued facts are explicit (`unvaluedConversions`, `CONVERSION_VALUE_PARTIAL`). An expected-goal currency disagreement increments `currencyMismatchConversions` and `CONVERSION_CURRENCY_MISMATCH`; the actual observed currency is preserved. These gaps prohibit treating the report as complete revenue or computing unqualified ROAS.

Campaign/source/referrer attribution is the first retained observation of an explicit session, reused for that session's conversions. Anonymous events use their own observed attribution. Late earlier session observations can correct attribution; no cross-device/person or advertising attribution is claimed. Campaign dimensions and exact filters apply to conversion facts through the same complete event cohort as traffic metrics.

Simple funnels use 2–8 ordered goal/revision steps and a 1–604800 second total window. The funnel revision must be active at the first step. Only conversion facts in the selected report interval and explicit session identity participate; subsequent steps require strictly later timestamps and a distinct event. Simultaneous events have no invented ordering. Each session contributes once at its maximum reached step, with the latest viable start tracked in bounded linear work. Entrants, completions and step counts are observed identified-session counts. Completion is completed/entrants; step rate is current/previous, null for zero denominator, incomplete identities or pending conversion work. Unknown-identity conversion counts and `FUNNEL_IDENTIFIERS_INCOMPLETE` are explicit. `FUNNEL_WINDOW_INCOMPLETE` means the selected end/current time cuts through a possible completion window. Queries refuse more than 50,000 selected conversion facts with `ANALYTICS_FUNNEL_QUERY_TOO_LARGE`; they never truncate and label an inexact result exact.

AP03 SQL fixtures cover business-key replay, multiple goals sharing one valued event, minor-unit exponents, mismatched and absent values, unsafe numeric totals, revision removal/reintroduction, no retroactive reclassification, first-session attribution, RLS isolation, late materialization failure/recovery, strict ordering, simultaneous steps, elapsed windows and unknown identities. Collector tests reject browser money/keys, raw business IDs/arbitrary fields, missing amount/currency pairs and missing consent; SDK tests preserve ordinary custom events and expose safe named browser events.
