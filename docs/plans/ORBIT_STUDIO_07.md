# Orbit Studio 07 · Business partners, customers and suppliers

The local starting point for `codex/orbit-studio-07` is `ee0a6ba3`. On December
10, 2026, both the local AP06 branch and GitHub's main ref pointed to that
commit. Its ancestry contains the full AP05 checkpoint `96e2f44c` and all three
AP06 commits. Work takes place in a dedicated local worktree.

## Baseline and implementation order

Review the AP02.1–AP02.9 package notes, the AP02 UX verification, final review and
status matrix against the AP06 source. The pre-integration inventories record
native functionality and storage. An ERP requirement marked open remains open
unless a separate business implementation and verification closes it.

1. Establish the CRM inventory, shared layout integration, independent partner
   detail and quick editor, and regression coverage for previous Studio pilots.
2. Connect the native Sales customer list, versioned draft and section editor.
3. Connect the native Purchasing supplier list, versioned draft and procurement
   panels. Keep explicit approvals and native worker operations in their owner.
4. Verify profiles, feature combinations, domain and tenant access, regression,
   responsive operation and performance. Publish the local coverage and future
   integration guide in the repository.

## Local risk and recovery

Risk is high because these screens handle partner PII and selectively expose
permissioned source panels. Web frontend is the primary application profile and
fullstack SaaS supplies tenant and licensing checks. The existing Next.js,
Fastify, Postgres and Studio stack stays in place. The main risks are cross-module
data disclosure, linking to another project's object, navigating away from a
dirty draft and invoking source operations from the designer.

The owning API authorizes reads and writes again. Studio restricts its allowlist
to registered fields and panels. Designers use synthetic metadata, and the domain
workspaces supply live renderers only for their own authorized contexts.
Server-side list paging and scoped preferences remain in the native paths.
Shared CRM IDs link independent Sales and Purchasing records. Profile selection
and layout application are presentation operations. API mutation routes, native
duplicates and numbering, references, snapshots and data retention remain with
their respective owners.

Use synthetic fixtures and isolated local PostgreSQL and Redis. Validate
individual feature-off paths, API denial and commercial data redaction, old
layout compatibility, draft transitions, role and license combinations, and
existing AP01–AP06 and ERP AP02 regressions. Independently disable the affected
reference flag to recover a native view. Layout revisions and partner data
remain available in their existing stores. The native fallback and configuration
are verified locally before an acceptance claim.

## Catalogs and local acceptance

- [Machine-readable coverage, fields, components and tables](../erp/requirements/orbit-studio-07-coverage.json)
- [CRM baseline](../erp/requirements/orbit-studio-07-crm-inventory.json)
- [Sales baseline](../erp/requirements/orbit-studio-07-sales-inventory.json) and [mapping](../erp/requirements/orbit-studio-07-sales-crosswalk.json)
- [Purchasing baseline](../erp/requirements/orbit-studio-07-purchasing-inventory.json) and [mapping](../erp/requirements/orbit-studio-07-purchasing-crosswalk.json)
- [ERP AP08 and future view integration](../erp/requirements/orbit-studio-07-integration-guide.md)

Use Node 24 and the repository's pinned pnpm. Run all browser and API checks
against local endpoints using newly generated test credentials, a dedicated
Postgres database, and a distinct Redis instance or assigned logical database.
Do not start a build that regenerates Prisma while any Vitest process needs it.

1. With the local test database credentials configured, run
   `node --env-file="$ORBIT_CONFIG_FILE" --import tsx scripts/test-db-for-worktree.ts`.
2. Run `corepack pnpm build` and
   `node --import tsx scripts/studio-partner-coverage.ts --check`.
3. Run browser fixtures via
   `ORBIT_CONFIG_FILE=/path/to/local-test.env E2E_STUDIO=partners E2E_STUDIO_PRODUCTION=1 corepack pnpm test:e2e:sidebar`.
   Use `E2E_STUDIO_PARTNER_REFERENCES=crm`, `customers`, or `suppliers` to
   activate one reference. An empty value exercises the native paths.
   `E2E_STUDIO_PARTNER_PROFILES=0` disables the profile resolver for the new
   views. `E2E_STUDIO_PARTNER_NATIVE=1` selects the native AP02 regression
   suites. `PLAYWRIGHT_BROWSER=webkit` selects WebKit.
4. With all references enabled, select one shared business partner, open both
   profiles, and verify that the IDs and numbers remain distinct. Edit through
   the quick and full views, switch layouts, inspect the appropriate native
   write, and reload the record. Check drafts on cancellation and role loss.
5. Preview all three domains in Studio, independently publish and restore a
   layout, and test personal table columns. Test authorization with the
   respective module disabled, a read-only Purchasing actor and a separate
   project and organization.
6. Run `E2E_STUDIO_PARTNER_PERF=1` with the all-reference Chromium scenario for
   the repeatable synthetic navigation sample. Browser screenshots and
   benchmark JSON are written under `.runtime/studio07-evidence/`.

The Purchasing test fixture uses a local synthetic grant. Imports, price list
releases, outbound supplier transmissions and order issuance are not executed
by the designer. Historical source and approval behavior remains in the relevant
AP02 native regression suites.

## Domain limits retained in AP07

The Sales history projection uses the existing company-to-partner link.
A newly registered native Sales customer can be used in offers, but the
existing cross-document history endpoint reports an unavailable projection
where the canonical partner has no legacy CRM company link. The linked
synthetic history fixture exercises authorized documents during acceptance.
Consolidating native and legacy history linkage belongs to a Sales domain
change with its own migration and historical document verification.

The workspaces use the current authorized detail projection, so very large CRM
address and contact sets are still returned together by the owning API.
Specialized price edition lines, import diffs and source revision editors
keep their protected native surfaces. Available specialized interactions
use their own explicit save or approval, and report their own success or
failure. The CRM partner, Sales profile and Purchasing profile are saved
independently.

The native Purchasing payment term and method controls also retain their
320 px layout in WebKit. A pre-existing overflow occurred when WebKit added
long option text to the surrounding label's scrollable width despite a fitted
select box. The two native controls clip the displayed text at the select
boundary. The option list, focus and persisted choice continue to use the
same control and contract.
