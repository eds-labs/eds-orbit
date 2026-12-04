# AP02 remaining implementation

The latest local checkpoint has 110 of 157 primary IDs verified across all four layers. 16 IDs have incomplete coverage and 31 have every layer missing.
This ledger groups the outstanding work by the source that must own the implementation. The [four-layer matrix](ap02-status-matrix.md) retains the exact states and the [progress log](ap02-progress.md#ap02-acceptance-checkpoint--2026-12-04) links the running evidence.

The supplier billing snapshot requires an authorized Finance payable source and exact purchase-to-invoice handoff. The customer, supplier, debtor and creditor number tools accept explicit legacy assignments. Existing customer and supplier returns keep their saved addresses and issued records.

Finance settlements need authoritative invoice and receipt matching, amount and tax rounding, partial settlements and exactly-once corrections. Hold credit decisions and payment-instrument workflows until the owning policies and real consumers exist. For provider tests obtain endpoint and authentication details, a partner format, replay examples and operational authorization.

## Partner lifecycle, document snapshots and contact audiences

Source owners are CRM, Sales, Purchasing and Logistics.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-070 Lösch- und Sperrstatus | CRM blocking now prevents fresh native Sales and Purchasing commitments while preserving existing records and controlled fulfillment. Privacy purpose, retention, erasure and policy for other source modules remain open. |
| LIE-006 Adressen | Warehouse purchase and supplier-return records preserve their exact CRM address snapshots under current source authorization. The return destination country must match the selected address. A Finance payable address and purchase-invoice handoff remain open. |

## Customer and supplier accounting and tax

Source owners are Finance, Sales and Purchasing.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-028 USt-IdNr. | Distinguish VAT ID from national tax number, jurisdiction, verification and user entry; current CRM UI posts only name/roles. |
| KUN-029 Steuernummer | Define tax-number type, tenant access, validation and CRM editor without overloading taxId. |
| KUN-030 Steuerkategorie | Define authorized tax classifications, versioned rule inputs and defaults without mutating issued snapshots. |
| KUN-031 Steuerbefreiungsgrund | Persist validated reason and freeze it in documents where required; design different jurisdictions separately. |
| KUN-041 Kreditlimit | Decide cap currency, effective dates, role and authorization of release/override. |
| KUN-042 Kreditsperre | Define customer order gate with reason, concurrent exposure check, approvals and audit. |
| KUN-043 Mahnstopp | Define reminder/hold workflow, reason, expiry and notification boundary. |
| LIE-012 USt-IdNr. | Validate VAT ID with country/type; supplier view/editor and exact evidence missing. |
| LIE-013 Steuerkategorie | Define supplier tax rules/defaults and freeze applied tax in procurement/finance documents. |
| KUN-038 Skonto | The pinned Sales discount is visible in the offer, issued order and invoice, including new immutable invoice PDFs. The Finance settlement rule for actual early payments remains open. |
| LIE-015 Skonto | Warehouse purchase drafts and issued orders display the saved Finance rate and qualifying number of days. Payable and tax adjustment, matching against the native purchase and exactly-once settlement remain open. |
| STD-007 Zahlungsbedingungen | Net terms and one early-discount schedule are implemented and tested. Installment schedules remain open. |

## Personal, tax-adjacent and payment-instrument data

Source owners are Finance, CRM, Marketing and privacy.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-015 Geburtsdatum (optional, Zweck und Rechtsgrundlage prüfen) | Confirm need, purpose, access and retention before adding optional birth date. |
| KUN-044 Bankverbindungen | No customer bank-account relation. Assess access and need before collecting sensitive banking data. |
| KUN-045 SEPA-Mandate | Define separate mandate lifecycle, authority, version and revocation without widening access. |
| KUN-068 Einwilligungen | Design purpose, channel, consent evidence and revocation/access handling with applicable policy. |
| KUN-069 Newsletterstatus | Define external source, subscription purpose, effective source of truth and opt-out sync. |
| LIE-018 IBAN | Define protected supplier bank account relation, verified change workflow and audit, before collecting IBAN. |
| LIE-019 BIC | Add optional verified BIC with relevant country/instrument constraints if required. |
| LIE-020 Kontoinhaber | Persist account holder on verified supplier bank relation, restrict display and log only identifiers. |

## Sales price authority

Source owners are AP03 pricing.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-033 Preisliste | Add scoped customer/list relation and precedence resolution in AP03. |
| KUN-034 Individueller Rabatt | Customer-specific discount rule, bounds, precedence, approval and snapshot are absent. |
| KUN-035 Sonderpreise | Persist negotiated rule scope and period, define override precedence and snapshot. |

## Delivery instructions, agreements and terms

Source owners are AP04 Logistics, Sales, Purchasing and Contracts.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-046 Standardversandart | Bind an optional eligible service to the customer only after the logistics rule model is known. |
| KUN-047 Lieferbedingungen | Define default and per-order override; retain agreed terms on documents. |
| KUN-048 Versandhinweise | Define instructions with edit/view privacy and whether an order snapshots them. |
| LIE-029 Lieferbedingungen | Create reusable supplier delivery conditions with order snapshot where applicable. |
| STD-016 Incoterms | Agree coded version/term and named place, then carry them as a historical commercial snapshot to purchasing/sales. |

## External supplier feeds

Source owners are Purchasing integration and actual supplier operators.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| LIE-034 API-Anbindung | Versioned local API response fixtures are run by the native Purchasing scheduler and worker. Concrete provider API and live connectivity remain open. |
| LIE-037 FTP/SFTP | Versioned local SFTP fixtures exercise download, temporary failure and terminal refusal under the existing scoped scheduler. Real connection and authentication remain open. |
| LIE-038 EDI | Versioned local EDI delivery fixtures ingest normalized CSV or XML bytes through the native worker. Concrete message profiles and transport remain open. |
| LIE-039 Automatischer Import von Lieferantenpreislisten | Direct and simulated API/SFTP/EDI fixtures prepare scoped price packages with exact payload deduplication, separate approval and native application. Live fetch remains open. |
| LIE-040 Automatische Bestandsaktualisierung | Separate external stock records, freshness, ordering and automatic CSV/XML ingestion are verified with local transport fixtures. Live supplier connectivity remains open. |

## Partner fields and classification

Source owners are AP05, CRM and Purchasing.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-071 Eigene Felder | AP05 must supply typed partner field definitions, authorized values, validation and lifecycle. |
| KUN-072 Tags | Use the existing ERP taxonomy after a scoped AP05 partner-domain policy and typed assignment are approved. |
| LIE-055 Eigene Felder | AP05 must supply typed partner field definitions, authorized values, validation and lifecycle. |
| LIE-056 Tags | Use the existing ERP taxonomy after a scoped AP05 partner-domain policy and typed assignment are approved. |

## Shop and channel history

Source owners are AP06 Commerce.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-065 Externe Kunden-IDs | AP06 Commerce must own scoped source/account/channel-to-partner mappings with conflict and privacy rules. |
| KUN-066 Verkaufskanäle | AP06 Commerce must own configured sales channels and permitted partner/channel relationships. |
| KUN-067 Bestellhistorie | Native Sales customer orders and Purchasing supplier orders now have exact drilldown. External shop orders require the AP06 scoped partner/channel mapping. |

## Representatives, support service and supplier quality

Source owners are AP07, Purchasing and Quality.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-049 Vertreter | AP07 must supply an authorized, effective-dated Representatives-to-partner assignment. Work and Sales memberships do not supply that relationship. |
| KUN-062 Reparaturen | AP07 Service must own repair records, their source roles and partner, product and serial references. |
| KUN-063 Garantiefälle | AP07 Service must own warranty cases and versioned policy, originating order/item and repair links. |
| LIE-053 Qualität | Native Quality checks need approved linkage to supplier/order/receipt or item and a defined pass-rate denominator. Returns alone do not measure supplier quality. |

## Authorized mail association

Source owners are Webmail and CRM.

| Requirement | Outstanding work and acceptance prerequisite |
| --- | --- |
| KUN-053 E-Mails | Webmail supports mailbox grants and sessions. A permission-checked stable message linkage and exact source open across mailbox item changes remain required. |
