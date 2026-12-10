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
