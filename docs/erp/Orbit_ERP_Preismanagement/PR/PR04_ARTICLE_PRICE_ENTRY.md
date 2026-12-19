# Direct article pricing

The full article's **Prices and calculation** group offers the same workflow in
published Studio layouts and in the native fallback. The Inventory article
record is the navigation and draft boundary. Sales and Purchasing own price
resolution, validation, publication and history.

## Day-to-day entry

| Destination | Workflow |
| --- | --- |
| Price overview | Read the authorized standard quote and the native gross profit and margin for the selected cost basis. Expand the details to inspect the basis and evidence. Missing eligible costs or an incompatible currency or unit leave the affected figures unavailable. |
| Sales prices | Choose the currency. Enter the standard price as net, or enter an explicit VAT rate and the gross amount. Choose another native list to edit its net price. Enter a separate net recommended retail price or minimum selling price. Review each change, then publish the reviewed revision with the appropriate Sales approval. |
| Purchase prices | Search for and select an existing supplier, or register one from the same dialog. Enter its supplier item number to link the source. Open the source price or enter a new one. Check the purchasing unit, currency and start date, enter the reason, then publish the Purchasing revision. |
| Advanced controls | Expand preview parameters for date, quantity, unit, VAT and applicable customer or channel inputs. Open advanced Sales options for scheduled or ambiguous prices, tiers, variant policy and customer discounts. Use the advanced purchase comparison and the supplier price workflow for list-linked prices, terms and further history. |

Direct Sales inputs target concrete fixed article rules for today's date and
the default selling unit. The selected currency and list are explicit. Existing
rules keep their scope, validity end, tiers and commercial terms when the base
amount changes. Future revisions and multiple eligible fixed rules in the same
slot lead to the advanced editor. A conflict refreshes the current version and
requires reviewing the intended change again. Gross input uses fixed-point
conversion with the supplied VAT rate. The native price remains a net amount.

Sales review and publish use the existing rule endpoints. Existing margin
policy reviews use the exact governed target, including warnings, blocks and
required explanation. Purchasing price options and history provide the allowed
currencies and units and the source version. Publishing a purchase price uses
the existing Purchasing write action, reason and request ID. The supplier
registration and source link are distinct native operations. If linking fails
after registration, the supplier remains selected for retrying the link.

Sales read, preparation, approval, Purchasing read/write and calculation
capabilities remain separate. Existing eligibility prevents writes for scoped
or archived records where the owning module denies them. Drafts are guarded
on record transitions and publish through their respective price action.
Existing article and document snapshots remain governed by their stored
revisions. Orbit Studio controls placement and labels through its existing
layout profiles.

## Verification and release

- `pr04-article-pricing.spec.ts` exercises direct Sales publication, standard
  net and gross conversion, additional lists, recommended and minimum prices,
  profitability and the existing margin review.
- `pr04-direct-purchasing.spec.ts` exercises supplier registration and linking,
  dated Purchasing revisions, retained terms, retry and stale-version feedback.
- `pr04-variant-prices.spec.ts` and `pr06-pricing-studio.spec.ts` cover variant
  rule access, Studio navigation, the native editor and Quick view.

Run the browser specs against an isolated Orbit instance with Sales,
Purchasing and Studio enabled for the synthetic owner in `E2E_SEED`. Use the
same instance with `ORBIT_STUDIO_ARTICLE=false` and
`ORBIT_STUDIO_ARTICLE_FULL=false` to test the native article fallback.

```sh
E2E_PR04_PRICING=1 E2E_PR04_VARIANTS=1 E2E_PR06_PRICING=1 pnpm test:e2e \
  apps/web/tests/pr04-article-pricing.spec.ts \
  apps/web/tests/pr04-direct-purchasing.spec.ts \
  apps/web/tests/pr04-variant-prices.spec.ts \
  apps/web/tests/pr06-pricing-studio.spec.ts
```

Local lint, type checking and the production build passed. The focused
Vitest run passed 340 checks, including the Sales and Purchasing integration
suites, the route access matrix, and Studio. All six Chromium pricing
scenarios passed with Studio enabled. Three additional Chromium scenarios
passed with Studio disabled, including direct Sales and Purchasing publication.

This change uses the current PR01–PR06 schema and endpoints. Deploy or roll
back the application build through the normal Orbit release process. Published
records remain native revisions that both builds can read.
