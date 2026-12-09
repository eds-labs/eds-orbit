# Orbit Studio 04

The release branch starts at `48dc12fd` from `origin/main`, the AP03 production commit. Local development uses a separate worktree, synthetic records, its own PostgreSQL database and isolated Redis contexts.

## Implementation sequence

1. Audit Inventory, CRM and embedded stock. Register only eligible columns, filters, sorts, actions and data adapters. Define the portable layout and preferences schemas with compatibility tests.
2. Reuse Studio revisions and scoped user preferences. Add the central designer, personal column and saved-view controls, and an independent runtime reader.
3. Connect the three native tables. Verify access, project isolation, existing workflows, large data sets, browser behavior and flag-off rendering.

## Repository analysis and risk

Orbit already provides semantic HTML tables and a `ConfigurableTable` in the record workspace. Inventory owns article projection, search, categories, pagination and sorting. CRM owns partner projection and role/status filters. The embedded stock panel reads positions delivered with article detail. These are the data adapters. The table designer edits declarative metadata. Puck remains responsible for compositional Studio layouts.

Table preferences affect the signed-in user and the applicable organization, project and table. Published table configurations affect the project and use the existing Studio permission and revision lifecycle. The two storage paths do not change one another. The owning APIs remain authoritative for row visibility, filtering, sorting and mutations. Prices and other purchasing details are absent from the article list contract and stay with the owning access checks. The stored layout can contain identifiers and approved filter operands. It cannot contain business rows, expressions, query paths or arbitrary renderer code.

The high-risk checks are revision races, tenant isolation, visibility of unauthorized metadata, independent licensed access, invalid filter operands and legacy behavior. The [table catalog](../erp/requirements/orbit-studio-04-table-catalog.md) and [coverage matrix](../erp/requirements/orbit-studio-04-coverage.json) record the actual Inventory and CRM contracts and exceptions.

## Implementation and local acceptance

The AP04 table registry reuses the native record workspace and a specialized
column editor. It has no new table dependency or database migration. The
canonical and VM102 Compose files pass `ORBIT_STUDIO_TABLES` to the runtime with
a default of `false`. A separate preference path retains scope and revision
checks. The article pilot, CRM contact layouts and article detail layouts keep
their own keys and histories. The synthetic table preview uses the same responsive HTML rendering rules.

1. Prepare the isolated test database using `node scripts/test-db-for-worktree.ts`
   with the local configuration. Run `pnpm build`.
2. Set `ORBIT_CONFIG_FILE` to the local runtime config path and run
   `E2E_STUDIO=tables E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar`. The local
   browser runner enables Studio tables and AP03 article detail. It creates
   synthetic accounts and records and disables external writes.
3. Open Inventory articles, then **Customize columns**. Toggle optional columns,
   move, resize and pin columns, then save them personally. Create a saved view,
   set it as the default and reopen the listing. Inspect the category tree and
   confirm its scope remains in the server search and pagination.
4. Open **Edit table layout**, configure a registered filter and sort, and save
   a draft. Publish it. Open the list from a second eligible account to check
   the project layout. Restore the earlier or delivered standard in the version
   dialog. Verify that personal saves leave the project publication untouched.
5. Check the CRM partner directory and article stock-position table. The stock
   panel's existing actions retain their original scope. Re-run the browser
   runner with `E2E_STUDIO=off` to check the native table and article editor.

## Next package

For AP05, reuse the existing article draft and write boundaries for the
quick-edit workspace. Keep its saved layout identity separate from table
columns and the full-record layout. Establish dirty-state behavior and cross-tab
validation before adding more row or bulk operations.

## Performance evidence

The synthetic benchmark calls the native `listArticles` service in an isolated
RLS-scoped PostgreSQL transaction. It seeds unique simple SKU and article names
without stock and media, refreshes statistics after each population and compares
warm samples. Times include PostgreSQL and service processing. They exclude HTTP
and browser time.

