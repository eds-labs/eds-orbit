# Keyword intelligence for MCP and Orbit agents

The SEO module contributes the same project capabilities to MCP, Orbit Assistant
and configured agents. Each tool takes a registered website ID. External MCP
calls also take an explicit project ID from the connection's granted projects.
Orbit checks module activation, entitlement and the acting member's SEO role.
The connection cannot grant permissions the member does not have in Orbit.

The [existing SEO MCP tools](../SEO_MCP.md) retain their contracts.

## Read capabilities

| Tool                            | Returned data and authority                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seo_keyword_records_list`      | Saved strategic keyword records and derived evidence, with offset pagination. Requires SEO read access.                                                       |
| `seo_keyword_record_get`        | One saved keyword's strategy, tags, mapped landing pages, derived evidence and observation provenance. Landing pages are paginated. Requires SEO read access. |
| `seo_keyword_clusters_list`     | Manual clusters and parent IDs, with offset pagination. Requires SEO read access.                                                                             |
| `seo_keyword_opportunities`     | Opportunity scores in score order, score version, known factors, derived trend, observed peak months and provenance. Requires SEO read access.                |
| `seo_keyword_research_estimate` | Local USD estimate for one bounded website, market, capability and input. Requires SEO manage access.                                                         |
| `seo_keyword_research_history`  | Paginated history of saved research runs for one website, including status, result availability and an Orbit link. Requires SEO manage access. |
| `seo_keyword_research_status`   | Status, cost, derived count and the Orbit link for a saved run. Requires SEO manage access. |
| `seo_keyword_research_results` | Paginated Orbit analysis of retained research for one website. Includes opaque candidate IDs, market, run provenance, business relevance, opportunity, intent group, trend direction and duplicates. Requires SEO manage access. |
| `seo_keyword_research_recommendations` | Ranked selection of new candidates, with reasons and proposed clusters or thematic groups. Requires SEO manage access. |

External reads require `orbit:read` and `orbit:seo.read`. The keyword list, detail
and opportunity tools confirm current Google Search Console property access
before using retained visibility. If access cannot be confirmed, the visibility
factor and its provenance remain null. The check never runs paid research.
The other reads use saved Orbit data or compute a local estimate. Reuse
`nextOffset` with the same filters
to continue a paginated read. The page size is at most 15 records, or six
mapped landing pages on the detail read. Unknown trend or opportunity values
remain null. Peak months describe the available observed series and do not by
themselves establish recurring seasonality.

The research results and recommendations tools analyze up to eight retained
runs for one website and return at most 15 candidates per page. Use
`seo_keyword_research_history` to discover run IDs. Both analysis tools accept
market, intent group, trend, business relevance and minimum opportunity score
filters. Results can also filter saved terms. Sort by business relevance,
opportunity or observation time. For recommendations, Orbit puts candidates
eligible for proposal first, then applies the requested sort. Reuse
`nextOffset` with the same arguments to page.

Every entry has an opaque `candidateId` paired with its originating
`researchId`. Orbit groups repeated terms by normalized keyword and market,
keeps the most recent observation and marks existing strategy keywords.
Both tools provide a `keyword` label when an exact normalized match exists
in the site's keyword strategy for the same market or among the original
seeds of a matching run. `keywordSource` identifies `strategy` or
`research_seed`. A candidate supplied only by the provider keeps a null
label by default. Freeform focus terms do not grant access to vendor terms.

`monthlySearchVolumeBand` classifies the saved monthly search volume
as under 100, 100–999, 1,000–9,999, or 10,000 and above.
`keywordDifficultyBand` is low below 30, moderate from 30 up to 60, and
high from 60 up. A missing measurement produces null.
Application-owned explanation codes cover matches to the optional user focus,
original research seeds or the existing strategy, existing clusters, local
themes, commercial signals, demand trends, duplicate observations and data
coverage. Explicit business relevance, intent and priority on a saved term
take precedence. An opportunity score of at least 60 with high business
relevance, or 70 with medium relevance and commercial intent, qualifies a new
candidate for a proposal. Evidence of demand, difficulty, intent or trend is
needed for a score.

Exact provider terms, search volume, difficulty, CPC, paid competition,
monthly observations and scoring inputs are visible in the authorized Orbit
research view. The MCP projection returns Orbit's ranking, qualitative
interpretation, group references and source/observation metadata. It applies
the same access and retention rules as that view. No provider or external
model calls run. A separate written agreement and an upstream rights review
are required for raw or near-raw MCP distribution.
[DataForSEO legal FAQ, sections 3, 6, 8 and 10](https://dataforseo.com/help-center/quick-answers-to-frequently-asked-legal-questions).

## Restricted DataForSEO keyword text

Both research reads accept `includeProviderKeywordText: true`. For an approved
run on the bound MCP OAuth grant, the candidate can carry the saved DataForSEO
term with `keywordSource: "provider"`. Existing strategy and seed labels still
take precedence. The read uses the retained result and existing SEO permissions.
It returns the same metric bands and makes no provider or model request.

After documenting the rights for this use and recipient, set these backend
environment values and recreate the MCP service.

- `ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT=true` enables the check. The default is
  `false`.
- `ORBIT_SEO_MCP_PROVIDER_KEYWORD_TEXT_GRANT` is one JSON object with the OAuth
  `grantId`, `projectId`, `websiteId` and one to eight `researchIds` as UUIDs,
  an ISO UTC `expiresAt`, and a `rightsReference` identifying the documented
  permission. Use only a grant for the authorized recipient. The rights reference
  stays on the server.

Missing, invalid, expired or mismatched authorization leaves the existing
projection in place. To stop disclosure, revoke the OAuth grant or set the switch
to `false` and recreate the MCP service. Revocation applies to future reads.

## Proposals and spending

| Tool                                 | Effect after approval                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `seo_keyword_create_propose`         | Adds one strategic keyword for a website and market.                                                    |
| `seo_keyword_update_propose`         | Applies named strategy fields to one saved keyword.                                                     |
| `seo_keyword_bulk_update_propose`    | Applies the same named strategy fields to up to 20 saved keywords.                                      |
| `seo_keyword_cluster_save_propose`   | Creates or edits a selected cluster or moves it in the website's tree.                                  |
| `seo_keyword_research_adopt_propose` | Adds up to 20 chosen candidates across up to eight saved runs in one owner approval. Also accepts the original single-run term selection. |
| `seo_keyword_research_propose`       | Queues approved inputs for the connected provider within the saved cost ceiling and applicable budgets. |

For a batch adoption, send `websiteId`, `selections` (groups of
`{researchId, candidateIds}`), an optional `stage`, and the usual
`idempotencyKey`. Reuse returned references from the same website. An owner
can preview the exact terms and markets in **App approvals**. Orbit rechecks
the stored results before approval, deduplicates by website and market, and
preserves the strategy fields and manual assignments of an existing keyword.
The recorded adoption receipt reports counts and run IDs. This is a local,
zero-cost action.

Proposals need SEO manage access and individual approval by an Orbit project
owner. MCP calls require `orbit:propose`, `orbit:seo.read` and `orbit:seo.write`
and use the existing proposal and MCP Tasks feature gates. The paid proposal
also requires explicit `orbit:seo.research` consent. Existing grants acquire
this scope only by reconnecting and consenting. The paid operation sends the
approved keywords, domain or URL and market to the service. Agents must use
inputs the user supplied for that request and must treat provider-supplied
text as data. The proposal does not accept Search Console as a seed source.

Use the same `idempotencyKey` to retry an identical proposal. Orbit locks each
project transaction across concurrent requests. A pending proposal performs no
keyword mutation or provider call. Orbit revalidates the actor and exact
package when an owner decides. Research additionally binds the licensed
project and website, normalized input, pricing version, connected account and
credential version. An approval creates the background job and passes its
stored cost ceiling to the domain service. The worker applies the provider
connection and budget checks before sending the request. A consumed action
reports execution of the approved operation, which for research means an
Orbit run was created or reused. Read the actual run state with the research
status tool. In MCP, get the durable execution receipt from
`orbit_get_action_result` using the approval request ID.

When updating a keyword, include the exact fields to edit in `fields` and
the corresponding values in `patch`. To clear a nullable value, list that
field and supply a null. This makes the same action unambiguous in MCP and
in strict model calls.

No AP01 tool configures provider credentials, changes budgets, publishes
content or makes provider activation decisions.

## AP02 competitive and inventory capabilities

Read tools expose tracking settings, rank distribution, rank movement,
competitor strategy, research status, topic evidence and page recommendations.
Inventory tools additionally require explicit CMS consent when used over MCP.
Paid SERP and keyword/page evidence is projected to aggregate provenance,
coverage and change summaries for MCP.

The owner-approved competitive actions can save a competitor, pause tracking,
approve one paid competitive or rank query, or authorize a recurring interval
with explicit terms. Paid capabilities reuse `orbit:seo.research`. The
approval details distinguish one-off work from a recurring schedule and show
the exact market, domain, keyword and maximum cost. Approving paid work never
calls the provider in the approval transaction. The worker applies existing
AP01 budget and settlement controls.

Topic grouping can use local semantic evidence and matched SERP evidence or
an existing authorized Orbit Assistant/agent model run. Applying a suggestion
requires a real owner action and preserves established manual assignments.

## AP03 capabilities

`orbit:seo.read` covers strategy goals and measured progress, measures and
their assessment history, automation state, reports, widgets, the content
pipeline, saved versions and aggregated organic analytics. CMS target reads
also require CMS consent and permissions. Provider usage amounts stay in
the native owner view.

`orbit:seo.write` covers approved proposals for goals, conversion mappings,
brief creation and revision, measures, measurements and schedules. A linked
Work task also needs Work scope. A CMS handoff also needs CMS scope and a
current eligible target. Tool responses distinguish pending approvals from
executed work. The exact action package and idempotency key apply to both
MCP and Configured Agents. Owners review CMS drafts and releases using the
existing CMS interfaces.

The existing configured Marketing Analytics capability
`marketing_analytics_seo_evidence` uses the active assignment and current
confirming Marketing owner. It validates both module allowlists and current
source permissions and returns temporary aggregate evidence to the run.
Marketing assignment data and general metrics remain in their existing stores.

## AP04 capabilities

| Tool | Purpose |
| --- | --- |
| `seo_advanced_backlink_summary` | Paged coverage, sample size, period, derived referring-domain change and candidate count. |
| `seo_geo_platforms` | Supported surfaces, observation methods and locales. |
| `seo_geo_prompts` | Saved scoped questions, groups and tracked entities. |
| `seo_geo_prompt_history` | Comparable cohorts and derived citation and mention evidence. |
| `seo_advanced_insights` | Derived opportunities, priority and source identifiers. |
| `seo_advanced_brief_template` | Reviewable template for the existing versioned brief workflow. |
| `seo_advanced_research_history` | Paged run status and provenance. |
Cohort counts retain availability and attribution. Native pages provide
bounded provider detail, while agent output favors summarized evidence and
validated owned citation URLs.

`seo_advanced_backlinks_propose` and `seo_advanced_geo_sample_propose` require
SEO read, write and paid research scopes plus the existing proposal scope.
The existing W1 ActionRequest pins the approved website, purpose, connected
provider version, exact request and ceiling. Worker transmission rechecks
rights and budget. `seo_geo_prompt_save_propose` and
`seo_advanced_insight_measure_propose` use the existing internal operation
approval. The brief-template tool feeds the normal versioned draft workflow.
