# Matomo synchronization in Orbit

Open a project's **Marketing → Analytics** view. An owner saves the verified Matomo
connection, site ID, timezone, currency and report selection in **Scheduled import**.
Set **Import organic search visits for SEO** to include the mapped organic stream.
Owners can use **Start synchronization** with a saved configuration, including one
whose scheduled import is disabled. Viewing status or coverage requires Marketing
read access and the current project connection.

| Mode | Data requested |
| --- | --- |
| **Missing data only** (`missing`) | Fills outstanding reports in the last 7, 28, 90, 180 or 365 completed days, skipping already observed aggregates and imported detail reports |
| **Refresh the whole range** (`historical`) | Re-reads the chosen number of completed calendar days, including dates already imported |
| **Refresh recent days** (`incremental`) | Re-reads the current day and the previous three days. The optional Google Web Search report refreshes the last seven completed days |

All calendar windows follow the Matomo site's timezone. The first scheduled run for
the saved configuration fills missing reports over 28 completed days. Regular
scheduled refreshes run every 12 hours. One sync can be active per project.
Workers import bounded batches through the existing Matomo connector, normalize
and correct the same daily metric records, and persist progress with each import.
Repeated requests for the same active window reuse that run. Per-host rate limits,
queue retries and version checks apply. Read-only status includes retry state,
counts and a safe error code. A successful provider call can still lack a usable
visit measurement. Coverage always distinguishes this from an explicit zero.
An unavailable optional Google keyword report can leave the run partial while
visits and other reports remain available. The earlier scheduled-import notice
in Marketing approvals links to synchronization status and day coverage.

The existing Marketing trend supports the selected historical window. SEO reads
the same organic measurements for the linked site. SEO's Search Console report
window stays bounded to 90 days. Read consecutive SEO periods to inspect longer
history. Available history depends on Matomo's retained archives and the site's
allowed reports. A complete-day count describes visits, while other metrics may
still have provider or report limits.

## MCP tools

Use the existing Orbit Marketing tool surface and the applicable project consent.

| Tool | Input | Result |
| --- | --- | --- |
| `matomo_sync_request` | `projectId`, `idempotencyKey`, optional `mode` (default `missing`) and `days` (default 28) | Exact Orbit approval request. The approval checks the saved connection and configuration again, then returns the queued run. Requires project owner permission, `orbit:propose` and the existing MCP proposal switches. |
| `matomo_sync_status` | `projectId` | Latest run for the configured site, progress, fixed error code and last successful synchronization. |
| `matomo_data_coverage` | `projectId`, optional `days` (default 28) | The reporting window plus imported and missing dates for all visits and the enabled organic segment. |

The read tools use `orbit:read`, current project membership and Marketing read
access. They read stored records without calling Matomo or queuing a job. The
approval process uses relative windows and the site's calendar when approved.

## Acceptance and rollback

Use the FamilyPlan site ID 2 fixture with two measured organic days out of 28.
Queue a missing-only backfill and check the same window in coverage, Marketing
and SEO. A recorded zero belongs to coverage, and an omitted count remains
missing. Repeat the check against the live site only after authorized deployment
and an owner-authorized import. No database migration is required. Before a code
rollback, allow queued Matomo syncs to finish or pause their project. Earlier Orbit
versions can still read imported measurements.

## Verification

An isolated PostgreSQL and mocked Matomo fixture for FamilyPlan site 2 started
with 2 of 28 measured organic days. After an owner-approved missing-only sync,
the same SEO read showed 28 of 28 and the Marketing trend returned 28 daily visit
rows. A provider rate limit left the run in retry state before it resumed.
Re-importing an omitted visit count left the day missing, while an explicit zero
restored coverage. The fixture also checks a connector change between request and execution,
deduplication, project isolation and the preserved 12-hour schedule.

The focused regression passed 88 tests in nine files, including the reviewed
HTTP access matrix, SEO gateway, worker dispatch and Matomo connector. A Chromium
check exercised the 365-day request, the queued state and narrow layouts using
synthetic data. OpenAPI and the client were regenerated.

### Organic conversion rates per goal

The project owner can bind individual Matomo goal IDs and display names to the
scheduled site's organic search stream, with a first tracking date. Incremental
refreshes include today and the previous three site days, starting at that date.
Each goal uses its own Goals.get report with idGoal and referrerType==search.
A missing-only sync checks each ID independently. Retrying or reimporting a
day uses the same measurement identity. Disabling the organic stream pauses
these reports. The overall SEO goal stays separate.

Marketing → Analytics shows converted visits for each goal divided by search
visits from VisitsSummary.get over the same site days, including the current
partial day. Counts cover paired days only. A complete period with visits and
no converted visits shows 0%. Missing measurements or a zero denominator
show an unavailable rate. Goal counts overlap and must not be added together.
