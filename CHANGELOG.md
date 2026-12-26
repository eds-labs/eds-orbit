# Changelog

Alle wesentlichen Änderungen am Codex Project Framework werden in dieser Datei dokumentiert. Das Format orientiert sich an Keep a Changelog; Versionen folgen Semantic Versioning.

## [Unreleased]

### Added

- Analytics AP05 records daily Orbit and saved Matomo comparisons, checks coverage and confirmed business outcomes, and requires current site-scoped acceptance evidence for a protected Native provider selection.

- Native Analytics AP01–AP04 adds consented site-local session measurement, confirmed business conversions, stored Matomo comparisons, data-quality diagnostics, a shared UTM catalogue, and versioned attribution in the UI, API and MCP. Existing provider bindings remain available.

- AP08-WF.04 shares parcel, label, tracking and handover actions between Dispatch and delivery notes. Carrier automation uses the test adapter.
- AP08-WF.05 adds versioned order review rules, simulation, a review queue and guarded native order release. The workflow starts in review mode.

- AP08 Sales document workflow acceptance for the linked offer, confirmation,
  delivery and invoice journey, including pinned PDF output, reviewed email
  and tenant/license regressions.

- Orbit ERP adds project-scoped CSV import and export with reusable field mappings, checked updates, standard ERP price approvals, and warehouse opening stock and stock corrections. The pilot is off until a project is explicitly enabled.

- Orbit ERP PR07.6 orders the ERP sidebar by workflow and adds direct access to article, supplier and customer workspaces. Existing favorites, partner records and deep links keep their stable targets.

- Orbit ERP PR07 unifies article pricing navigation, updates versioned Studio layout profiles and standard translations, and opens revisioned Sales and supplier prices in full article details and Quick edit.

- Orbit ERP pricing PR01–PR06 adds revisioned Sales lists and conditions, supplier prices and cost bases, native document pricing, article calculations, approved bulk price changes, Studio integration, scoped MCP tools and Commerce delivery. Existing document decisions retain their historical values.

- Orbit ERP AP08 v2.0 adds native Sales order, fulfilment, invoicing, return and approval workflows with Orbit Studio integration. Commerce order import and cross-channel reservation are deferred pending the AP06 provider contracts.

- Reproducible Knowledge evaluation runs, owner-only case and source diagnostics, and provider-free MCP reads.

- Native LinkedIn Company Page publishing, resumable YouTube uploads, and a manual TikTok handoff with optional inbox delivery. Videos stay project-scoped in encrypted object storage.

- MCP 2.0 delegated work orders with durable task/result/cancellation tools, native Orbit Chat visibility and standard resource notifications
- 24 native Support, Marketing and Knowledge read/approval tools plus a connection-owned action-result tool, reusing existing module services, jobs and owner approvals
- Optional `orbit:write` and `orbit:support` consent, delegated permission/budget checks, privacy lifecycle tests and opt-in `ORBIT_MCP_TASKS` (default false); no new migration or dependency

- Anthropic Claude as a second runtime AI provider behind the shared AI functions (Messages API, SDK 0.135.0): chat, specialists, support and drafts run on Claude when their route names a Claude model; prompt caching, strict tools, structured outputs, hosted web search, refusal and cut-off handling
- Model registry, dated Claude model and price suggestion, Anthropic tier models and default provider, owner action `ai-provider-configure`
- Per-project Claude credit budget with two warnings and an internal stop per billing period (anchor day), enforced in `reserve` for every Anthropic reservation; `GET /ai-budget`, `ai-cost?groupBy=provider`, attention item `platform_provider_budget`
- Owner-approved fallback to the OpenAI tier when the Claude budget stops a call (off by default)
- Settings → AI: providers, models, budget, usage and costs

### Fixed

- Show imported Search Console totals with explicit day coverage in the SEO dashboard, reuse one property check per request, and load the detailed search report near the viewport.

- Count successful Knowledge negative controls correctly and verify current embeddings and paid receipts before index activation or rollback.

- Open affected assignment runs directly from Marketing status warnings, explain retry availability, and exclude attempts superseded by a retry from the warning count.
- Give encrypted Orbit backups 4 GiB of temporary space for the database dump and its encrypted copy.

### Security

- Update the existing transitive cross-spawn override to 7.1.1 for GHSA-w3gc-668g-rf8f.

## [0.1.0-rc.1] - 2026-09-17

### Added

- EDS Orbit as a self-hosted marketing workspace with Next.js, Fastify, PostgreSQL/pgvector and a separate BullMQ worker
- Project isolation with Better Auth, restricted database roles and FORCE RLS
- Knowledge Layer with versioned sources, Structured Facts, hybrid retrieval, index generations and evaluation gates
- Bounded missions, versioned approvals, test publishing, connector adapters, Marketing Memory and Operations views
- Isolated standalone/shared-host Compose topologies plus operations, upgrade and connector runbooks

### Verified

- 253 application tests, 12 framework tests and four browser workflows against the production build
- Fresh Linux ARM64 container acceptance for standalone and shared host, including HTTPS, roles, resource limits and worker recovery

### Security

- Observe/test mode by default, external writes disabled and no runtime credentials embedded
- No real provider or paid model calls in this release

## [1.1.0] - 2026-07-23

### Added

- Ausführbare GitHub-CI für Framework-Prüfung und Unit-Tests
- Formale Schemas für Framework-Version, Projektprofil und Stack-Presets
- Desktop-App-Profil und vollständiges Browser-Extension-Routing
- Git-Hygiene über `.gitignore`
- Automatisierte Tests für Validator und Generator-Scripts
- Nicht überschreibender Framework-Installer mit Dry-Run
- Contribution- und Security-Dokumentation

### Changed

- Projektprofil auf vollständig neutrale Platzhalter umgestellt
- Validator um Versionsabgleich, vollständige YAML-/Schema-Prüfung und Backtick-Pfadprüfung erweitert

## [1.0.0] - 2026-07-22

### Added

- Erstintegration von Agentic Scaffold, Stack Presets und Operational Governance
