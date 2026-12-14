# SEO MCP stored keyword research acceptance

## Delivered capabilities

| Tool | Verified contract |
| --- | --- |
| `seo_keyword_research_results` | Reads retained research from one website and up to eight runs. Returns paginated derived results with market, run and source provenance, observed date, opportunity score, broad intent, trend direction, existing-strategy status, duplicates and cluster suggestions. |
| `seo_keyword_research_recommendations` | Finds new candidates across the same runs, considers user focus and saved strategy, and prioritizes proposed adoptions with explainable reason codes. Allows filtering and sorting without a provider or model request. |
| `seo_keyword_research_adopt_propose` | Takes up to 20 selected candidate references across up to eight runs and creates one owner approval. Retains the legacy single-run input. The owner sees the exact terms and markets in the native inbox. |

The existing history and status tools supply the run IDs and Orbit links.
The analysis reuses Orbit's keyword Opportunity Score and local topic
grouping. Explicit business relevance, intent and priority on saved keywords
take precedence. Existing keyword, stage, status, cluster, tags and landing
page assignments remain in place. Duplicate terms use the normalized
keyword, website and market. New candidates default to the selected stage.
Adoption adds only the approved terms and evidence and performs zero metered
work. It uses the current module, tenant, website and entitlement checks.

## Data rights decision

Reviewed DataForSEO's standard terms and legal FAQ on 14 December 2026.
The FAQ permits in-product derived analytics under the standard terms,
subject to the originating providers' rights. It requires a separate
written agreement for downstream distribution of untransformed or near-raw
datasets, including through MCP. The FAQ states that the standard terms do
not require a separate account per customer. Orbit retains customer-owned
data connections and uses deterministic processing inside Orbit. No
vendor result rows are sent to an external model. [DataForSEO Terms, section 7](https://dataforseo.com/terms-of-service)
· [DataForSEO legal FAQ, sections 3, 6, 8, 10 and 13](https://dataforseo.com/help-center/quick-answers-to-frequently-asked-legal-questions)

MCP exposes derived recommendations, opaque candidate identifiers and run
links. The authenticated Orbit research view remains the place for exact
provider keywords, search volumes, organic difficulty, CPC, paid competition,
original intent labels, provider data dates and monthly series. The native
owner review resolves exact terms while their source remains available.
A deleted, expired, changed or inaccessible source blocks adoption of the
complete batch. The proposal persists candidate references. MCP approval
status and execution receipts expose only identifiers, status and counts.
No raw export or license override is implemented.

## Acceptance checks

| Scenario | Observed result |
| --- | --- |
| Four stored runs with 400 synthetic observations | Offset pagination, filtering, sorting and same-market duplicate handling work with zero outbound requests. |
| Selection without reviewing every candidate | Candidate IDs, inferred business relevance, opportunity, intent and rationale are usable from both MCP read tools. |
| One approval with cross-run candidates | Owner sees exact words and markets. Repeated selections deduplicate. A changed or expired reference stops the complete write, and a duplicate in the library preserves manual fields. |
| Access and isolation | Website, tenant, role, SEO consent and retention restrictions are enforced. The native preview stays out of MCP status and receipts. |
| Native review | Browser verifies a grouped approval, legacy presentation and stale-selection handling in Chromium and WebKit from 320 to 2560 pixels. |

The focused automated suites passed **123 tests in 16 files**, including MCP
conformance, OAuth scope visibility, proposal contract, project isolation,
retention, keyword strategy and approval presentation. The browser case
passed once in Chromium and once in WebKit. OpenAPI generation kept the
existing approval operation contracts. Lint, typecheck, production build,
Compose checks and the secret scan passed.

The implementation is validated in an isolated local checkout with synthetic
stored results. No paid DataForSEO or model requests were made. There is no
schema migration. Production rollout and external client catalog refresh
are separate from this local record.

[Tool usage and scopes](../MCP.md) · [Provider handling](../PROVIDERS.md)
· [Security and retention](../SECURITY.md)
