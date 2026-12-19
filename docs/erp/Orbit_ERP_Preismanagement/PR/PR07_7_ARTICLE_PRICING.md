# PR07.7 article pricing UX

The article pricing workspace uses the Sales resolver for effective prices and the existing revision endpoints to review and publish fixed prices, suggested retail prices, and floors. Customer group rows use the same group rules and list assignments as Sales. Customer-specific prices and discount-matrix effects remain tied to an individual customer context.

## Article pricing API

Each path is relative to `/api/projects/:projectId/sales/pricing/articles/:id`.

| Path | Contract | Permission |
|---|---|---|
| `GET /overview` | Native article unit, project and selected currency, tax source context, standard-list status, resolved standard quote, and paged native lists and customer groups. Published article discount-group memberships and confidential resolver evidence require condition access. | Sales pricing read. Sales conditions read for customer groups and discount-group evidence. |
| `POST /standard-list` | Requires `{ currency, confirmed: true }`, with `mode: "reactivate"` when reactivating an inactive list. Returns the reused, reactivated, or newly published native standard list with a `created` indicator. | Sales pricing write and approve. |
| `POST /amount-preview` | Converts a positive net or gross amount in the selected currency using the native pricing arithmetic. The active tax class rate supplies the basis points. A manual preview rate is accepted when the assigned class has no configured rate. | Sales pricing read. |

The project currency proposal follows a configured Finance base currency. When it is unset, the overview proposes the currency of the only existing standard list if there is exactly one, with EUR as the default. The native article unit is the base unit already used by the Sales resolver for article quotes.

The setup write runs inside the existing project transaction lock and uses the existing unique standard-list identity per project and currency. An existing active list is returned unchanged. An expired or archived list can be reactivated with an explicitly confirmed revision under the same identity. A future revision stays scheduled. Article prices are then written through the existing review and publish process using the selected list.

The overview identifies article-owned fixed revisions, inherited prices and calculated results. Calculated prices use the resolver's derivation, tiers, or discounts. Group rows can inherit a standard price or receive a group list assignment. Regular customer groups and the configured discount matrix keep their distinct pricing roles.

## Tax class preview rate migration

Migration `202612190005_erp_tax_class_price_preview_rate` adds a nullable basis-point field to the existing project-scoped tax class. A check constraint caps configured values at 100%, including valid zero rates. The migration needs no data backfill, new indexes, or authorization changes. Inventory settings permission continues to govern tax-class maintenance.

The configured rate supplies gross prices in article overview and article-only price previews. The advanced calculation and list previews allow an explicit simulation rate to take precedence. Existing order, invoice, and commerce tax behavior continues to use its existing context and snapshots.

Apply the additive migration before deploying code that reads the new column. Rolling back the application can leave the column in place, preserving any preview rates configured after deployment. The isolated test deployment applied the migration and passed the repository's least-privilege grant and role-isolation checks.

## Supplier pricing workflow

The article overview, Quick Edit and Procurement use the existing supplier source and purchase-price revisions. The supplier source endpoint accepts an optional initial price and preferred-source selection. It commits the article link, preference and first purchase price together under the existing scoped transaction. Supplier registration retains its own existing endpoint.

The optional initial price requires purchasing publication permission. Source and price revisions use the existing version checks. A retry of the same initial purchase-price request can recover the committed result. The current purchasing resolver determines cost eligibility, including minimum quantities, effective dates and tiers. The article summary displays preferred supplier provenance when the selected quantity has no eligible preferred price.

Migration `202612190006_purchasing_source_sku_update` adds column-level UPDATE privileges for the supplier item number and its normalized value. The existing project RLS policies and supplier-source uniqueness constraints apply. Deployment reconciles these two grants and verifies both scoped and foreign-project behavior.

## Workspace behavior

- Full detail and Quick Edit use the same fixed-price forms, quoted amounts, setup confirmation and revision actions. The quick tab also renders the supplier purchasing editor. An active campaign remains editable in advanced pricing.
- The compact summary displays the standard quote, preferred purchase cost and supplier, gross profit and margin. Sales or purchasing publications refresh the displayed figures.
- Article navigation places Prices & calculation after master data in the standard layout. Existing published and personal layout positions, IDs and custom titles are preserved. Business Partners remains available under CRM with its existing ERP destination and favorite identifier.
- The article revision, supplier drafts and master-data draft keep separate save actions. Record transitions use the existing unsaved-changes guard.

## Review and rollback

Risk is high because the workspace edits commercial data scoped to a project. Web Frontend is the primary profile, with Backend API, permission and data-safety rules for the two write workflows. Next.js, Fastify and PostgreSQL remain the existing stack.

The review covered project and module authorization, archived or scheduled revisions, stale version checks, concurrent standard-list setup, and supplier price publication rollback. The two migrations were exercised in the isolated local database with the application and authentication roles.

Deploy the two forward migrations through the regular release workflow before starting the updated application. An application rollback can retain the nullable tax-class field and existing native price revisions. If the previous column policy must also be restored, revert the deployment grant reconciliation and apply a forward REVOKE for the two supplier SKU column grants.

## Verification

The local runs used Node 24.18.0, the isolated worktree database and synthetic articles, groups, suppliers and users.

| Check | Result |
| --- | --- |
| Lint, import boundaries, typecheck and optimized build | Passed |
| Fixed-price form, supplier editor, Studio titles and ERP navigation component tests | 35 passed |
| Sales resolver, calculation, article master, Purchasing and RLS tests | 96 passed. The optional Inventory benchmark was skipped. |
| Chromium on the optimized application with Studio | 11 passed. Coverage includes first setup, two customer groups, 19% synthetic VAT, gross profit and margin, variant overrides, competing revisions, price drafts across navigation, supplier assignment, and published or personalized layouts. |
| Chromium on the optimized application with Studio disabled | 1 passed. First setup, group prices and full details work in the native views. |
| ERP navigation and favorites in Chromium | 5 passed. Includes role and license gates, German and English captions, stable bookmarks and persisted favorites. |

The browser pricing run used widths down to 320 px. See the [PR07 fixture instructions](PR07_ACCEPTANCE.md#running-the-local-acceptance) and enable `E2E_PR07_7=1` for `apps/web/tests/pr07-7-pricing-overview.spec.ts`. The complete repository suite is run by the sharded GitHub jobs.
