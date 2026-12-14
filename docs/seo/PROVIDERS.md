# SEO providers

Provider documentation reviewed on 2026-12-13. AP01 added a market-data capability registry alongside the existing Google Search Console provider. AP02 activates the first competitive market-data adapters through that registry. A provider ID and the capabilities implemented for that provider describe code availability. Orbit evaluates the module, project configuration and credential scope separately.

| Capability              | Adapter                | Contract and measurement                                                                                 |
| ----------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Search Performance      | Google Search Console  | Authorized site-level Search Analytics and retained Orbit performance aggregates                         |
| Keyword Research        | DataForSEO Labs Google | Suggestions from one or more keywords and organically ranked keywords for a domain or HTTPS landing page |
| Keyword Metrics         | DataForSEO Labs Google | Bounded lookup for selected keywords and a country/language combination                                  |
| Keyword Trends          | DataForSEO Labs Google | Calendar-month search-volume series included in the keyword observations                                 |
| SERP Analysis           | DataForSEO Google SERP | Search results at a stated engine, market, device and depth                                              |
| Rank Tracking           | DataForSEO Google SERP | Measured ranking match per domain within the declared depth                                              |
| Competitor Intelligence | DataForSEO Labs Google | Market-specific competing domains and estimated overlap                                                  |
| Backlink Intelligence   | AP04                   | Link observations and cursor-based pagination                                                            |
| Organic conversions     | Matomo Marketing adapter | Imported organic visits, entry-page rows and measured site goals with per-day coverage                     |
| AI Search Visibility    | AP04                   | System-specific measurements for a query, market and target domains                                      |

## DataForSEO Labs Google

