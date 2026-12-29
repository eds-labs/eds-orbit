# AP02.8 — Partner record and source-module history

The current local status is `partial`. The partner record projects native Sales, Finance, Logistics and Contracts history and explicitly linked Support tickets. CRM owns the company–partner relationship. Each source authorizes its own read and retains ownership of its records. The typed CRM notes use additive migrations on the same partner identity. Existing source history needs no backfill.

## Sales history

- [`GET /api/projects/:projectId/finance/sales/partners/:id/history`](../../../apps/api/src/modules/sales/routes.ts) uses `FinanceCounterparty.id` as the partner key. It requires the existing Sales read permission, effective project/organization activation, membership and entitlement. The `finance` URL prefix follows the existing Sales routes and uses the Sales guard. CRM management and Finance ledger permissions are independent.
- [CRM reverse identity lookup](../../../apps/api/src/modules/crm/contract.ts) selects only the associated company ID in the caller's workspace and project. A partner without a matching company and a foreign partner both yield a 404 through the same query.
- [Sales history projection](../../../apps/api/src/modules/sales/partner-history.ts) returns `{items, next}` for one document kind or the authorized mixed view. Pages contain at most 100 records, ordered by creation time and stable ID, with a document-kind tie-breaker in the mixed view. The optional Commerce filters apply to order rows before pagination. Responses use `Cache-Control: private, no-store`.
- The [CRM customer record panel](../../../apps/web/src/modules/crm/partner-sales-history.tsx) loads the authorized source on expansion. It uses localized available, empty and unavailable states and cursor paging. Offers, orders, delivery notes and issued invoices open their exact native records. Issued invoices use the existing protected Sales PDF route.

## Finance history

[`GET /api/projects/:projectId/finance/partners/:id/history`](../../../apps/api/src/modules/finance/routes.ts) uses the existing sensitive `finance.read` permission, effective organization and project activation, membership and entitlement. It looks up the partner's canonical `FinanceCounterparty.id` inside the current project and workspace. A blocked partner retains admitted history. The source route can serve a Finance-authorized member even when CRM or Sales is disabled, without exposing other CRM records. Responses are private and non-cacheable.

The [Finance projection](../../../apps/api/src/modules/finance/partner-history.ts) pages one view at a time: `open_item`, `document` or `payment`. An optional inclusive `from`/`through` period applies to the invoice issue date or the payment date. The server orders by that date and stable row ID, with a matching cursor and a maximum of 100 rows. `asOf` is the UTC response timestamp. Open amounts reflect the current native ledger state, including live allocations, applied credit notes and voids. The date range changes which documents or allocations appear. It does not reconstruct a past balance. A void or unposted legacy document has no open amount in the projection. Open balances remain separate by document and native currency.

A payment row represents its exact allocation to a proven partner invoice. Voided allocations remain visible as history and settle no balance. The response omits payment-level totals, payment references, bank and account IDs, source file IDs, line text, and unrelated partner data. Invoices and credited-invoice references use the existing protected Finance invoice view. The [CRM panel](../../../apps/web/src/modules/crm/partner-finance-history.tsx) is available in the business partner workspace and linked customer record. It shows unavailable access independently from an authorized empty result.

## Posted partner turnover

[`GET /api/projects/:projectId/finance/partners/:id/turnover`](../../../apps/api/src/modules/finance/routes.ts) uses the same sensitive `finance.read` permission, activation and entitlement as the Finance history. It verifies the partner in the current workspace and project before reading. Responses use `private, no-store`. The two required dates `from` and `through` bound an inclusive Finance booking period. Replies include the selected dates, a UTC observation time and one row per currency with eligible activity.

The [turnover query](../../../apps/api/src/modules/finance/partner-turnover.ts) reads the net amount before tax from a native receivable document with its own matching posted Finance journal entry. Invoices and revenue receipts count as sales. Linked and standalone credit notes count as deductions. A void uses the opposite sign of the original document on the date of the linked posted reversal. Reversing a credit adds its net amount back. A January invoice of 100 and its February cancellation therefore give January +100, February −100 and both months together 0. Reporting by booking date preserves the actual correction period even when the document now has a void status.

