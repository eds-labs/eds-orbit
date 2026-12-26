# AP04 attribution and campaigns

AP04 introduces the optional `orbit-attribution-v1` reporting definition. The AP01 session reports, AP02 business outcomes and AP03 provider comparison continue using their existing definitions. Stored Matomo datasets and provider bindings continue to work independently.

## Campaigns and channels

An Analytics owner registers each campaign against a site and an exact HTTPS landing URL on an approved origin. The catalogue creates a stable public UUID for `utm_id` and accepts controlled public codes for `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `utm_source_platform`, `utm_creative_format` and `utm_marketing_tactic`. Marketing, Social and Ads use the same generator. The generator requires explicit replacement for any existing UTM field, preserves unrelated URL components in the preview and persists only the canonical origin and path. Link generation performs no external write.

Aliases are explicitly registered legacy `orbit-…` codes. An eligible new landing can resolve an alias only when the landing and campaign evidence match the site's projected catalogue. Existing recorded events retain their original meaning. Use public campaign taxonomy for codes. The tracking path does not accept unrestricted search queries, account identities or advertising click IDs.

The confirmed roster reaches the independent Collector through Analytics site configuration sync. The browser emits opt-in acquisition evidence at eligible entries. The Collector validates public codes, exact landing and site scope before persisting campaign metadata. A prospective entry with an unrecognized or invalid reference carries an aggregate quality reason. The optional site field `attributionInternalHosts` accepts exact canonical hostnames for approved self-referral and payment-return suppression. Each configured site origin already contributes its own hostname. Site selection does not grant identity continuity across origins.

## Report contract

| Model | Rule |
| --- | --- |
| `session_source` | First eligible source observation in the origin-scoped AP01 session. |
| `first_touch` | Earliest qualifying contact in the available identity and retention window before the observation. |
| `last_non_direct` | Latest qualifying non-direct contact before the observation, with an observed direct entry as fallback when available. |

The window is at most 30 days and is shortened by site retention and available consented identity. Confirmed outcomes use the existing AP02 browser evidence and its earlier cutoff. Missing or foreign evidence leaves an outcome unassigned. Direct records indicate a qualifying arrival with no external signal. Referrer policies and tracking coverage can affect that result. Source labels separate organic search, paid search, paid social, other paid sources, social, email, external referrals and observed direct arrivals.

The site REST read is `GET /api/projects/{projectId}/analytics/sites/{siteId}/attribution`. MCP exposes `analytics_attribution` with the same definition and offers explicit selection on `analytics_campaigns`. Select calendar dates and a model plus the campaign, source, country or region dimension. Optional filters scope the request to a canonical page, campaign UUID, source, or configured Macro goal. Reports include period, timezone, watermark and quality. Sessions and distinct visitors can appear in more than one attributed group. Adding group totals does not produce a site total. Confirmed paid amounts retain their currency and minor-unit exponent.

Marketing, Social, Ads and CMS expose the report through their existing site readers. The CMS endpoint derives the page from the current published article. The SEO endpoint derives the native site binding from the current website and reads its organic session-source segment. Access requires both Analytics and the consuming module. The catalogue is privately scoped and separate from generic entities.

Ads can use exact stored daily costs with a catalogue binding to a named source, account, external campaign, timezone and currency. Eligibility requires complete closed local calendar days, explicit CSV provenance and supported two-decimal currency units. Unverified manual imports, generic spend totals, missing or corrected rows and incompatible currencies cannot supply CPA or ROAS. CPA requires an explicit confirmed Macro goal. CPA and ROAS also require a compatible acquisition window and its completed late-arrival follow-up. If a later confirmed outcome belongs to the selected acquisition window, the report leaves both ratios unavailable. Cost and coverage reasons can still be displayed when ratios are unavailable.

## FamilyPlan pilot and geography

The FamilyPlan website and relative `/app/` entry use the existing fixed events under one origin and valid consent. A link through another origin carries no identity or campaign context. FamilyPlan's independent flags `NEXT_PUBLIC_ORBIT_ANALYTICS_ATTRIBUTION_V2` and `NEXT_PUBLIC_ORBIT_ANALYTICS_GEO` default off. Geographic lookup is separately consented and the pilot limits requests to the public website under existing Analytics consent.

The Collector defaults to `ANALYTICS_GEO_MODE=off`. Add an explicitly approved site UUID to `ANALYTICS_GEO_SITE_IDS` before local lookup can run for that site. The `direct` mode uses the actual socket peer and belongs on a verified direct edge. In `proxy` mode the socket peer must match `ANALYTICS_GEO_TRUSTED_PEERS`. The edge must strip and overwrite `X-Orbit-Client-IP` and isolate direct access to the Collector. `ANALYTICS_GEO_DATABASE_FILE` points to a local normalized JSON snapshot with `version`, `generatedAt` and `networks`, where each entry has a normalized `cidr`, country and optional region. Unavailable, expired or invalid snapshots leave geography unknown. The Collector skips lookup for events older than five minutes to avoid assigning a retry route’s location. The service stores only country, optional region and provenance. The edge configuration and access logs must be independently verified before geographic activation. A licensed production dataset and its update pipeline are operational prerequisites. No dataset or provider credential is bundled.

## Migration and rollback

Apply additive analytics database migration `009_attribution.sql` before starting an AP04 writer and site configuration worker. Rehearse the migration and index build on a populated isolated copy, measure the writer lock window and verify restore access, database roles, retention, projection and preserved AP01–AP03 facts. Exercise AP04 using an isolated test site with synthetic events before authorizing a publishing or Geo flag. Roll back by disabling the AP04 Publisher and Geo flags and returning consumers to the existing reports. Keep the compatible reader and additive schema until retention has cleared AP04 evidence. Publish, production migration and live acceptance require separate approval.
