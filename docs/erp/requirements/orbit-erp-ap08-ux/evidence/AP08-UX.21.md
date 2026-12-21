# AP08-UX.21 Unified Sales workspaces

| Item | Value |
| --- | --- |
| Starting revision | `97d1ae46`, the locally accepted AP08-UX.20 checkpoint on fetched `origin/main@d9d2e7ef` |
| Branch | `codex/orbit-ap08-ux21` |
| Risk / environment | Medium, local. Native UI navigation and an additive project-scoped read projection. Existing Next.js, Fastify, PostgreSQL and Redis. |
| Profile / workflow | Web frontend, supported by backend API and full-stack SaaS rules. Feature workflow. |
| Scope | [Package](../AP08-UX.20-26.md), [baseline contract](../AP08-UX.20-contract.md) and [Studio coverage](../studio-ap08-ux.21-coverage.json) |
| Implementation revision | See the implementation commit in [STATUS.json](../STATUS.json). |
| Next defined part | AP08-UX.22. |

## Baseline and changes

| Requirement | Delivered behavior |
| --- | --- |
| Shared list workspace | Offers, delivery notes and invoices use the same position for search and native filter controls as Orders. Existing Studio filter IDs, exclusions, sorting, pagination, saved views and layout profiles still govern the controls. Counts are taken from the existing result projections and filtered total. The delivery list consists of already-booked records, so a separate invariant booked-status column adds no filtering value. |
| List data | Delivery notes can show and search a Customer column sourced from the frozen anchor order revision, accepted offer or original release. Missing historical data remains unknown. Every join uses workspace and project and existing Sales read access. OpenAPI and client are regenerated for the optional nullable field. Older saved layouts keep their current columns and can opt into Customer. |
| Quick and full record | The four lists use the same shared Quick resize, collapse and maximize controls. Delivery and Invoice references now provide the direct full-record entry already available for Offer and Order. A separate Quick button keeps selection independent. Return restores the active list query and initiator focus. Invoice saved-view changes use the same pending draft guard as query changes. Native offer/order editor and the versioned draft reference remain in place. |
| Header, follow-up, and output | Available follow-up and output actions are labeled native disclosures in Quick and full. Primary placement remains based on the domain action plan. Confirmation uses the shared record header with its archived PDF and revision, and released orders can reach their existing confirmation history from Output. The linked invoice and delivery controls reuse their native destinations. |
| Record sections | Quick and full continue to use existing line, overview, source, revision and dispatch sections where applicable. Issued invoices keep source allocations and separate e-invoice output. Order flow shows stored relations. Broader linked flows and output behavior are assigned to .22–.25 in the package. |
| Studio and authorization | No view or access capability is added. Native header actions and required transitions remain outside editable layout slots. Published Studio forms and personal preferences are resolved with the same project policy. Native standard runtime remains available when the designer is off. |

## Test environment and reproduction

Use the repository worktree DB procedure and a local-only browser fixture. For the scale dataset, seed with `E2E_AP08_MODE=studio`, `E2E_AP08_UX21=1`, `E2E_AP08_ORDER_WORKSPACE=1`, `E2E_AP08_INVOICE_ISSUANCE=1` and `E2E_AP08_OUTPUT=1`. Serve with the same flags and set `E2E_SEED=.runtime/ap08/browser-ux21-user.json`, `PLAYWRIGHT_BASE_URL=http://localhost:4320` and `PLAYWRIGHT_CHANNEL=chrome`. The repository fixture is `scripts/ap08-order-list-fixture.ts`. Bring up Web on port 4320 with its API origin pointed at loopback port 4321. Run `pnpm test:e2e ap08-ux21-workspaces`. For visual baseline capture use the start-revision UI and `E2E_AP08_UX21_PHASE=before`. Use the separate ordinary fixture with the scale flag unset for the existing Sales specs that assume one archived legacy invoice.

The scale dataset contains 126 offers, 126 orders, 126 delivery records and 125 archived invoices. The list captures compare the three requested desktop/mobile widths over the same selected references. All fixtures, archives and mail metadata are synthetic, rendered from the isolated real API and DB. Test dispatch remains local and the fixture disables external writes.

## Verification

Commands and browser traces are retained under the worktree's ignored `.runtime/ap08-ux21` directory. Vitest runs used the two ignored local environment files with `CI=true`, the migrated worktree DB and loopback Redis.

| Check | Result |
| --- | --- |
| Frozen install, Prisma generation, worktree migration and least-privilege grant checks | Exit 0. No new migrations. |
| `pnpm api:generate` | Exit 0. Generated diff adds optional `customerName` to the delivery list in both response declarations and the typed client. |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Exit 0 with the local Node heap set to 8 GiB. |
| Vitest Sales web and Studio, Sales documents and dispatch, delivery/offer/order list integration, EOP36, RLS, Queue and Sales MCP (`sales-regression.log`) | Exit 0. 322 tests in 40 suites. |
| Route Access Matrix (`access.log`) | Exit 0. Seven tests. |
| Shared Quick workspace (`quick-unit.log`) | Exit 0. Five tests after the keyboard focus correction. |
| `pnpm test:e2e ap08-ux21-workspaces ap08-document-output` (`after.log`) | Exit 0. Seven Chromium scenarios. Existing dispatch and PDF checks cover exact artifact bytes and scoped behavior, including seven Quick and detail layout publications, profiles and restore. |
| `pnpm test:e2e ap08-ux21-workspaces` (`workspaces-final.log`) | Exit 0. Four Chromium scenarios verify scale, filters, empty results, server pagination, sort, Quick resize and control states, direct links and focus restoration. |
| Offer lifecycle, published delivery layouts, sidebar and workspace regression (`studio.log`) | Seventeen passed on the first run, one optional Logistics/returns case skipped. Three initial failures were resolved with isolated archive fixtures and the focus changes, then checked by the focused reruns. |
| Invoice allocations, offer work tabs, confirmation and Orders saved views/profile regression (`standard.log`) | Nine passed. This includes offer draft persistence, protected confirmation history navigation and publishing/applying/restoring the Sales, Warehouse and Accounting profiles. The remaining narrow-screen assertion used an exact outer width despite a seven-pixel scrollbar. The recheck measures horizontal overflow instead. |
| Designer entitlement absent (`designer-off.log`) | Exit 0. Five Chromium scenarios cover all four populated lists and the narrow Orders work groups. No Designer entry is shown. The standard delivery Customer column remains visible. |
| Framework, secret, catalog and diff checks | Exit 0. |

Reviewed 12 before/after list pairs and four additional mobile Quick captures. The artifacts at `.runtime/ap08-ux21/index.html` pair the same synthetic entity references at 1440 × 900, 1366 × 768 and 390 × 844. Native and Studio runs check for actual page overflow, matching the root scrollable width to the available viewport without treating scrollbar space as overflow.

## Operations

The delivery list still uses the guarded native route and tenant constraints. Its customer projection returns a name from the authorized frozen source. No payloads, actor scopes, write rules, providers or licensed capabilities are changed by an action disclosure. Focus restoration after collapsing panes or closing order forms is conditional so a subsequent user-focused target keeps its focus.

Rollback consists of reverting the UI, additive API read shape and test changes from this part. The previous client remains compatible with the additive response. No production deployment or release action was performed.