The result uses exact integer micros in each document currency. For each row, **net turnover = sales − credits + signed reversals**. A currency with activity that offsets to zero remains visible. An authorized period without eligible activity returns an empty list. Payment allocations, supplier payables, documents without an authoritative Finance posting and Sales snapshots outside a Finance handoff contribute no event. A Sales handoff contributes through its native Finance document once. This defines posted net document turnover, while broader account analytics and unposted Sales activity have separate source contracts.

The shared [CRM Finance panel](../../../apps/web/src/modules/crm/partner-finance-history.tsx) shows the overview in both partner entry points. It defaults to the current year in the project's time zone and applies explicit dates separately from the other history tabs. Amounts show their native currency with the sales, credits, signed correction and net amounts.

## Logistics history

The two [Logistics routes](../../../apps/api/src/modules/logistics/routes.ts) under `/api/projects/:projectId/finance/shipping/partners/:id/history` use the existing sensitive `logistics.read` permission, membership, activation and entitlement. The list and the detail at `/:recordId` have independent authorization and return `Cache-Control: private, no-store`. The [existing CRM identity contract](../../../apps/api/src/modules/crm/contract.ts) resolves the company's canonical partner link within the current workspace and project, including blocked partner records. A Logistics read does not require Finance, Sales or CRM module activation. A partner without a linked company has no Logistics projection.

The [source projection](../../../apps/api/src/modules/logistics/partner-history.ts) lists one kind at a time: outbound shipments or return cases. The scope and kind apply before ordering and paging by `createdAt` and row ID. Pages have a maximum of 100 rows. Inbound parcels appear through their return case instead of a second shipment entry. Detail checks the same partner and kind. It verifies the original outbound shipment and the inbound return shipment's company, delivery and origin link before including related information. The timeline returns up to 25 latest native events in deterministic order. Missing or inconsistent relations do not expose another partner's shipment or tracking.

The [CRM Logistics panel](../../../apps/web/src/modules/crm/partner-logistics-history.tsx) shares the source between the customer records page and the quick and full partner workspaces. The [native Logistics detail view](../../../apps/web/src/modules/logistics/partner-history-detail.tsx) opens an exact record and can follow a verified original shipment. Both show safe reference, state and timestamps. Tracking numbers, address and parcel snapshots, reasons, messages, file identifiers, amounts and carrier credentials stay outside this projection. No booking, provider lookup, inventory posting or label download runs from these read routes.

## Contracts history

[`GET /api/projects/:projectId/finance/contracts/partners/:id/history`](../../../apps/api/src/modules/contracts/routes.ts) uses sensitive `contracts.read`, current membership, activation and entitlement. It resolves the partner's CRM company in the current workspace and project, including a blocked partner. The [Contracts projection](../../../apps/api/src/modules/contracts/partner-history.ts) applies the native contract reader list before keyset pagination. It returns only the native ID, title, supplier or customer kind, creation time, and active revision number and due date when ownership of that revision is proven. The maximum page size is 100. A revision belonging to another contract is not resolved through the active pointer.

The existing [native detail](../../../apps/api/src/modules/contracts/routes.ts) independently rechecks Contracts and the exact record's reader list. List and detail respond with `Cache-Control: private, no-store`. The detail retains its own contract and revision scope. Partner list results contain no wording, reader identity, revision body or attachment reference.

## Support tickets

[Support-owned routes](../../../apps/api/src/modules/support/routes.ts) under `/api/projects/:projectId/support/partners/:id` verify native Support entitlement, activation and the current member's permissions, then independently verify access to the exact CRM partner. The [Support projection](../../../apps/api/src/modules/support/partner-history.ts) only includes a live ticket whose explicit operator link points to the partner in the same workspace and project. The joined and filtered set is paged by ticket creation time and stable ID. A page contains up to 100 ticket references, status, timestamps and opaque link IDs.

