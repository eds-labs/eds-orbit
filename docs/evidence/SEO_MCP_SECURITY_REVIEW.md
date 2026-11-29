# SEO MCP security review

Date: 2026-11-29. Environment: isolated local worktree, synthetic FamilyPlan project.
Risk: high (project-scoped provider data and externally callable agent tools).

This review concerns the SEO MCP extension on `codex/orbit-seo-mcp`. It is not production deployment approval, a live Google account acceptance, or proof of a real ChatGPT/Claude session using the deployed SEO tools.

## Scope and threat model

Reviewed the SEO tool registry, report contract and composition service, existing OAuth and MCP authorization adapter, GSC HTTP/provider adapters, credential-sensitive read cache, Matomo module contribution, and new gateway integration coverage. The existing authentication infrastructure, FORCE RLS schema, vault and project connection model are reused. No migration, credential change or external write is introduced by these read tools.

Threats considered:

- A valid client requests a project, website or property outside its grant or membership.
- A client discovers schemas without SEO consent and tries to execute them.
- Membership, module role, module activation, property binding or connection access changes while a report is cached or in flight.
- Provider-controlled queries, URLs, error bodies or credential values escape through structured output.
- Pagination is reused with different queries, source data or projects.
- Provider requests, result size or retained cache entries grow without bounds.
- Matomo all-traffic measurements are incorrectly represented as organic search clicks or unavailable metrics are replaced with zero.

## Controls reviewed

| Boundary | Evidence / result |
| --- | --- |
| Authentication and explicit consent | Existing OAuth token/grant intersection and `orbit:read` plus `orbit:seo.read`; discovery advertises consent requirements, execution performs scope step-up. All eleven tools are `R0_read`. |
| Tenant and project isolation | MCP resolves current project membership, grant project/module restrictions and module roles. SEO services use scoped transactions and explicit workspace/project filters. Existing RLS matrix already covers SEO tables. |
| Activation and entitlement | SEO system switch, project activation, entitlement and `seo.read` are enforced in the existing gate; external and internal tools share the same services. |
| GSC property ownership | Only active project websites and their assigned provider bindings are used; project-owned account plus central app grant checks remain intact. URL Inspection validates the target against the assigned domain/URL prefix and sends only to the fixed Google endpoint. It never fetches the target website. |
| Cache isolation | Five-minute bounded cache keys include workspace, project, website, provider, binding, credential-sensitive identity, report kind and full query. The service refreshes current actor and validates access before and after provider work, including cache hits. Cache returns are cloned. |
| Rate limits | Existing MCP per-grant/user/client limits and per-project concurrency remain; SEO service adds provider/project limits for internal-agent paths too, with separate inspection limits. Process-local limits require deployment topology consideration before horizontal scaling. |
| Cursor | Query/tenant/project identity and dataset fingerprints are checked. The cursor is a bounded offset, not an authorization mechanism. Changed-query cursors are rejected. |
| Secrets and errors | Provider HTTP errors map to fixed codes; reports do not expose token, client secret, refresh token, raw OAuth error description or encrypted secret fields. Configuration-only integration status is labeled and does not claim token validity. |
| Read-only operation | Search Analytics and URL Inspection use read-only POST operations; sitemap status uses GET. No crawl, publication, task creation, indexing submission, sitemap submission or integration mutation is exposed. OAuth refresh is only existing credential use. |
| Data quality | Ungrouped totals are queried separately from top rows. Comparison misses remain unknown. GSC and Matomo retain separate sources and denominators; no site-wide indexing inventory is claimed. |
| Output bounds | Report rows and sitemap payloads use a 32-KiB page budget; integration bindings and inspection references are bounded. Existing MCP transport enforces a 64-KiB JSON output limit. Matomo summaries are bounded to ten groups per period, with bounded timezone text. |

## Findings and disposition

1. **Stale actor during report composition — corrected.** Initial code reused the caller's original module roles on local report paths and at final return. `readSeoReport` now refreshes `actorScope` before reading and before final release; final website/property binding checks were also added. The lower-level provider/cache service already refreshed the actor around each read.
2. **Failed breakdown retained total metrics in an unavailable envelope — corrected.** Unavailable reports now clear metrics, comparison metrics and rows, preventing a failed report from appearing complete.
3. **Sitemap pagination sized placeholder rows instead of actual sitemap output — corrected.** The report now measures the normalized sitemap payload and bounds text fields and nested contents.
4. **Final provider authorization after comparison/optional-source composition — corrected.** Each provider read returns an internal authorization fingerprint. The report rejects mixed fingerprints and calls `assertSeoReportAccess` before returning successful provider data. This helper rechecks current membership, activation, binding, grants and credential identity without making an external request. The fingerprint is excluded by the public output schema.
5. **Matomo access revoked between comparison periods — corrected.** The final report guard rechecks Marketing access with the registered analytics contribution and replaces both optional summaries with unavailable results when access has been withdrawn.
6. **Combined-source response size — corrected.** Matomo summaries now return at most ten groups per period and bound timezone text to 80 characters; GSC/sitemap output retains its 32-KiB page budget. The gateway's existing 64-KiB JSON cap remains a final fail-closed safeguard.

## Executed verification

The reviewer ran `apps/api/tests/seo-mcp.integration.test.ts` on Node 24.18.0 against this worktree's isolated local database and Redis namespace. The observed run passed **11/11 tests** in **6.76 seconds**. The lead agent subsequently reported the final focused suite passing **66/66 tests across eight files**, including all **14/14 gateway integration cases** and the SEO provider, report and Matomo tests after the final authorization helpers and formatting. The two added composition regressions passed: provider-grant revocation during comparison refuses the complete provider report, and Marketing-role revocation between Matomo periods removes both optional summaries.

The fixture uses real local OAuth consent/token issuance, the MCP HTTP gateway and real project database authorization. Only Google transport responses are synthetic. It covers all eleven tool schemas and unavailable-source calls; valid metrics, comparison, country/device filters, sorting and cursor progression; sitemap and inspection reads; missing scope, foreign project/website, module role and activation denials; cached-result authorization, in-flight module deactivation, expired/revoked credentials, inspection URL boundaries and rate limiting; and existing website listing/native project tool behavior.

Synthetic provider secret markers and the internal authorization fingerprint are asserted absent from responses. The suite never contacts Google or modifies an external account. Test migrations and fixtures are restricted to the isolated local database; no shared test database reset or production mutation was performed.

No unresolved critical security finding was identified in the final code inspection. The final focused test run confirms both added composition-revocation cases. The full repository suite remains separate evidence; its final outcome is recorded in the lead agent's implementation report. Three module-contribution expectation failures were reproduced on the unchanged base revision `bc6bbcbd` and are not claimed as passing.

## Remaining acceptance boundaries

- Real ChatGPT and Claude reconnection/SEO scope consent, deployed tool discovery and FamilyPlan's actual Google Search Console reads remain live acceptance steps.
- Provider-delayed, anonymized or omitted data remains partial; the APIs cannot establish complete site-wide indexing coverage.
- Audit and recommendation tools explicitly report unavailable stored backends rather than starting a new analysis or fabricating stored records.
- Matomo metrics absent from the existing import format remain unavailable; no new tracking or provider import is started.
- No production deployment or push to auto-deploying `main` is authorized by this review. Rollback of this local extension is the isolated code change; no database rollback is required.