The adapter uses the credentials issued under **API Access** in the customer's DataForSEO account. The Vault descriptor is project-scoped and managed by the SEO module. The adapter sends one Basic-authenticated JSON POST to a fixed DataForSEO origin. An untrusted domain or landing page is a lookup parameter and Orbit never opens that address. Redirects fail closed, requests time out after 20 seconds, and responses are limited to 8 MiB. A hashed task tag can help correlate usage. Orbit's job and usage ledger own idempotency, billing and retries. The DataForSEO tag is correlation metadata. [Authentication](https://docs.dataforseo.com/v3/auth/)

| Operation                              | Endpoint                                                                                         | Dataset behavior                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Keyword seeds                          | [Keyword Ideas](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live/)       | Related ideas from the provider's product-category dataset                |
| Own or competitor domain, landing page | [Ranked Keywords](https://docs.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live/)   | Keywords indexed for the target in the provider's organic ranking dataset |
| Metrics and trends for selected terms  | [Keyword Overview](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/) | Monthly provider metrics, with unmatched terms omitted                    |

DataForSEO may return more than 60 monthly search-volume records per keyword. Orbit validates the provider series, deduplicates entries by calendar month, and keeps the newest 60 observed months in each keyword observation. Missing monthly values are omitted and measured zeroes are retained. [Keyword Overview](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/)

The pricing version `labs-google-2026-12-13` estimates one task at USD 0.012 plus USD 0.00012 for each permitted item. The maximum item count comes from the requested result limit or the count of distinct submitted terms for Keyword Overview. Clickstream enrichment is disabled. A request permits up to 100 seeds and 100 items through the adapter. Keyword phrases are capped at 80 characters and 10 words. The endpoint docs list 10,000 calls per minute and 30 concurrent live calls as maximums. Account-specific limits and Orbit's budget and rate controls may be stricter. [Pricing](https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api) · [Task limits](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/) · [Provider errors](https://docs.dataforseo.com/v3/appendix/errors/)

The response's reported USD cost is settled when available. Ambiguous submissions and absent cost confirmations require reconciliation using the applicable held estimate. The adapter never automatically resends a POST. Verify prices and account caps before live activation. Provider price changes can make the charged cost exceed a locally calculated estimate, so the operator should configure the account's own cost limit as an independent control. [Cost limit documentation](https://docs.dataforseo.com/v3/appendix/errors/)

Countries and languages come from the provider's published 2026-11-02 market catalog. Orbit uses only its Google entries and checks market support before dispatch. Landing page targets use HTTPS without credentials, query strings, fragments or custom ports. Domain targets use DNS names. Provider data is scoped to the requested market, and every observation records the time of collection and the upstream keyword-metrics timestamp if supplied. [Locations and languages](https://docs.dataforseo.com/v3/dataforseo_labs/locations_and_languages/)

Search volume is an estimate based on provider coverage. The historical series carries only returned monthly values, including measured zero. CPC is USD and ad competition is a paid-search ratio from 0 to 1. Organic difficulty is a separate provider index from 0 to 100. Search intent is a provider classification. Google Ads source values can be revised after initial publication. A local collection timestamp records receipt and the source timestamp records the reported provider update. [Keyword Overview metric definitions and update cycle](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/) · [Keyword Ideas metric definitions](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live/)

### Data rights and retention

The 14 December 2026 review of the provider's FAQ sections 3, 6, 8, 10 and 13
and Terms of Service section 7 confirms the distribution boundary below.
Orbit keeps its customer-owned credentials model. The FAQ states that the
standard terms do not require a separate account per end customer, and the
account holder remains responsible for use. It describes no separate blanket
rule for AI processing. Upstream search provider terms still apply, and sharing
personal data with a third-party model can entail additional GDPR duties.
The research tools use deterministic analysis inside Orbit and send no raw
provider terms or measurement series to any model. They expose decision
signals, opaque references and links to Orbit. [DataForSEO legal FAQ](https://dataforseo.com/help-center/quick-answers-to-frequently-asked-legal-questions)


The provider's published guidance permits in-product derived dashboards and reports under its standard terms, subject to originating-source rights. It requires a separate written agreement for independent raw or near-raw API access or onward distribution, including through MCP or dataset exports. Use customer-owned accounts for AP01 and AP02. Keep raw responses within the adapter and apply Orbit project access and retention to normalized observations. Review intended display, exports, external tool access and any centrally funded credit arrangement before rollout. The applicable terms and upstream rights control the permitted use. [Terms, section 7](https://dataforseo.com/terms-of-service) · [Data use and commercial rights](https://dataforseo.com/help-center/quick-answers-to-frequently-asked-legal-questions)

DataForSEO documents no standard contractual deadline for the customer's own copies, while the DPA and the originating data source can affect retention. Its Labs results are delivered live and its help center says they cannot be retrieved from historical task results. API task data and payloads can be stored by the provider for up to 365 days. Orbit applies its own scoped retention policy and transmits only the seed and market parameters needed for the query. [Provider result availability](https://dataforseo.com/help-center/how-long-do-you-keep-results) · [Privacy Policy](https://dataforseo.com/privacy-policy) · [Provider retention guidance](https://dataforseo.com/help-center/quick-answers-to-frequently-asked-legal-questions)

## AP02 competitive research

AP02 uses the existing project-owned DataForSEO credential and shared spend
ledger. It sends at most one fixed-host request per run and uses the same
no-resend behavior after uncertain transmission. The AP02 price version is
`serp-labs-google-2026-12-13`. Admission, standing authorization, retention and
reconciliation are handled by the shared Orbit research worker.

### Point-in-time Google results

Google Organic Live Advanced returns organic results and named result features.
Orbit records the engine, locale, selected location code, device, requested
depth, deepest observed organic position, contiguous verified depth, number
of pages reported by the provider, vendor observation time when supplied,
and local receipt time.
Desktop and mobile are fixed to Windows and Android respectively so later
measurements use a consistent request context. Orbit resolves domains against
organic positions. Out-of-depth or unobserved positions are null. Own-site rank tracking further narrows the
matches to the configured website host and path. Rich features and paid results never become organic positions. SERP density describes
the sample's organic result count and distinct domain count. The provider does
not supply a classified intent for this live response. [Live Organic Advanced
contract](https://docs.dataforseo.com/v3/serp/google/organic/live/advanced/)

Public national location and search-language catalogs are bundled from
DataForSEO's published snapshots. A maintained subset of published city codes
allows finer location tracking and enforces the selected country. More
provider locations can be added to this catalog without changing a persisted
tracking term. Labs markets use the separate country/language combinations
documented in AP01. [Google SERP locations](https://docs.dataforseo.com/v3/serp/google/locations/) ·
[Google SERP languages](https://docs.dataforseo.com/v3/serp/google/languages/)

Live Organic quotes reserve 2,000 USD micros per requested page of up to ten
organic results, rounded up. Orbit supports a depth of up to 100 and leaves
metered add-ons off. Search operators with price multipliers are rejected
before any transport. Orbit records the whole confirmed amount if the vendor
charges more than quoted and stops subsequent admissions at the affected
price version. [Live Organic pricing](https://dataforseo.com/pricing/google-serp/google-organic-serp-api) ·
[DataForSEO billing parameters](https://dataforseo.com/help-center/serp-api-cost-explained)

### Market-specific Labs evidence

| Mode                 | Endpoint                                                                                               | Evidence                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Discover             | [Competitors Domain](https://docs.dataforseo.com/v3/dataforseo_labs/google/competitors_domain/live/)   | Organic competitor suggestions and covered shared keywords, with full-domain aggregate metrics when supplied.                                          |
| Keywords             | [Ranked Keywords](https://docs.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live/)         | A bounded sample of the selected competitor's organic terms and ranked URLs.                                                                           |
| Pages                | [Relevant Pages](https://docs.dataforseo.com/v3/dataforseo_labs/google/relevant_pages/live/)           | Organic ranking and estimated-traffic metrics for sampled pages of the selected competitor.                                                            |
| Shared and exclusive | [Domain Intersection](https://docs.dataforseo.com/v3/dataforseo_labs/google/domain_intersection/live/) | Shared terms contain paired observations. Exclusive terms are measured in the provider's competitive index through its explicit non-intersection mode. |

The same Labs base and per-returned-item pricing apply. Orbit reserves 12,000
USD micros plus 120 micros for each requested item, with a limit of 100 results.
The requests select organic results and leave clickstream data off. Labs data
is a provider index refreshed periodically and may be incomplete or estimated.
A missing value stays null, and an observed zero stays zero. Competitive gaps
describe the covered sample. Estimated Labs ranks and traffic stay distinct
from tracked Live Organic observations and from Google Search Console averages.
[DataForSEO Labs Google pricing](https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api) ·
[Labs Google overview](https://docs.dataforseo.com/v3/dataforseo_labs/google/overview/)

The provider can receive only the intentional research terms and eligible
domains from Orbit's project record. Provider URLs remain data and are never
fetched by this adapter. Private Search Console query rows never serve as
competitive provider inputs. Local contract tests use synthetic responses and
cover rates, country/city constraints, scope and bounding of rank evidence,
exclusive-gap direction, unsafe URLs and unknown charges.

## Google Search Console

The existing OAuth flow grants read-only access to the authorized Google property. Search Analytics reports the site's clicks, impressions, CTR and average position. Google applies site, user and project quotas as well as a load-based limit. Query-level coverage is partial, including the exclusion of anonymized strings. Google Search Console query rows use Orbit's existing preview and retention controls. Search Console average position is distinct from a point-in-time ranking. Movement of query data to another provider requires review of Google's user-data rules and the authorized data flow. [OAuth authorization](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing) · [Quotas](https://developers.google.com/webmaster-tools/limits) · [Search Analytics](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) · [Query privacy](https://support.google.com/webmasters/answer/17011259) · [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)

## AP03 organic analytics and conversions

The outcome report reads the website’s saved sources after checking current
provider access. Search Console property totals use imported web search data
on Pacific calendar days. A landing-page result uses the top-100 snapshot
saved by the existing authorized SEO import for the exact requested interval.
A missing snapshot or missing URL leaves the page figure unavailable.
The separate SEO import configuration controls when Search Analytics reports run.

Matomo uses non-synthetic organic-search imports for the verified
connector and mapped site. When present, the matching Marketing schedule
sets the site timezone and currency. Organic entry visits come from
returned Matomo landing-page rows. The report shows the number of
days with a successful page import. The provider can return a limited
set of landing pages even on a day with a successful import. Google clicks
and Matomo visits have their own denominators. With no explicit dates,
each source requests its last 28 closed calendar days. With explicit dates,
each source interprets the same inclusive labels in its own reporting timezone.

A project SEO manager can map an existing goal selected for organic
tracking in the approved Marketing configuration. Mappings retain the
connector, site and external goal reference. Registrations, download
clicks, sales, subscriptions, business goals and free tools share that
contract. An optional website URL records the entrypoint associated with
the goal. The provider measures the goal across that site's organic
visits. The visit conversion rate is converted visits divided by all
organic visits on the same eligible days. It is returned as a fraction
between zero and one and requires a complete period with a positive
denominator. Conversion events have a separate count. Goal and visit
imports can be incomplete independently. Date gaps remain explicit.
Attribution is limited to aggregate provider evidence.

Marketing retains control of Matomo imports and grants. Creating a mapping
classifies the existing goal for SEO. Tracking and imports follow the
existing authorization and configuration. The organic analytics provider
registry allows a future source to register its own aggregate reader
independently of the Matomo summary contract.

Configured Marketing Analytics agents can request this evidence through
`marketing_analytics_seo_evidence`. The current sponsor must have
confirmed the active Marketing assignment. Its policy and current owner
rights, the requester's rights, and the configured agent's Marketing and SEO
allowlists govern access. The aggregate response stays in the configured-agent
context and reads retained SEO evidence in place.

## Optional additions

- **Google Ads API** provides keyword ideas and advertising metrics by seed, URL and market. It requires Google OAuth, eligible developer-token access and the relevant Google Ads customer account. Keyword planning has a separate one-request-per-second customer limit. Review permissible use, minimum functionality and API terms before building or offering a standalone SEO-facing integration. [Keyword planning](https://developers.google.com/google-ads/api/docs/keyword-planning/generate-keyword-ideas) · [Quotas](https://developers.google.com/google-ads/api/docs/best-practices/quotas) · [Access and permissible use](https://developers.google.com/google-ads/api/docs/api-policy/access-levels) · [Planning-client requirements](https://developers.google.com/google-ads/api/docs/api-policy/rmf) · [Terms](https://developers.google.com/google-ads/api/docs/api-policy/terms)
- **Google Trends API** currently requires alpha access. It offers regularly aggregated relative search interest across a five-year rolling window. Keep this interest series separate from estimated absolute monthly search volumes. Validate authentication, rate limits, pricing and usage rights once officially available for the intended access. [Google Trends API alpha](https://developers.google.com/search/apis/trends)

## Live acceptance

Local verification uses synthetic HTTP responses. An authorized live acceptance should confirm the target account's current contract, pricing and spend caps, test selected country/language combinations, compare usage costs against the vendor dashboard, and confirm the project connection can be revoked while outstanding usage can still be reconciled.

## AP04 provider decision

DataForSEO extends the connected customer account and the existing USD
research ledger. Backlink calls use one bounded live task for links, referring
domains, history, or a gap against one authorized active competitor. The
Backlinks API rate used by the quote is USD 0.024 per task plus USD 0.000036 per
returned row. Orbit reserves a conservative ceiling using the requested row
bound. Link indexing time, new and lost classifications, vendor rank and
vendor spam estimates retain their provider definitions. The returned scope,
dates and coverage distinguish a bounded sample from reported totals.
[Backlinks overview](https://docs.dataforseo.com/v3/backlinks/overview/)
[Backlinks rates](https://dataforseo.com/pricing/backlinks/backlinks)
[History](https://docs.dataforseo.com/v3/backlinks/history/live/)
[Domain intersection](https://docs.dataforseo.com/v3/backlinks/domain_intersection/live/)

Ahrefs Site Explorer offers backlink, referring-domain, anchor and history
endpoints with its own API units and token. Google Search Console's documented
API lacks the backlink dataset required for this workflow. The initial adapter
uses DataForSEO's consistent task pricing and Orbit's existing connector.
[Ahrefs Site Explorer](https://docs.ahrefs.com/en/api/reference/site-explorer)
[Search Console API index](https://developers.google.com/webmaster-tools/v1/api_reference_index)

| AI search surface | Evidence and support |
| --- | --- |
| Google AI Mode | Supported. Vendor-captured AI Mode response for an explicit question, language and country. [AI Mode endpoint](https://docs.dataforseo.com/v3/serp/google/ai_mode/live/advanced/) |
| Google AI Overviews | Supported. Organic SERP with the optional overlay loaded and parsed as a distinct feature. Only a completed capture can establish that an overview was absent. [Google Organic Advanced](https://docs.dataforseo.com/v3/serp/google/organic/live/advanced/) |
| ChatGPT Search | Supported. Vendor capture of the search surface with web search requested. The initial curated question locales are English in Germany, the United Kingdom and the United States. [ChatGPT scraper endpoint](https://docs.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced/) |
| Perplexity | Listed as unsupported. The documented developer Search and Agent APIs provide API results. The AP04 adapter set has no verified consumer-surface capture. [Perplexity API overview](https://docs.perplexity.ai/docs/getting-started/overview) |
| Microsoft Copilot | Listed as unsupported. Bing's owner-scoped report provides aggregated publisher citation data across selected experiences. [Bing AI Performance](https://www.bing.com/webmasters/help/?topicid=9f8e7d6c) |
| Gemini | Listed as unsupported until a scoped, priced and verified capture adapter is available in Orbit. [DataForSEO scraper overview](https://docs.dataforseo.com/v3/ai_optimization/llm_scraper/overview/) |

Orbit quotes at most USD 0.004 for one supported GEO capture with the
configured request options. Google samples support Germany in German and
English, and the United Kingdom and United States in English. A capture
retains the platform, disclosed model, method, country, language,
timestamp, coverage and comparable cohort. Known absences, incomplete
captures and actual citations are distinct. Model API web search, including
the OpenAI Responses API tool, is a different measurement method from an
observed ChatGPT Search response. [AI Mode pricing](https://dataforseo.com/pricing/google-serp/google-ai-mode-serp-api)
[Organic SERP pricing](https://dataforseo.com/pricing/google-serp/google-organic-serp-api)
[ChatGPT capture pricing](https://dataforseo.com/chatgpt-scraper-api)
[OpenAI Responses web search](https://platform.openai.com/docs/guides/tools-web-search)
