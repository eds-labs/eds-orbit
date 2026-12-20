# PR07.9 price management and VAT acceptance

## Scope

Inventory, Purchasing and Sales keep their existing project records, price resolver, VAT resolver and document snapshots. The same article price panel is available in full view and Studio Quick Edit. This is the pricing foundation for the later AP06 commerce integration. Checkout, Orbit Connect and tax filing remain separate work.

## Acceptance

- Supplier assignment uses the existing Purchasing source records. A Chromium fixture covers a new and an existing supplier, two purchase prices, the preferred supplier, and full view to Quick Edit to full view. The preferred source remains independent of the cheapest price.
- The article price panel resolves net and gross from the configured tax class, selected country and tax date. It uses the project company country when available. Operators can select a country if the company setup is incomplete. An explicitly selected manual rate is a price preview. Missing and ambiguous rates are visible and do not produce an automatic gross amount.
- The existing project VAT timeline uses a unique start per project, class and country. The next start closes the previous period. The directory shows the project start, the statutory start when supported by a source, the date the source was checked and the date the row was recorded. Bounded official periods stop on their exclusive end date. A later period must be recorded before the resolver can calculate from it. Existing project choices retain their recorded rows.
- Sales reuses the project article VAT resolver and issued-document snapshots. Domestic treatment uses a consistent jurisdiction. Cross-border exemptions require matching VAT and delivery evidence in the invoice workflow. Sales distinguishes cases that need review for VAT jurisdiction, distance sales/OSS or reverse charge instead of deciding them from an address or VAT ID alone.

## Official rules and rate sources

- Ordinary goods, intra-Community supplies, exports and general B2B service place of supply follow Articles 31–33, 44, 138, 146 and 196 of the [EU VAT Directive](https://eur-lex.europa.eu/eli/dir/2006/112/oj/eng). An intra-Community transport PDF can bundle reviewed evidence. The software does not decide whether the evidence is legally sufficient. The transport presumption is described in Article 45a of the [implementing regulation](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A02011R0282-20250414).
- The [Commission's OSS guidance](https://vat-one-stop-shop.ec.europa.eu/one-stop-shop_en) explains the destination rule and the limited EUR 10,000 exception. A selected address alone cannot establish the seller's registration, eligibility, turnover or election. PR07.9 identifies these cases for review.
- The 27 EU country percentages are checked against the [Commission's rates table](https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm). The directory also references the [Swiss](https://www.estv.admin.ch/en/vat-rates-switzerland), [UK](https://www.gov.uk/vat-rates) and [Norwegian](https://www.skatteetaten.no/en/rates/value-added-tax/) authorities. Where a current-rate table does not establish a legal start, the directory labels it unverified and shows the earliest verified reference date separately.
- Dated examples include [Austria's 20% standard rate](https://www.statistik.at/fileadmin/user_upload/Umsatzsteuer_2020.pdf), [Switzerland in 2018 and 2024](https://www.estv.admin.ch/en/development-swiss-vat-rates), [Germany's temporary 2020 rates](https://www.baden-wuerttemberg.de/fileadmin/redaktion/m-fm/intern/Publikationen/Leistungsbilanz_2020.pdf), [Slovakia in 2024 and 2025](https://www.financnasprava.sk/_img/pfsedit/Dokumenty_PFS/Zverejnovane_dok/Aktualne/DPH/2024/2024.12.03_008_DPH_2024_IM.pdf), [Romania in 2025](https://static.anaf.ro/static/10/Iasi/material_informativ_17-12-2025.pdf), [Finland in 2024 and 2026](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/rates-of-vat/) and the [temporary Swedish food rate](https://www.riksdagen.se/sv/utskick-bik/2026/feb/25/riksdagsbeslut-25-februari/). Reference categories are examples. A project administrator must choose the applicable legal treatment for the actual article.

## Release and rollback

Production uses the existing schema, roles and project activation settings. Release evidence records the exact source, verified Linux image identities and backup. Revert to the previous compatible image manifest if a runtime rollback is needed. The original issue PDF and stored tax, amounts and corrections are based on their issued document snapshots.

## Verification results

- The final local regression run passed 213 tests across 26 files with one conditional skip. This set includes access and RLS matrices, customer group and discount pricing, profitability, stock/order and invoice workflows, corrections, invalid or missing VAT IDs, and the archived invoice PDF after a subsequent rate change.
- Ten Studio layout and upgrade tests passed. The delivered Quick Edit layout exposes the same tax-class field as the full article layout. Existing custom layouts remain independently configurable.
- Four final Chromium scenarios passed for the country rate directory and assignment, dated article pricing in full and Quick Edit views, offer/order tax preview persistence, and export invoice review with evidence. Separate Chromium runs passed the direct supplier preference round-trip plus the PR07.7 and PR07.8 pricing acceptance flows.
- The release uses the unchanged approved schema and the separately built Linux AMD64 images. Local and browser tests used synthetic data on an isolated database. Production checks are read-only.