| Operation | Scope and effect |
| --- | --- |
| `GET /history` | Native Support ticket read plus current CRM partner read. A closed or merged source remains historical if explicitly linked. |
| `POST /tickets` | Support ticket assignment rights plus current CRM write. The operator enters an exact project ticket number. The same ticket and partner replay the existing link. A second partner for the same ticket receives a generic conflict. |
| `DELETE /tickets/:linkId` | The same independent write rights and exact active link ID. It releases that association and retains the native ticket. A stale ID cannot remove its replacement. |

The native [ObjectLink service](../../../apps/api/src/platform/links/links.ts) records human creation or removal and content-free audit events. The association uses an existing `support.ticket` and an exact `crm.partner` as its two scoped ends. Support contact name, address, e-mail, domain and external widget identity provide no partner association. A ticket merge does not silently transfer an association. Support erasure and retention remove active links as part of the native ticket deletion transaction. The history joins the live ticket row as a further source check.

The [CRM panel](../../../apps/web/src/modules/crm/partner-support-history.tsx) opens each ticket with the existing Support route and holds the controls for explicit association or release. The native source checks its current Support rights again and has its own note and attachment authorization. Partner history and native ticket detail are private and non-cacheable. Support currently authorizes its internal ticket read at the project level. Mailbox grants and Portal customer access have separate boundaries. Message bodies, internal notes, contact information, attachment IDs and unrelated ticket counts stay outside the partner projection.

## Native Sales drilldowns

The Sales history is available in both CRM entry points. Offers, orders, delivery notes and issued invoices open an exact native Sales record through the current Sales permission and activation gate. The source resolves tenant-scoped chain references in the matching customer scope. The narrow record view returns only its own revision/line data and links. Invoice PDF bytes stay on the existing protected download route. The issued Sales documents and posted Finance ledger have distinct lifecycles.

## Purchasing history and delivery reliability

For a registered supplier, the source resolves the scoped CRM identity before reading supplier records. Orders, price revisions and reliability have independent Purchasing authorization in addition to the current CRM right. Price revisions also require the native Inventory read right. A supplier archive preserves the issued orders and existing price revisions.

- The orders view lists issued purchase orders only and uses the immutable issuance time and ID cursor. It links to the original Purchasing order and its receipt lifecycle.
- Reliability uses the final promised UTC date as the cohort. Dates are inclusive when provided. Only dated, issued orders due before the current UTC day contribute to the denominator. Orders whose remaining quantities were cancelled are excluded and reported separately. An order is on time when every original line is fully received through the end of the promised date. Late complete, overdue partial and overdue unreceived orders remain in the denominator. Later supplier returns and replacement receipts keep their own events and do not rewrite original receipt punctuality. The result is unavailable when the denominator is zero. Undated orders are outside any promised-date range and are tracked separately.
- Price history pages immutable native net revisions by valid-from date and ID. It displays the supplier SKU, currency, original purchase unit and exact numerator/denominator against the base unit. This makes incompatible currencies and units distinguishable at source. The projection preserves unit ratios and precision without foreign-exchange conversion or a blended price.

## CRM change history

Current CRM owners can open a bounded audit view for the exact partner record. A fixed action allowlist projects the operation and timestamp from the native CRM identity, address and contact audit events. The response omits audit payloads, actor identifiers, contact values and unrelated events. Blocked CRM records retain their history. KUN-074 also covers allowlisted native Sales and Purchasing profile events through the permissions and scope described in the partner master record. Provider activity stays in its own source.

## Work tasks and calendar sessions

Work tasks are associated explicitly by their native task number. The Work service checks both current CRM and Work roles. Project-visible tasks can be linked or released by authorized writers. The query filters private and team tasks before paging. The original task stays in Work and opens behind its native current read permission.

Calendar sessions use a separate explicit relation. The organizer confirms the exact native session and needs both CRM and Collaboration write rights. The list applies current participant membership before pagination. A busy-only reader receives no title, link or count through CRM, including a CRM owner who was not made a participant. The native meeting remains in Collaboration.

## Commerce identities and channel orders

