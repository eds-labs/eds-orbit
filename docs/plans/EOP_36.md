# EOP #36 — sales and internal operations pilot

## Change plan

Risk: critical domain (invoice issuance and HR), local isolated implementation and synthetic acceptance only. Primary profile: fullstack SaaS, with backend/API, migration and web profiles. Retain `web-next-custom-postgres`; a separate ERP would duplicate Finance and customer identities.

Read EDS-Labs/EOP tasks #36, #13, #22, #21, #26, #27, #29 and #30 on 2026-11-30. Finance owns the sales, inventory, commercial contract and managed subscription pilot slices. Work owns attendance, equipment and quality. Reuse Finance journal, payments, credits, CRM, released document versions and Work tasks.

1. Add relational records, composite tenant foreign keys, FORCE RLS and append-only snapshots. Use existing project transactions for stock, numbering and handoff serialization.
2. Release selected issuer fields in an owner-only action, selecting bank accounts by ID and confirming contact text. Pin issuer, customer and quantities at issuance.
3. Accept five units, reserve, deliver three, issue exactly three, retain two outstanding. Repeat and race handoffs; reconcile partial payment and credit with Finance.
4. Accept separate attendance/correction, contract amendment, ten-seat subscription/period, equipment history and quality/effectiveness cases.
5. Add native views and authenticated acceptance; run permission/cross-project negatives, lint, typecheck, test and build.

## Pilot inputs

Mario rejected the provisional Germany/B2B scenario and requested selected bank/contact fields. Confirmed: B2B and B2C, EUR and USD initially with an extensible currency registry, configurable tax with 19% in the pilot and 480 scheduled minutes. Jurisdiction and personnel location/time zone remain unspecified; Europe/Berlin is a technical DST fixture only. Technical fixtures demonstrate arithmetic only. No jurisdictional compliance or production invoice approval is inferred.

## Threats and verification

Stable persisted keys and database uniqueness protect retries. Composite FKs, scoped queries and RLS protect tenant references. Explicit issuer allowlists preserve owner-only company data. HR grants are separate from project roles; personnel data has additional reader RLS and no generic search/export contribution. Frozen revisions preserve historical evidence. Superseding a contract cancels its pending reminder atomically; workers recheck current revision and recipient membership.

## Deployment and rollback

The additive migration and grants precede the application; no backfill or deletion. Production schema approval/deployment retain the separate AGENTS.md authorization requirement. A push to main deploys production, so prepare a verified local commit first. Roll back code while retaining snapshots, HR history and policies. Existing Finance credits/reversals remain authoritative.
