# AP PACK 02 — Connected Packtisch acceptance

AP PACK 01 and 01.G entered main at `ac6b60c0` through
[PR #238](https://github.com/eds-labs/eds-orbit/pull/238). The owner accepted
the [exact-head native Windows and macOS virtual-print run](https://github.com/eds-labs/eds-orbit/actions/runs/52558178354)
for the canceled hosted macOS PR check. The integration used `[skip cd]`.

## Candidate and scope

The candidate supports the approved preview and confirmed Pick List barcode,
an ERP-owned queue, confirmed position totals, online ordered scan processing,
reconciliation by observation ID, the existing manual shipment flow, and
per-document print status. Refer to the [station contract](../../desktop/packtisch-api.md#ap-pack-02-station-contract)
and the [approved plan and acceptance matrix](https://chatgpt.com/space/page_2c8934197018819188da875fe58e025c).
ERP references are LAG-024, LAG-026, and the desktop scanner portion of LAG-027.

The change uses the current Packtisch entitlement, project and station
bindings, Sales booking contract and WF.08 print executor. The persisted
data model and migrations are unchanged.

## Evidence and remaining checks

Local candidate verification passed on December 29, 2026. It includes the
TypeScript checks, desktop build, four desktop unit tests, ten Chromium and
WebKit browser tests, twelve Rust tests, and the packaged macOS WebView smoke.
Apple Vision decoded both synthetic Pick List PDFs at 150 DPI. The temporary
macOS IPP queue captured both A4 and 100 × 150 mm PDF fixtures and observed one
OS job when an accepted attempt was replayed.

| Scenario | Verification |
| --- | --- |
| Preview and confirmed Pick List | `packtisch-picklist.test.ts` covers both variants and the readable order reference. Validate the rendered Code 128 payload on synthetic output. |
| Queue, direct claim and scan recovery | `connected-station.spec.ts` uses Chromium and WebKit with a controlled native bridge. `packtisch-auth.integration.test.ts` covers station access. |
| Isolated ERP booking and shipment | `sales-shipping-readiness.integration.test.ts` covers the preview code before and after pick confirmation, competing stations, read-only scan receipts, lease fencing, one Sales booking and one handover. |
| Device and operator experience | Desktop renderer checks and packaged native smoke cover the app. Retain Windows and macOS virtual-print evidence and a connected native station run against the isolated ERP test instance before pilot acceptance. |
| Web regression | Run the Packtisch workflow, Web ODS release checks and Orbit Acceptance for the candidate. |

## Risk and rollback

Risk is high because station reads include scoped customer and shipment data,
and the completion path invokes existing ERP side effects. Keep synthetic
fixtures and isolated project and device boundaries during verification.
Disable new assignments first if recovery is needed. Retain existing Pack
leases, ERP receipts and native print journals for operator reconciliation.
A client rollback requires a compatible desktop v1 server. Production
deployment, migration and station activation have separate approvals.