Commerce owns external customer identities, platform accounts, channels and order imports.
The partner read at `GET /api/projects/:projectId/commerce/partners/:id/customer-context`
accepts `kind=identities|channels`, an optional `after` UUID and a page size from 1 to 100.
It checks current project membership, Commerce read and availability, and current CRM or
Sales read and availability. The canonical partner resolves its Sales profile in the same
workspace and project. The identity view returns the external customer reference and
limited account labels. The channel view returns each proven channel once, with its current
account and channel status. An account's unused channels are excluded.

The existing [Sales history](../../../apps/api/src/modules/sales/partner-history.ts) and
[native order record](../../../apps/api/src/modules/sales/record.ts) use the
[Commerce-owned order source](../../../apps/api/src/modules/commerce/partner-history.ts)
after their existing Sales authorization. It admits a source only when the import's durable
native order ID and customer match the native draft or release snapshot in the same project.
The channel appears from the native draft onward. The external number appears once the
current receipt is materialized. A newer receipt awaiting processing or review can update
the import header early. The number remains hidden during that interval.
Clarification before draft creation remains in Commerce. Replay, release,
and changes to current identity mappings preserve history. Native customer reassignment
can suppress conflicting Commerce metadata independently of the native order.
Archived channels can remain visible in historical reads.

Sales applies the authorized origin, channel and external number filters before cursor
pagination. The exact native order endpoint checks access again. Without Commerce access,
the native Sales history remains available and Commerce filters are rejected. The member
views keep responses private and non-cacheable. Project and organization activation,
entitlement and current roles govern reads. Intake, review and stock handoff flags govern
their separate workflows.

CRM and the quick and full Sales and CRM Studio views use the same read-only sources.
The Studio sections are `sales.customer.commerce` and `crm.partner.panel.commerce`.
The original Sales history and order detail retain native references, document navigation
and snapshots. All customer reads use the existing tables and RLS. Roll back the application
projection and layouts if needed. No backfill or schema rollback is required.

## Source contract and coverage

| IDs | Owner and current source | Remaining AP02 work |
| --- | --- | --- |
| KUN-056, KUN-057, KUN-058, KUN-059, KUN-067 | [Sales](../../../apps/api/src/modules/sales/service.ts) owns the offer → order → delivery → invoice chain. This slice exposes all native types through the CRM panel. | Native exact offer, order, delivery and invoice links are implemented. Verified Commerce intake references enrich the same native order row starting with the draft. |
| KUN-040, KUN-060, KUN-076 | Native Finance shows scoped open items, accounting credit notes and payment allocations with correction states and document drilldowns. | An overall partner balance summary and reporting as of a historical date remain open. |
| KUN-075 | Posted Finance net document turnover by partner, Finance booking period and native currency. Original and reversal events keep their own dates. | Unposted Sales activity and broader account analytics have separate source contracts. |
| KUN-049 | [Module catalog](../../../packages/module-contracts/src/catalog.ts) reserves Representatives as planned. | AP07 must supply an authorized, effective-dated association. |
| KUN-052, KUN-073, LIE-057 | CRM owns separate conversation, customer-internal and supplier-internal note types. | Verified under the scoped note permission and content-removal policy described below. |
| KUN-053 | [Webmail](../../../apps/api/src/modules/webmail/) and [Support](../../../apps/api/src/modules/support/) enforce distinct mailbox/inbox access. | Webmail can check mailbox capabilities and open a mailbox session. The partner integration still needs a stable authorized message reference and exact Roundcube open/validation contract that survives UID changes or removal. |
| KUN-054, KUN-055 | [Work](../../../apps/api/src/modules/work/) and [Collaboration](../../../apps/api/src/modules/collaboration/) own tasks and meetings. | Scoped explicit project task and organizer-confirmed session associations are implemented. Private Work audiences and busy-only calendar readers remain outside CRM history. |
| KUN-061 | Native Support tickets are explicitly associated with the scoped CRM partner, listed under both active read scopes, and opened at their native detail. | Support's existing project-level ticket read remains the source rule. |
| KUN-062, KUN-063 | Support tickets and Logistics returns exist. A service repair or warranty lifecycle is not implemented. | AP07 must provide repair/warranty objects, product/serial reference and source permissions. |
| KUN-064 | Native Logistics returns and outbound shipments appear under independent Logistics read authority. Detail links include the verified original shipment and bounded tracking events. | Purchasing supplier returns and service repair or warranty records retain their separate owners. |
| KUN-065, KUN-066 | Commerce projects scoped customer identities, platform accounts and channels proven by native customer orders. | The lookup and browser acceptance are tracked in the four-layer matrix. |
| KUN-071, LIE-055 | Typed Inventory attributes are scoped to articles and variants. | Await AP05 scoped custom-field definitions, validation and lifecycle for partner objects. |
| KUN-072, LIE-056 | [Inventory classification](../../../apps/api/src/modules/inventory/classification.ts) and Support ticket taxonomy are scoped to those owners. | The existing ERP vocabulary RLS admits the article domain. AP05 must authorize a typed partner assignment and a precisely scoped partner-domain policy. |
| LIE-049 | The partner history pages supplier and customer contracts through the native company mapping and current object readers. The native Contracts detail rechecks access before opening revision history. | Files retain their separate native source authority. |
| LIE-052, LIE-053 | Purchasing reports actual punctuality from promised dates and original receipt quantities. Work Quality stores project checks and measures. | LIE-053 needs a stable supplier/order/receipt or item association, accepted/failed inspection evidence and a defined denominator. Logistics and supplier returns alone cannot establish supplier quality. |
| LIE-054 | Purchasing shows immutable AP02.5 source revisions at partner level with their actual currency, unit ratio and validity dates. | Wider comparisons require a specified conversion and FX policy. |

