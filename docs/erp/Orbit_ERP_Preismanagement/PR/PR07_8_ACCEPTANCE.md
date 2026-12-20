# PR07.8 article pricing acceptance

## Scope and implementation

The daily overview returned the same standard list as both the dedicated standard selection and a regular list result. The overview query now excludes standard identities before counting and paging its additional lists. The shared editor checks list identity as well. Customer groups and additional lists have separate headings. Distinct lists with identical names remain separately addressable.

Supplier selection, registration and purchase terms share the article-local dialog in full details and Quick Edit. The dialog offers existing active suppliers as soon as it opens. A matching existing supplier can be reused on the same form. Article association, preferred selection and the first price use the existing combined Purchasing transaction, including currency, unit and minimum order quantity. A newly registered supplier is an ordinary supplier record and can be reused even when the article association is deferred.

Sales, purchase and calculation amounts use localized numbers with two visible decimal places. A precision toggle in the sales and purchase editors and the applicable detail or history views show the authored precision. Both editors and quotes use localized unit labels. A valid manual preview VAT change refreshes the paired amounts through the native amount preview and resolver. A previously reviewed gross entry requires a new review after its rate changes. Commercial price resolution, tiers, document snapshots, and authored amounts retain their native precision and precedence.

## Exact synthetic fixture

The isolated browser test uses article `TEST-PR078`, `Preismanagement Testartikel`, EUR, Stück and a 19% test VAT assumption. The standard context has no extra discounts or variable costs. The wholesale customer group's existing native list assignment points to a 30% derivation from Standard. The discount matrix and individual price priority use a separate synthetic article.

| Check | Expected | Observed |
| --- | ---: | ---: |
| Standard net | EUR 100.00 | EUR 100.00 |
| Standard gross | EUR 119.00 | EUR 119.00 |
| Recommended retail price | EUR 120.00 | EUR 120.00 |
| Reseller fixed net | EUR 80.00 | EUR 80.00 |
| Wholesale derived net | EUR 70.00 | EUR 70.00 |
| Testlieferant A, preferred | EUR 45.00 | EUR 45.00 |
| Testlieferant B | EUR 49.00 | EUR 49.00 |
| Standard gross profit | EUR 55.00 | EUR 55.00 |
| Standard margin | 55.00% | 55.00% |
| Reseller gross profit | EUR 35.00 | EUR 35.00 |
| Wholesale gross profit | EUR 25.00 | EUR 25.00 |
| Accepted wholesale offer and its sales order | EUR 70.00 per unit | EUR 70.00 per unit |
| Native reseller sales order draft | EUR 80.00 per unit | EUR 80.00 per unit |
| Issued purchase order from preferred source | EUR 45.00 per unit | EUR 45.00 per unit |

## Workflow results

| Scenario | Expected | Observed |
| --- | --- | --- |
| First setup and replay | Explicit confirmation and one EUR Standard list | Setup and replay returned the same list ID. Each article view showed one Standard editor. |
| Different lists and customer groups | Separate editors with their own native price evidence | The overview returned the standard and an independent list with the same name separately. All 21 additional lists remained available across two pages. The wholesale quote showed the list derivation. |
| Supplier creation and selection | Assign an existing supplier and register a new one in the article flows | A was selected in Quick Edit and B was registered in full details. Both associations saved the supplier SKU, currency, unit, minimum quantity and first purchase price. |
| Preferred source | Preference changes the calculation, with other prices retained | Selecting B produced EUR 49.00 cost and EUR 51.00 gross profit. Re-selecting A restored EUR 45.00 and EUR 55.00. |
| Editing and history | A new revision retains all authored decimal places | The history recorded EUR 101.123456 and the following EUR 100.00 revision. The editor showed 101.12 by default and 101.123456 on demand. |
| VAT and locale | Net remains constant while gross follows the manual rate, with localized prices and units | Net remained EUR 100.00. Gross changed from EUR 107.00 at 7% to EUR 119.00 at 19%. German used 100,00 EUR and Stück. English used 100.00 EUR and piece. |
| Native discount matrix and individual price | Matrix applies to an eligible article, then an individual price takes priority | The separate discount article resolved to EUR 90.00 with the matrix and EUR 75.00 with the individual condition. |
| Variant inheritance | A variant can inherit, override, restore and exclude its group price | The variant browser regression verified all four states through native revisions. |
| Studio and fallback | A published Studio layout and the native fallback expose the same pricing flows | The exact test passed in both modes. Profile navigation and customized Quick Edit were exercised in the Studio regressions. |
| Permissions and isolation | An unapproved user cannot publish, and the same article is inaccessible outside its project | A Sales editor received HTTP 403. Sibling-project and independent-workspace requests each received HTTP 404. |

## Risk and verification

Risk is high because the tested flows write commercial data through tenant-scoped permissions. Web Frontend is the primary profile, with Backend API and tenant-isolation rules for the native pricing and supplier paths. The review considered accidental duplicate edits, stale price approvals, duplicate supplier identity and cross-project reads. Explicit negative checks exercise Sales editor publication denial, Purchasing read restrictions, sibling-project denial and independent-workspace denial.

The change uses the current Next.js, Fastify and PostgreSQL stack. The existing schema, public contracts, module gates and native resolver priorities remain in place. Application rollback reverts the UI and overview query. Existing price and document revisions stay in their native records.

- `pnpm lint`, `pnpm typecheck` and `pnpm build` passed locally.
- The focused Vitest run passed 150 unit and integration tests across 15 files. The suites cover purchase costs, RLS, price list paging, pricing and order resolvers, discount matrix, Commerce read compatibility, article calculation, component behavior and Studio navigation.
- Eleven additional Chromium regression cases passed across purchasing costs, direct price revisions, sets, variants, Studio profiles and Quick Edit. The direct purchasing case was rerun on the final build after the exact price markup adjustment.
- The optimized Chromium acceptance passed with full Studio and native fallback. The exact test attaches a JSON summary of the observed calculation values. The existing GitHub acceptance workflow also runs the exact Studio scenario.

## Reproduce the exact browser test

Prepare the local runtime and a worktree-scoped database using the [existing fixture setup](PR07_ACCEPTANCE.md#running-the-local-acceptance). Use the repository Node version and enter the worktree root.

```sh
E2E_PR07_8=1 pnpm test:e2e:sidebar
```

Set `E2E_STUDIO_PRODUCTION=1` after `pnpm build` to test the optimized build. Set `E2E_STUDIO=off` for the native fallback. The fixture creates fresh synthetic projects so the first EUR standard list can be tested without interference from another spec.
