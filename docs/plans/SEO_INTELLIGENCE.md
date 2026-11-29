# SEO Intelligence implementation plan

Baseline `daa0ae1500db9ddf645196127889c681fc672a9b`, fetched from `origin/main`. High risk in an isolated local worktree. The existing Next.js/Fastify/Postgres modular monolith is the fullstack SaaS profile, with data-pipeline and AI-agent controls for worker and tool paths.

## Existing components

- SEO owns site registration, Google OAuth PKCE with read-only scopes, property assignment and bound provider reads. The vault owns secrets. `readSeoReport` composes bounded results for native, assistant and MCP callers, enforces authorization before release and shares the five-minute credential-scoped cache. `SeoWebsite`, `SeoWebsiteProperty` and `SeoOAuthState` use project FORCE RLS.
- The worker dispatches scoped durable jobs from the outbox to BullMQ, reclaims expired leases and retries eligible failures. Module contributions supply job definitions and a scheduler. The existing Redis namespace and provider rate controls bound additional work.
- Marketing owns Matomo connection validation, metric imports, report families and optional analytics contribution. CMS owns sites, actual published revisions and draft approval. Work owns task records and the hand-off capability. Optional contributions and declared contracts keep module activation and permission checks at the owner of each capability.
- ActionRequests bind explicit approval to validated proposals. Agent definitions, capability registration, scoped execution, budgets, notifications and schedules are provided by Orbit. SEO needs no additional inference service.

## Sequence and storage

1. Record external acceptance of the current MCP contract and run the unchanged regression baseline.
2. Add a fresh binding identifier on each changed property assignment. Store project/site/configuration, binding-scoped runs and snapshots, a daily aggregate table, recommendations and report artifacts. Composite website references enforce tenant ownership and cascade on hard deletion. Past binding identifiers remain in old records until retention expires. Old records are inaccessible from a newly bound property. New tables use FORCE RLS and explicit application grants.
3. Queue resumable Search Console imports with bounded windows and a seven-day overlap. Store confirmed finalized aggregate rows, never manufacture absent days, and surface time of query, time of fetch, last sync and observed coverage separately. Avoid persistent keyword data unless explicitly opted in. Use the same report service for saved and live reads. Check current grants on running jobs and historic release, including live property access for saved data originating at Google.
4. Add optional mapped Matomo organic groups, deterministic recommendations, and controlled background audits. The crawler threat model precedes network code. Limit scope to an owner-approved registered site with private-network protections and bounded crawling. Add CMS content and Work proposals through approved operations. Save weekly, monthly and manual summaries with explicit coverage and bounded evidence.
5. Expose existing and additional MCP read/write capabilities and responsive project-scoped UI. Keep existing read grants and add separate mutation consent where supported. Test project isolation, stale grants, reassignment, retention, retries and crawl controls with fixtures and isolated services.

## Migration, release and rollback

The additive migration uses a generated UUID to identify existing assignments. Historical job data requires no backfill. Take an approved pre-migration backup and verify the repository schema hash procedure before production rollout. A code rollback keeps the new tables in place and stops V2 usage. Disable daily sync, crawl authorization and reporting to pause V2 activity while retaining existing live reports. Deletion requires a separate reviewed forward migration and observance of backup expiry. Complete local integration and security review before any separately authorized deployment and refreshed ChatGPT connection acceptance.
