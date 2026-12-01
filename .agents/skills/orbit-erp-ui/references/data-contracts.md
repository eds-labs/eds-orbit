# ERP data and editing contracts

These are requirements for the approved target. Read the [source map](source-map.md) before relying on a particular model, API operation or field.

## Article identity, categories and identifiers

- Separate the article master identity from the stock position at a specific location. Use explicit scoped IDs and relationships from the owning contract. Matching SKUs alone cannot establish that two stock positions share an article master. Bind reads, drafts and writes to the IDs of the records they affect.
- Model internal categories as hierarchical master data with stable IDs, parent relationships, ordering and support for multiple category assignments per article. The server rejects cycles on category changes. A parent-category result or count deduplicates results that match several descendants or assignments, using the identity of the entity being counted. Apply the same authorization and scope to counts and results.
- Model future e-commerce category mappings separately for each sales channel. Internal category assignment has no publish or synchronization side effect. Channel actions require their own authorized contracts.
- Treat EAN and GTIN as text across forms, adapters, storage and list queries. Preserve leading zeros. Use the server contract for validation.

## Quantities and explicit stock operations

- Display on-hand, reserved and available stock as separately labeled quantities for the correct location and unit. In Sales and Logistics, keep ordered, delivered and outstanding quantities distinct. Use the owning server contract for calculations, quantity limits, validation, permissions and lifecycle transitions.
- Record stock changes through an explicit booking action. Saving article master data has no stock side effect. Keep a separate booking draft bound to the correct scoped article or stock position and its location. Display a preview as a preview and show a confirmed result only after the server confirms the booking.
- Keep the same request identity for a retry of the same booking. Give a materially changed booking a new identity. If the result is unclear, reconcile the original request against the server's authoritative result before executing again. Keep the inputs and original request details available in the active flow and lock the action while pending. A recovery flow that survives reload needs a server-backed way to recover the request and its outcome.
- Use the owning contract for updates and state transitions. Field visibility, table preferences and disabled client controls have no effect on server authorization. Revalidate both record access and module access at the time of a mutation.

## Module boundaries

Inventory, CRM, Sales and Logistics remain independently activatable and licensable. Reuse shared UI primitives and interaction patterns across modules without creating dependencies on Finance, Sales or another module. Integrate with other modules only through their declared contracts and handle their unavailability. Keep CRM partner updates in CRM, order lifecycle actions in Sales, shipments and returns in Logistics, and item and stock actions in Inventory.