## Local verification and handoff

### Closeout source and rights evidence

| Source | Verified boundary and reproduction |
| --- | --- |
| CRM changes | Current CRM owner, exact partner and allowlisted actions. The [PostgreSQL suite](../../../apps/api/tests/crm-partner-change-history.integration.test.ts) tests blocked identity, timestamp ties, sibling denial, unrelated events and private contact data. The [CRM Chromium case](../../../apps/web/tests/ap02-crm-partners.spec.ts) saves an address and verifies the redacted entry. |
| Sales | Native current Sales scope, exact record and chain, history after the CRM partner is blocked, foreign and malformed references, absent PDF and disabled direct view. [PostgreSQL suite](../../../apps/api/tests/sales-partner-history.integration.test.ts), [Chromium case](../../../apps/web/tests/ap02-partner-sales-history.spec.ts), [native invoice](../../evidence/ap02/crm-sales-invoice-native-1440.png), [native delivery at 390 px](../../evidence/ap02/crm-sales-delivery-native-390.png). |
| Finance and turnover | Finance permission and activation, credit and reversal dates, native currency and partial payment, protected invoice and no values after source deactivation. See the Finance and turnover suites below. |
| Logistics and Contracts | Scoped Logistics source links and original shipment; Contracts reader policy before pagination and on native revision detail. See the dedicated integration and Chromium suites below. |
| Support | Current dual CRM and Support permissions, explicit ticket association, erasure, replay and protected native source. See the dedicated suite below. |
| Purchasing | Current CRM and Purchasing module access, plus Inventory rights for price reads. Same-day UTC, late/partial receipts, exclusions, separate units/currencies and exact price drilldown are covered in the [PostgreSQL suite](../../../apps/api/tests/purchasing-partner-history.integration.test.ts) and [Chromium case](../../../apps/web/tests/ap02-partner-purchasing-history.spec.ts). [Native order](../../evidence/ap02/crm-purchasing-order-native-1440.png), [German price history at 390 px](../../evidence/ap02/crm-purchasing-prices-390.png). |
| Work | Current CRM and Work roles, explicit project-task links, private/team task protection, exact detail, replay, release, module and license loss. The shared Work PM handoff also omits sensitive linked data before it calls a model. [PostgreSQL suite](../../../apps/api/tests/work-partner-history.integration.test.ts), [Chromium case](../../../apps/web/tests/ap02-partner-work-history.spec.ts), [German at 390 px](../../evidence/ap02/crm-work-history-390.png). |
| Calendar | Only participants see meeting history and native details. The organizer holds the write authority. Generic link creation, lookup and deletion preserve that audience, including stale rows. [PostgreSQL suite](../../../apps/api/tests/calendar-partner-history.integration.test.ts), [Chromium case](../../../apps/web/tests/ap02-partner-calendar-history.spec.ts), [German at 390 px](../../evidence/ap02/crm-calendar-history-390.png). |

