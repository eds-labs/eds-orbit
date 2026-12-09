# Orbit Studio 01 implementation plan

## Repository baseline

Repository baseline `29f46a33` on 2026-12-09. Primary framework profile is
full-stack SaaS, with the backend API and web frontend profiles. Keep Orbit's
`web-next-custom-postgres` stack. The existing session boundary, module guards
and PostgreSQL operations already solve the tenancy and operational needs of the
feature. Building a separate editor service would add a session and persistence
boundary to the same workflow.

| Area | Owning implementation and implications |
| --- | --- |
| Frontend | `apps/web` uses Next.js 16.4.5 App Router, React and React DOM 19.3.0, TypeScript, Tailwind 4, local form primitives and scoped CSS. It consumes authenticated API routes through Orbit's web API client. |
| Runtime and package manager | `.nvmrc` pins Node 24.18.0. Root package manifest pins pnpm 11.19.0. Keep Puck in the web importer and lock its dependency graph. |
| ERP record form | `inventory/article-view.tsx` mounts the full article workspace and uses `useInventoryArticleDraft`. `article-details.tsx` composes controlled inputs, separate article sections and existing navigation/transition guards. The list quick pane shares record and draft infrastructure. |
| Supported scope | Full article details, General master-data fields. Identity and base unit are linked to stock positions and are read-only here. Name is required, GTIN has checksum and legacy-value handling, and manufacturer and classification controls already have their own bindings. The eight selected fields are SKU, base unit, name, EAN/GTIN, manufacturer, brand, manufacturer part number and condition (ART-001–003, ART-005–007, ART-017 and ART-025). |
| Validation and persistence | The article draft builds versioned, sparse changes. Inventory route contracts use Zod and call service logic inside the project module and write guards. Save failures, read-only presentation and category/stock flows remain owned by Inventory. |
| Project context | The API derives the workspace and project from the authorized session and project route. Project settings and record navigation carry the active project. Layouts use the workspace/project pair plus a registered view key. |
| Licensing and RBAC | The module catalog and server activation checks distinguish installation availability, organization entitlements and activation, project activation and effective per-member module rights. A Studio feature/entitlement gates design capabilities. The runtime of an authorized Inventory view must continue to resolve its published layout without designer access. |
| Feature flags | API config already supports installation features. Start `ORBIT_STUDIO_ARTICLE` disabled, and use backend-derived capability state in navigation and record links. |
| Database and audit | Prisma schema and append-only SQL migrations live in `packages/db`. Project-scoped transactions, composite foreign keys, explicit grants, forced RLS and content-free audit events are established patterns. |
| Existing UI configuration | Project home layouts and personal list preferences have separate contracts. Inventory list preferences key columns and sorts by project/user/list. Those preferences can inform defensive loading but do not grant publication authority or hold a shared form layout. |
| UI implementation rules | Apply the [design system](../DESIGN_SYSTEM.md), [Orbit UI/UX skill](../../.agents/skills/orbit-ui-ux/SKILL.md), and [ERP UI skill](../../.agents/skills/orbit-erp-ui/SKILL.md). Preserve article deep links, record navigation, saved list context and keyboard/focus behavior. |

## Integration design

Use an Orbit-owned, versioned JSON tree. Stable field identifiers reference
registry entries that describe safe presentation and point to code-owned
bindings. A generic component registry declares the permitted layout elements
and properties. Parse the tree against the view registry, enforce bounded
length/depth and unique instances, and require the fields needed in the enabled
form modes. Allow only specific presentation overrides as escaped React text.

Use the Puck editor and renderer from the published `@puckeditor/core` stable
release 0.24.2. The release declares React 18/19 compatibility. Confirm import,
editing, rendering, stylesheet behavior and production build with Orbit's pinned
runtime. Keep Puck conversion in the lazy-loaded web designer. The article
runtime renders the canonical tree through Orbit controls and its active draft
context. A code-owned default and the existing form are available to resolve
missing or invalid layout data. A compatibility failure in Puck's nested
rendering would favor keeping the same Orbit contract and using the existing
`@dnd-kit` primitives to build a narrower rearrangement UI.

An authorized designer edits a draft in the active project. Store Layout
revisions in PostgreSQL with optimistic concurrency. Publish and restore in a
single transaction with the audit event. Keep earlier revisions available and
resolve only the current published revision for runtime. Keep normal article
writes with the original Inventory routes. The designer uses synthetic
read-only example values.

## Puck compatibility checkpoint

The published 0.24.2 package loaded under Orbit's React 19.3.0 and Node
24.18.0. The `Render` server-rendering probe returned the expected markup for
a registered component. Pin the Puck dependencies in the existing lockfile.
Two scoped Tiptap overrides keep the HTML and text-align packages on the same
version as their existing Orbit peers. Omit the Puck CLI via a scoped package
override because the web editor uses the library entry point. The browser
check covers mount, designer operations and the absence of requests to Puck
services.

## Risk, test strategy and rollback

Risk is high because the feature adds tenant-specific persistence and grants
shared publishing authority. Implementation and acceptance run in the isolated
local worktree and its own test database. Use the feature flag to take the
reference integration out of service while preserving layout history. The
database change is additive and should require no article backfill. Apply schema
before enabling the feature. Retain the layout tables during application rollback.
An eventual production release must follow Orbit's schema approval and
migration preflight workflow.

| Risk | Control and verification |
| --- | --- |
| Cross-workspace or cross-project disclosure | Resolve the tenant from membership, scope every query, enforce database policy, and test requests with a different project and workspace. |
| Unauthorized or lost changes | Gate design, publish and restore in the API. Verify concurrent revision conflicts, transactional audit and visibility after a reload. |
| Incompatible or manipulated trees | Reject unknown fields, components, properties, missing required fields, duplicates and over-limit shapes. Resolve to the delivered form if a stored revision is unusable. |
| Omitted input overwrites existing article data | Retain controlled inputs and sparse draft saves. Test saving a visible field while an existing hidden optional field keeps its value. |
| Exposure of article or integration data to editor code | Use synthetic preview data and the self-hosted package. Observe browser requests and run the visual workflow without a third-party service. |
| Regressions at breakpoints or with keyboard | Exercise desktop, tablet and handset widths, keyboard and drag interactions, draft warnings and design/runtime fidelity. Preserve existing record saves and navigation with the feature disabled. |

Execute the existing lint, typecheck, unit, relevant integration and build
gates. Capture browser evidence for the editor and an article rendered with a
published layout. Record actual verification in the acceptance report.
