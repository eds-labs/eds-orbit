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