The final backend regression passed 284 cases across 32 files and the seven separately executed route-matrix cases passed. The disabled-module checks exercise both CRM presentation and direct source access, and PostgreSQL covers independent entitlement, object-level and tenant denial. The route and RLS matrices cover unauthenticated, external and unrelated actors. The closeout adds no Portal or MCP partner-history endpoints. Existing Work automation was tested with a mocked provider to verify that it cannot copy sensitive linked titles into shared output.

### Earlier source-specific evidence

- [Logistics integration](../../../apps/api/tests/logistics-partner-history.integration.test.ts) passes three PostgreSQL cases with native shipment, return, tracking and Inventory receipt actions. Tests cover equal-timestamp pages, the 25-event cap, corrupted and foreign origin links, archived history, missing entitlement, disabled Logistics, Portal users and same-session read revocation on both list and detail.
- The [Logistics Chromium scenario](../../../apps/web/tests/ap02-partner-logistics-history.spec.ts) opens the return and original shipment in the native Logistics workspace, reaches the second cursor page, and confirms that disabling Logistics removes record links and denies a bookmarked detail while Finance is still accessible. [German at 390 px](../../evidence/ap02/crm-logistics-history-390.png), [desktop return](../../evidence/ap02/crm-logistics-return-desktop.png).
- The [Finance Chromium scenario](../../../apps/web/tests/ap02-partner-finance-history.spec.ts) opens the history in both CRM entry points, verifies currency separation, native invoice navigation, local period and paging, and removal of rows and links after disabling Finance. It passed together with the existing Sales and CRM workspace cases. [Desktop at 1440 px](../../evidence/ap02/crm-finance-history-1440.png), [German at 390 px](../../evidence/ap02/crm-finance-history-390.png).
- The [Support PostgreSQL suite](../../../apps/api/tests/support-partner-history.integration.test.ts) checks independent current rights, explicit number association, same-pair replay, competing partners, stale unlink, foreign scope, closed and merged records, contact erasure, stable paging and content boundaries. The [Support Chromium scenario](../../../apps/web/tests/ap02-partner-support-history.spec.ts) verifies the canonical partner bookmark, same-contact invisibility, explicit association and release, protected source navigation and access removal. [German at 390 px](../../evidence/ap02/crm-support-history-390.png), [native source at 1440 px](../../evidence/ap02/crm-support-ticket-native-1440.png).
- The [Contracts Chromium scenario](../../../apps/web/tests/ap02-partner-contract-history.spec.ts) verifies authorized 10+1 paging, hidden private titles, source revision navigation, and denial of the opened record after Contracts was disabled while Finance remains accessible. [German at 390 px](../../evidence/ap02/crm-contract-history-390.png), [native record at 1440 px](../../evidence/ap02/crm-contract-history-native-1440.png).
- [Contracts partner integration](../../../apps/api/tests/contracts-partner-history.integration.test.ts) verifies the exact reader filter, keyset ties, revoked same-session access, blocked partners, foreign projects and mismatched revision pointers. The dedicated cases, independent Contracts eligibility and Sales operations passed in one 26-test PostgreSQL run.
- The [turnover Chromium scenario](../../../apps/web/tests/ap02-partner-turnover.spec.ts) changes periods and shows separate USD and EUR rows. The wider range adds USD 40 in original sales and −USD 40 in its reversal, retaining USD 225 net. It also checks empty results, access removal, independent history dates, German labels and five responsive widths. [Desktop at 1440 px](../../evidence/ap02/crm-partner-turnover-1440.png), [German at 390 px](../../evidence/ap02/crm-partner-turnover-390.png).
- The [partner turnover integration](../../../apps/api/tests/finance-partner-turnover.integration.test.ts) tests January USD 131 in sales less USD 20 credits for USD 111, separately from EUR 40.12 and exact six-place USDC. A later original period has USD 40 minus USD 7 for USD 33. The reversal period nets −USD 40 plus USD 7 for −USD 33. The four PostgreSQL cases also cover a true zero with activity versus empty, inclusive dates, Sales handoff replay, payments, same-project and foreign scope, archival and current Finance rights.
- [Finance history integration](../../../apps/api/tests/finance-partner-history.integration.test.ts) exercises native postings, partial and split payments, applied and standalone credits, voids, exact USD/EUR/USDC amounts and same-date keysets. It checks archived history, wrong partner and tenant, independent source access, and denial of both history and the native invoice on a revoked role. The three dedicated tests passed alongside the seven access-matrix cases and 41 existing Finance and Sales tests.
- `node --env-file=.runtime/ap02/local.env node_modules/vitest/vitest.mjs run apps/api/tests/sales-partner-history.integration.test.ts` (Node 24.18.0): exit 0, 3 tests, isolated PostgreSQL. Exercises real company/partner, offer, order, delivery and invoice rows. Verifies partner isolation within the same project and across sibling/foreign scope, read permission, disabled Sales project, missing Sales entitlement, CRM/Finance off, constrained metadata and pagination with equal timestamps. Synthetic fixtures contain private marker fields that remain outside the responses.
- `E2E_AP02=1 E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 pnpm exec playwright test apps/web/tests/ap02-partner-sales-history.spec.ts --output .runtime/ap02/playwright-history`: one Chromium test passed against the isolated API and seeded PostgreSQL. Exercises native order, offers across both cursor pages, delivery and PDF access. Desktop, 320 px and 390 px screenshots are under `.runtime/ap02/playwright-history/`. See the [fixture guide](ap02-browser-fixture.md) to reproduce.
- The AP02.8 four-layer status keeps the remaining Webmail, AP05, AP06, AP07 and supplier quality contracts visible. The current Finance document balance is observed at request time. A historical balance cutoff and portfolio aggregation remain separate reporting requirements.
- Rollback is a code revert. The read-only routes and panels use existing tables and preserve historical records. Before broader rollout run source-permission regressions, access-matrix checks and a synthetic browser pass.

