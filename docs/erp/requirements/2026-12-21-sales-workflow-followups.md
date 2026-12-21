# ERP Sales workflow follow-ups

## Behavior

- The desktop ERP navigation width is adjustable by pointer and keyboard. It is stored by signed-in account in the browser and applies across that account's projects there. Mobile uses the existing drawer.
- Administration includes manufacturers, brands and shipping configuration. The shipping area focuses on operational shipments and supplier dispatch. Existing entry URLs and permissions are preserved.
- The Sales editors use the delivery destination or recipient, the configured shipping sender or approved issuer, business type and catalog tax classes to derive VAT. The date remains internal for reproducible rate decisions. The server verifies the route again when a document is released. Missing rates or unsupported cross-border scenarios block release. Free-text positions that need VAT can use an existing service or other catalog article with the appropriate tax class. Final invoice evidence rules continue to apply.
- Order drafts and offer conversion accept an optional customer reference and purchase order number. The order and its confirmation show these references. Both values are trimmed, limited to 160 characters and can be cleared while editing a draft.
- Catalog-backed positions show the article number in offers, orders and delivery records. Editors use the number in the selected-article field and show the name alongside it.
- Active project shipping methods can be selected in offer and order drafts and when preparing a delivery. Converting an offer inherits the selected method. Booking pins its displayed name. Changes that would invalidate automatic tax routing are rejected.

## API and deployment

The existing Sales tax preview accepts a shipment method and can return a computed tax context. Existing clients can continue sending explicit historical tax contexts. The Sales shipping method options endpoint returns only the active project IDs and names. The order-from-offer endpoint accepts optional customer references. The running application applies the same project and workspace scope to these fields.

The two additive migrations introduce optional shipping snapshots and customer references without a data backfill. Verify deployment and restore points before any production change. A code rollback may keep the nullable columns. After removing new code, retain their data for recovery and avoid a destructive down migration.
