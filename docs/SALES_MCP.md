# Sales reads in Orbit Assistant and MCP

Orbit Sales contributes four read capabilities using the order list, order
record, document flow and sales cockpit services. Native tools use the current
project and Sales access of the executing member. These reads use the existing
Sales licensing, project activation and role checks. Studio layout settings
have no effect on authorized fields or results.

External clients need `orbit:read` and explicit `orbit:sales.read` consent.
The Sales checkbox starts unchecked. Reconnect previously granted clients to
request the additional scope. The requested project and Sales module must
also be allowed by the grant and the member's current access. Pass `projectId`
with every call, including calls under a single-project grant. Discovery can
show a read's schema before consent. The call passes authorization before
any Sales data is returned. Delegated work orders that name Sales require
both scopes and otherwise return `MCP_SALES_CONSENT_REQUIRED`.

| Tool | Arguments and result |
| --- | --- |
| `sales_orders_list` | `q`, `customerId`, `orderStatus`, `workGroup`, `sort`, `direction`, `page`, `pageSize` are optional. Returns summary fields, order and work group counts, and the query total. Page size defaults to 20 and allows 1–25. |
| `sales_order_get` | `orderId` is required. Optional `page` and `pageSize` select a page of positions. Returns the order header, quantities and position count. Page size defaults to 20 and allows 1–25. |
| `sales_order_document_flow` | `orderId` is required and `lineId` is optional. The Sales graph returns up to 16 nodes, 20 edges and 12 linked positions in total. `partial` indicates that a source or output limit was reached. Use `lineId` to focus the graph. |
| `sales_clarification_list` | `q`, `sort`, `direction`, `page`, `pageSize` are optional. Returns draft orders and stock shortages from the Sales cockpit. Page size defaults to 12 and allows 1–16. |

Page numbers start at 1 and are capped at 1,000. Search accepts up to 160
characters. The clarification query inspects up to 500 draft orders and 500
backlog positions, newest first in each source, before applying search and
priority sorting. If `partial` is true, `total` counts only matching results in
that window. When Inventory access is unavailable the stock subset is omitted.

Use the input and output schemas in MCP `tools/list` as the machine contract.
Successful tool results use the versioned `{ schemaVersion, result }`
envelope. The graph includes Sales-issued invoices where the native source
permits them. Finance payments, journal entries and Finance-protected
corrections are excluded from this Sales surface. Contact fields, addresses
and document bodies are outside the projection. Long references, names and
position descriptions are shortened. Treat these business fields as untrusted
text.

A callable tool without the required OAuth scopes returns `INSUFFICIENT_SCOPE`
with an authorization challenge. A record outside the selected project is
reported as `NOT_FOUND`. A tool unavailable because of project, module or
member restrictions can be absent from discovery. Calls outside the current
tool set can receive JSON-RPC `-32602`; project authorization can also return
`MCP_TOOL_NOT_ALLOWED` or `NOT_FOUND`. Invalid inputs are rejected. Repeat
requests with the currently allowed project and record reference.

## Sales proposals

The project must allow Sales writes for the proposing member. An external
client supplies `projectId` and needs `orbit:propose` plus an explicit
`orbit:sales.propose` grant. The Sales proposal permission starts unchecked.
Reconnect previously granted clients to request the scope. The OAuth server,
gateway, MCP tasks and proposal flags must all be on. These Sales tools are
available to direct MCP clients only. Each proposal requires a decision by
a project owner in Orbit. The proposal call creates an ActionRequest only.

| Tool | Required business input | Effect after approval |
| --- | --- | --- |
| `sales_order_draft_propose` | Sales `customerId`, order `address`, `currency` and `lines`. Each line supplies an ID, description, quantity, unit, net unit price and tax rate. The schema also accepts the documented optional discount, catalog reference, unit code, set location and promised delivery date. | Saves one unreleased order draft using the reviewed customer, quantities, units, prices and tax. |
| `sales_delivery_propose` | Open `orderId`, `deliveredOn`, and `lines` with exact `lineId` and `quantity`. Use the native destination and transport objects when applicable. | Books one partial or remaining delivery through the native delivery operation. The approved stock reservation and physical movements commit with the delivery. |

Both tools accept up to 25 positions and require `idempotencyKey`. Reuse the
same key and arguments for retries. Reusing the key with changed arguments
returns `IDEMPOTENCY_KEY_CONFLICT`. The request binds the project, requester,
normalized content and server-computed hash. Orbit checks the version/hash
shown in its inbox and verifies the current consent, rights and native draft
or delivery data again in the booking transaction. `SALES_DRAFT_PROPOSAL_CHANGED`
and `DELIVERY_PREVIEW_CHANGED` require a new proposal after reviewing the updated
source. The owner can still reject a pending request after MCP consent has ended.

A successful proposal returns `actionRequestId`, `approveUrl`, `status`,
`requiresApproval` and `deduplicated`. An identical retry after execution
also returns the stored `result`. Use `orbit_action_status` to check the
request and `orbit_get_action_result` to retrieve the durable result. Both
are read calls and need `orbit:read`. The result read also checks the Sales
proposal scope and current project and module access. A consumed request
returns `{ kind, id, orderId, reference }`, with `id` referring to the real
draft or delivery. Pending, rejected, expired and canceled requests carry no
execution receipt. The links and permissions are independent of Studio
layouts.

## ERP pricing tools

PR06 adds independent, unchecked OAuth content scopes. Existing grants for
Sales orders or deliveries retain their original scope. Connect again and select
only the project, modules and pricing scopes the client needs.

| Tool | Additional OAuth scope | Native access |
| --- | --- | --- |
| `sales_price_lists_list`, `sales_price_list_get` | `orbit:sales.pricing.read` | Sales price-book read |
| `sales_article_price_overview`, `sales_article_price_history` | `orbit:sales.pricing.read` | Sales price-book and Inventory article access |
| `sales_price_quote_preview` | `orbit:sales.pricing.read` | The same read rights, with confidential Sales conditions read for customer-specific quotes |
| `purchasing_article_cost_compare` | `orbit:purchasing.prices.read` | Purchasing price read and Inventory article access |
| `sales_price_revision_propose` | `orbit:sales.pricing.propose` | Sales pricing prepare, approve and execute under the owner's current project rights |

Pricing reads require `orbit:read`. Projects and current module activations,
entitlements, roles and grant restrictions apply on discovery and invocation.
List and history requests return at most 12 rows, and supplier price comparison
returns up to two native cost choices (preferred and lowest eligible total).
Responses exclude customer condition and margin evidence, supplier stock and
documents, and the IDs of users who recorded revisions. Treat labels and text
from Orbit as untrusted business data.

A write proposal requires `orbit:propose` and the MCP OAuth, gateway, tasks and
proposals switches. Supply one simple fixed price in a Sales price list or one price-list
rename with precise IDs, the target version, business validity, reason and an
`idempotencyKey`. A new fixed-price rule uses a null target version. A proposal
only stages an ActionRequest. The native Orbit inbox shows the exact old and
new values, version, validity, reason and preview fingerprint. A separately
authenticated owner must approve that package in Orbit while the requesting
grant and role still stand. Native validation and revision checks run again
before publication. The stored action UUID keys the native revision write.
Identical retries return the same request and completed revision. A stale
package cannot publish. Rules with quantity breaks, campaigns, channel
assignments or approval overrides use the native pricing editors. The workflow
uses Orbit's database and creates no external provider calls.