| Articles | First page by SKU | Search plus name sort | Page 4 with quality summary |
| ---: | ---: | ---: | ---: |
| 100 | 16 ms | 15 ms | 17 ms |
| 1,000 | 18 ms | 30 ms | 19 ms |
| 10,000 | 50 ms | 136 ms | 50 ms |
| 50,000 | 194 ms | 617 ms | 197 ms |

Across the tested sizes the service returned 25 rows, about 26 KB per result,
with 11, 11 and 15 Prisma operations by scenario, excluding transaction scope
setup. The warm maxima at 50,000 were 197, 626 and 203 ms. The RLS service and
query were reused. The browser requests one article page on initial render.
Resizing persists the preference without fetching or writing article data.
Image cells use the already authorized lazy media delivery path. Virtualization
was deferred because the server pages contain at most 100 records and the tested
reference uses 25.

The local Next shell reference manifest increased from 1,205,073 to 1,220,187
gzip JavaScript bytes when comparing the AP03 and AP04 builds. The designer
entry containing the publication workflow is deferred from that shell and was
8,204 gzip bytes, excluding shared chunks. These are local build measurements.
The benchmark can be repeated with `node --import tsx
scripts/studio-table-benchmark.ts` using the local runtime and test database
configuration. Screenshots and sampled measurements are in
`.runtime/studio04-evidence/`.

## Verification

- The AP03 production commit's [GitHub Acceptance workflow](https://github.com/eds-labs/eds-orbit/actions/runs/48383698303) completed successfully, including all three test shards and the browser/build job.
- Lint, the standalone root and web TypeScript checks, production build, framework validation, ERP catalog validation (598 requirements), and the canonical and VM102 Compose checks passed. There are no database migrations or package changes. The Prisma/schema guard hash remains `ec923f287c3fde1bc374752fc65f64a6937d78ebe95486c1534729acfe8bc9ce`.
- The Studio API integration run passed 12 tests including the existing form-layout cases. It exercised runtime and designer access, optimistic revision conflicts, table publication and restore, private views, legacy preference import, cross-project and cross-organization authorization and rejected input.
- Chromium passed all 15 applicable cases across the tables-on, flags-off, AP01, AP02 and AP03 profiles on the local production build. The tables-on profile verifies native filter, sort, category, detail and partner paths, the separate stock table publication, and personal defaults. It also checks 43 visible columns, horizontal scrolling and both pin directions. The desktop, tablet and phone coverage includes 320, 390, 800, 1,536 and 2,560 px.
- The initial AP04 browser profile reached the correct filter values but a test selector matched both a native filter group and its new nested control. The AP03 outline closed after the selection and screenshot. The checks now scope the filter selector to the intended control and explicitly reopen the AP03 outline before continuing. The corresponding browser profiles passed on rerun.
- One local Chromium sample reached the first rendered article row in 1,002 ms and saved a resized column in 137 ms. The latter triggered one preference write, zero article writes and zero additional article reads. The warm 43-column view rendered in 509 ms. These individual timings include the browser interaction and assertion.
- The complete Vitest sweep on `87832731` collected 825 files using eight independently migrated PostgreSQL and Redis contexts without concurrent Prisma generation. It reported 9,081 passes, nine skipped cases and one failure. The only failing expectation was the missing set of 11 new method/path pairs in the checked-in access matrix. Existing route expectations matched. Independently run Matomo (25), MCP proposals (26) and the agent runner (23) all passed.
- The access matrix now probes a registered table with its flag enabled and retains the prior expectations for every existing route. Its focused rerun passed all seven tests with six role contexts. The same rerun passed all 34 selected tests, including two opt-in Inventory benchmarks and the form and table integrations. Seven optional n8n cases stayed disabled in the default full sweep. The small final display adjustment releases pinned columns on phone-sized screens so the scroll region stays usable. It was checked in the production Chromium profile.
