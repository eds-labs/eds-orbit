# Country VAT rates and cross-border Sales

The Inventory tax class remains the article's commercial classification. Each project can maintain immutable, dated percentage versions by country under **ERP → Administration → VAT rates**. The first authorized directory read provisions the two built-in classes for an existing or new project. It preserves existing class codes and assignments, and concurrent initial requests are safe. The inherited percentage used for general article price previews is still available in the class editor.

## Reference data and rate selection

The December 20, 2026 reference covers the EU-27, Switzerland, the United Kingdom and Norway. Standard rates and unambiguous single reduced rates are installed as baseline versions. Suggested reduced rates include national application examples and cited sources. Where several ordinary reduced rates apply, an authorized Inventory settings user confirms or enters the appropriate rate. A blank country has no VAT rate, and the percentage zero is an explicit value. A project can add further countries and classes. The reference date is the start of the baseline wherever an earlier effective date could not be substantiated. Historical quotations can use a separately entered earlier version.

The server resolves each managed article position from the document's confirmed tax country and date. The result is reviewed during offer or order release and carried to downstream documents. The delivery date is checked again for a taxable issued invoice. A rate change needs commercial review before issuance. Existing manual positions and historical invoices retain their own decisions. The original issue PDF and amounts are immutable, and corrections use the issued values.

## Cross-border evidence and local activation

The initial exemptions cover ordinary goods shipped from Germany. An EU B2B delivery requires an eligible customer VAT ID and evidence of the movement of goods. An export requires evidence that the goods left the EU VAT territory. The draft can show the provisional exemption while the final invoice waits for the required evidence.

- Set `ORBIT_SALES_CROSS_BORDER_PROJECT_ID` in the API process to allow a single explicitly selected pilot project. The project needs Sales, Finance for evidence management and the configured private database file backend for atomic PDF attachments.
- `ORBIT_SALES_VIES_PROJECT_ID` enables the optional official VIES call for that same project. Enable it only after approval for sending the customer's and issuer's VAT IDs to the European Commission. Mock the endpoint during tests. VAT IDs and raw response bodies are omitted from ordinary logs and audit metadata.
- Finance-authorized Sales members can upload the transport, export or official VAT confirmation PDF from the invoice issuance dialog. Confirm the document covers the selected delivery, the goods in that delivery and their route. For a VAT confirmation, check that it covers the actual delivery date. VIES proves the result on its validation date. When that date differs from the delivery date, supply a dated official confirmation. An API outage leaves the applicable VAT result unresolved until evidence is available.
- The archived invoice distinguishes the two VAT exemptions and includes both VAT IDs for an intra-Community supply. The issued record and PDF provide transaction data for accounting review and the recapitulative statement. Filing that statement, handling customs and import taxes, buyer collection exceptions, ambiguous territories and intercompany chain sales require separate processes. The XRechnung and advance invoice pilot profiles keep their current boundaries.

## API and migration

The Inventory `/tax-classes/:id/rates` resource lists the country's version history and reference candidates and appends a project rate under the current tax class version. The Sales `/tax-preview` resource returns per-line resolved, missing or provisional evidence. The invoice issue options include evidence status per billed delivery. The Sales delivery evidence and VIES endpoints require current Sales write and Finance posting access. Evidence remains scoped to its delivery and project. The evidence PDF download is private.

The two additive migrations create the project-scoped rates and evidence tables with forced RLS and narrow application grants. Existing article IDs, tax classes, documents and financial entries require no rewrite. Keep the current migration and grant runner during any app-image rollback so the new table permissions remain correct. Disable the project gates to stop new exemption decisions and external checks while retaining finalized invoices and evidence. Before production, verify the migration hashes, restore procedure, synthetic issuance, evidence access and feature-off behavior.

Official references include the [Commission's Taxes in Europe database](https://ec.europa.eu/taxation_customs/tedb/), [EU VAT rates](https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm), [Swiss VAT rates](https://www.estv.admin.ch/de/mwst-steuersaetze-schweiz), [UK VAT rates](https://www.gov.uk/vat-rates), [Norwegian VAT rates](https://www.skatteetaten.no/en/Rates/Value-added-tax/), [VIES](https://europa.eu/youreurope/business/finance-and-tax/vat/check-vat-number-vies/index_en.htm), the [German intra-Community supply rules](https://www.gesetze-im-internet.de/ustg_1980/__6a.html) and the [German export rules](https://www.gesetze-im-internet.de/ustg_1980/__6.html).

## Local acceptance

- Both additive migrations were replayed on an isolated PostgreSQL worktree database. The grants and forced-RLS matrix passed with real application and auth roles.
- Chromium exercised all 30 standard rates, Austria's reduced-rate choices, and custom-rate and article-assignment persistence. A separate Chromium case applied Germany's 19% and Austria's 20% in a real order editor and verified the saved tax context.
- A Chromium export case kept invoice review blocked without evidence and opened review with EUR 200.00 net, EUR 0.00 VAT and EUR 200.00 gross after confirming a synthetic file. Integration tests issued both export and intra-Community invoices, covered missing and invalid evidence, and blocked an invoice when the applicable country rate changed before delivery.
- VIES responses were simulated with synthetic data. No production project or external VAT validation was activated.
