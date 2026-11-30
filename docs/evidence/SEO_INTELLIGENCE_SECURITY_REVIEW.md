# SEO Intelligence security review

## Technical audit threat model

**Risk and environment:** High, isolated local worktree. Backend API is the primary profile. Data Pipeline rules cover background execution, bounded collection and persistence. This design review precedes crawler implementation.

The trust boundary starts at a registered website, its exact owner approval and the current project authorization. Crawl requests, redirects, DNS answers, robots rules, HTML, XML and structured data all cross that boundary. Protected assets include Orbit services and credentials, cloud metadata, private networks, other tenants' data, website owners' capacity and the integrity of saved audit findings.

| Threat | Required control | Verification |
| --- | --- | --- |
| Unapproved work or a revoked actor continues a crawl | The job entry point accepts only the exact current owner-approved registration. Recheck current actor, project, entitlement, module access and registration before execution, on progress and before releasing results. Reading a saved audit never schedules work. | Worker authorization and saved-report integration tests belong to the job and MCP integration. |
| Requests reach a different origin, subdomain or path | Limit requests to the registered origin and path prefix. The origin's robots file is the only path exception. Ignore credentials, query URLs, external hosts and unapproved ports. Re-evaluate every redirect and every discovered URL, including sitemap entries. | Isolated fixture checks origin/path checks, off-origin redirects and denied path handling. |
| DNS changes between validation and use | Reuse the shared public-address DNS resolver. Reject any returned nonpublic address. Connect using the selected vetted address without another DNS lookup. Preserve the original Host and TLS validation. Reject Orbit's configured infrastructure hosts and special-use local/metadata hostnames before DNS. | Synthetic mixed public/private DNS answers and a transport fixture verify rejection and pinning. |
| Input exhausts network, memory or CPU | Bound pages, discovery documents, depth, redirects, candidates, findings, URL size, response bytes, timeout, total requests and job duration. Fetch sequentially. Reject compressed content and process only bounded text. Follow robots rules before each target fetch. Fail closed when robots cannot be read, except an explicit missing file. | Fixtures exercise budget, oversized response, timeout, disallowed URLs, invalid robots and completion with partial coverage. |
| Untrusted markup executes, makes subrequests or alters agent authority | Parse with no browser, scripts, rendering, networked schema checks, external entities or arbitrary XML recursion. Record structured counts, states and bounded URL evidence. Never store page bodies, headers, cookies, credentials or arbitrary external instructions. | HTML and XML fixtures verify inert metadata extraction and rejection of unsafe or malformed sitemap structure. |
| Findings imply Google coverage or conclusions beyond inspected pages | Label crawler observations with their own source. Persist exact request coverage and exclusion reasons. A broken link is diagnosed only after that target returns a matching HTTP response. | Fixture assertions distinguish observed failures, skipped URLs, crawl caps and redirect limitations. |

The worker may access the public websites within its recorded approval. A registered HTTP origin has no transport confidentiality and receives an HTTPS finding. The approved origin and its paths remain bounded even if links, sitemaps or redirects advertise a wider site. JavaScript-rendered metadata and uncrawled pages remain outside coverage. Public network policy and an independent worker egress policy can add deployment-level protection. The crawler sends a fixed public user agent and uses neither cookies nor provider credentials.

### Rollback and acceptance

Stop scheduling audit jobs and cancel queued jobs before reverting the worker and routes. Keep historical records until the normal retention policy or a separately approved cleanup applies. Existing SEO reads and the deployed crawler's authorization remain distinct acceptance steps. Run all crawl tests with synthetic request fixtures and avoid production targets.

### Local crawl controls and coverage

The SEO engine uses the shared Knowledge DNS resolver and robots matcher. Its HTTP transport records status and selected technical response fields, pins an approved address for each hop, requires valid TLS certificates on HTTPS, and caps headers at 16 KiB and bodies at 512,000 bytes. It sends requests sequentially, stops on HTTP 429, and caps each request at six seconds. The run cap is 90 seconds and 120 requests. A maximum of six sitemap documents and four redirect hops per target apply across configurable page and depth limits. The origin's robots file and validated redirects to an in-scope robots file are handled before page and sitemap requests.