## Typed CRM partner notes

CRM provides a dated customer conversation note, a customer-internal note and a separate supplier-internal note under the canonical partner ID. Each section asks the server for exactly one kind and the corresponding customer or supplier role. The API filters by workspace, project and partner before stable cursor pagination. Only the current CRM owner and editor audiences can read or create note text. Portal users, Sales-only users and CRM viewers receive no note text or counts. Provider messages and Support tickets retain their respective source authority.

Notes are append-only and use request IDs scoped to the author, partner and note kind. A matching retry returns the saved record. A different payload under the same request ID conflicts. The current CRM owner or the author with current permission can remove the content through an explicit confirmation. The note retains its date and a content-free redaction marker. A blocked partner retains notes and supports remediation, with new note creation disabled. The CRM audit contains operation and identifiers. Note text is excluded from audit, generic partner projections and external publication.

Unredacted text remains while the project exists unless an authorized person removes content. The note lifecycle introduces no automated expiry. A foreign key prevents partner-row deletion from silently removing note history, while native project deletion can retain its existing cascade semantics. Source table RLS and application roles are covered by the [backend integration tests](../../../apps/api/tests/crm-partner-notes.integration.test.ts). The [Chromium case](../../../apps/web/tests/ap02-partner-notes.spec.ts) exercises independent sections, quick and full views, both languages, narrow screens and the confirmation.

[Conversation notes at 1440 px](../../evidence/ap02/crm-conversation-notes-1440.png) · [Conversation notes at 390 px](../../evidence/ap02/crm-conversation-notes-390.png).
