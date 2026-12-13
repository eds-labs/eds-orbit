# SEO entitlement and external data rights

SEO continues to use its existing installation switch, organization module
entitlement, project activation and effective project role. Research exposes a
separate paid-action OAuth scope in addition to the SEO read, write and
proposal grants. The database is the source of truth for the connected account
and monthly budgets. No global pool of paid credit is registered.

AP01 accepts customer-owned DataForSEO accounts. Review permitted in-product
display and upstream data rights for the intended account before enabling it.
Normalized paid responses are used in the authenticated product. CSV and
external MCP output expose customer strategy and permitted derived insights.
DataForSEO requires a separate agreement for raw feeds, resale or raw MCP
distribution. A future licensing change can attach additional entitlements to
the capability registry in AP04. See [provider terms](PROVIDERS.md).

## AP03

SEO strategy uses the existing SEO entitlement and role policies. Optional
CMS, Work, Marketing and Configured Agents require their own current module
permissions. Deterministic AP03 schedules have a zero provider and model
budget. Model-assisted proposals use the existing configured-agent budget.

## AP04 tiers and limits

A verified organization SEO module grant enables Basic access. An explicit
`seoProfessional: false` selects Basic. Existing signed SEO grants with an
omitted Professional flag preserve the AP01–AP03 capabilities. The explicit
`seoAdvanced: true` feature enables the Advanced capability group, including
its Professional and Basic dependencies. Internal compatibility licensing
contains the three groups and retains the project and actor access checks.
The provider still requires a customer account, direct approvals and configured
monthly budgets.

Basic covers Search Console, technical audits, keyword records and basic
recommendations and reporting. Professional covers research, trends, rank
tracking, competitors, clusters and editorial workflows. Advanced adds backlink
and AI search research, derived strategy candidates, citation/referring-domain
outcomes and retained-evidence automation.

| Signed limit | Enforcement scope |
| --- | --- |
| `seoWebsitesMax` | Active SEO websites per project. |
| `seoKeywordsMax`, `seoTrackedKeywordsMax` | Active records and active tracked keywords across the project's open websites. |
| `seoMinTrackingIntervalHours` | Recurring paid tracking cadence, checked again before transmission. |
| `seoCompetitorsMax` | Active competitors across the project's open websites. |
| `seoProviderMonthlyMicros` | Organization's settled and reserved provider use, checked under the existing organization lock. |
| `seoGeoSamplesPerMonth` | Organization's GEO admissions in a UTC month. Ambiguous submissions retain the admission. |
| `seoRetentionDays` | Upper bound on retained provider evidence. Shorter feature retention remains in effect. |

Numeric limits support zero. Null denotes the issuer's unbounded value where
supported. Budget admission still requires a configured organization and
project ceiling. The longer financial ledger supports receipt and retry
reconciliation after provider evidence has been cleared.