Checked URLs count page candidates for which the crawler received a final HTTP response. Requests count attempts, including robots, sitemaps and redirects. The limits can exclude targets even on an accessible site. Findings carry a crawl source marker and bounded URL, status or count evidence. The XML reader covers the bounded UTF-8 sitemap and sitemap-index grammar, with no external schema processing. Structured-data checks cover JSON-LD shape. HTTPS outside the registered origin, scripts, query URLs, other subdomains, full structured-data validation and uncrawled pages are outside this audit's coverage.

Fixture tests cover address-family validation, mixed DNS answers, address pinning, TLS configuration, abort before connecting, response size, URL and redirect scope, crawl depth, page cap, robots handling, observed link failures, HTTP rate limits and inert HTML/XML parsing. No public network requests are made by these tests. Job authorization, result visibility, operational egress and external MCP acceptance require their own verification evidence.

## Storage, integrations and delegated actions

| Boundary | Control and local verification |
| --- | --- |
| Current module and project membership | The native routes, MCP/agent registry and saved-data services use the existing SEO access gate. A worker uses the current membership of the requesting owner or saved scheduler sponsor. The documented synthetic tests verify the denied project, module and provider paths. |
| Property reassignment | Bindings carry a distinct revision UUID. Unchanged assignment is idempotent. Rebinding or unbinding invalidates old live cache identity and prevents release of prior stored data. Past runs and rows retain the old revision and are removed by retention. |
| Provider access | A stored report confirms the active property using the fixed provider listing endpoint and rechecks local credential identity. If property access cannot be verified, the historical evidence is withheld. Compare and cache composition retain the existing final-release check. |
| Tenant boundaries | New tables enforce project FORCE RLS and use composite workspace/project/website foreign keys with cascading deletion. Application grants cover only the required tables. Both the access and RLS matrices are kept as acceptance gates. |
| Persisted queries | Save settings default to no query storage. Opt-out purges dedicated query snapshots, report keywords and derived keyword recommendations. Current retention and source access are checked when reading these paths. URL observations remain bounded and external strings are treated as data. |
| Optional sources | Matomo mapping validates project, connector, site and current credential use. CMS requires a current matching published site. Work task links are masked when Work is unavailable to the reader. Optional CMS and Work proposals reuse their own action and role gates. |
| Queue concurrency | The project transaction lock serializes run creation, a binding-scoped idempotency key prevents duplicates and the BullMQ/worker lease owns execution. An attempt fence rejects stale progress or result writes. The attempt deadline leaves one minute within the existing maximum worker lease. Redis budgets charge each provider and property with a conservative request cost. |
| Proposals | Distinct MCP consent requires read, SEO write and proposal scope. The current proposal configuration and exact Orbit approval are required. Approval context includes the property and website configuration. Existing grants are unaffected. The stored crawl is permitted only if the registered URL fits the active property. |
| Output and disclosure | Reports page saved evidence by a byte budget, use safe failure codes and omit provider credentials. Reports that include Matomo remove it when source access or mapping changes. No external publishing or Google write scope is added. |

Production egress verification, workload review, schema approval and external
ChatGPT acceptance are rollout gates. The local dependency audit reported
six low and twelve moderate findings and no high or critical result at the
requested threshold. The secret scan was the repository's pattern-based check.

## 2026-11-30 regression review

The review covered the mounted MCP gateway, exact provider and Matomo
bindings, saved evidence, the approval-to-worker path and the bounded crawler.
A persisted fallback retains the final fingerprint check when live data
was attempted. Stored reads compare the exact binding revision before delivery.
The last Matomo access check also redacts receipts and schedule diagnostics in
unavailable results if their authorization changes during composition.
Recommendation rows and saved keyword snapshots commit with the successful
run after the final access check. Resumed imports use the current retention
cutoff at each write.

Focused tests cover revoked Marketing access, replaced provider binding
revisions, permission loss before job execution, known-rejected OAuth,
cross-project gateway access, denied proposal grants and remaining within
owner-approved crawl scope. The inspection and audit fixtures exercise
limited redirects, static parsers and bounded failure reporting. Provider
errors remain fixed codes and imported receipts contain no credentials or
individual search queries. See the [regression report](SEO_MCP_REGRESSION.md).
