# Orbit Native Analytics

Status: AP01–AP04 implemented and deployed; FamilyPlan consented parallel pilot active (2026-12-16). Seven complete real comparison days and primary-provider approval remain pending. See [production release](PRODUCTION_RELEASE.md).
Baseline: origin/main `b1bf1fe28a84e0dad4959a1dbc17744670ea2475`, inspected 2026-12-16.
Branch: `codex/orbit-native-analytics`. The website checkout is not the target.

## Delivery sequence

1. [Repository Matomo inventory](REPOSITORY_MATOMO.md), [platform inventory](REPOSITORY_PLATFORM.md), [UI inventory](REPOSITORY_UI.md).
2. [Architecture and safety decisions](ARCHITECTURE.md).
3. [AP01: core and tracking](AP01.md).
4. [AP02: engine and UI](AP02.md), only after AP01 acceptance.
5. [AP03: integrations and conversions](AP03.md), only after AP02 acceptance.
6. [AP04: migration and release](AP04.md), only after AP03 acceptance.

The original [owner brief](USER_BRIEF.de.md) is authoritative. Checklists are acceptance requirements, not claims of implementation. Local implementation is authorized. Production deployment, live tracking and provider switching require separate approval. In particular, do not push to main: this repository auto-deploys main. No Matomo shutdown is authorized. No real provider requests or production database operations are part of local verification.

## Risk and workflow

High risk, local environment. Primary profile: fullstack SaaS; supplementary backend API/data pipeline. Feature and migration workflows. Use repository `agentic-feature`, `orbit-ui-ux` for UI, and security/data-safety gates. Keep the existing web-next-custom-postgres preset (TypeScript/Fastify/PostgreSQL), with a separately deployed ingestion process. No new third-party dependencies needed for the initial collector. Run pinned Node 24.18.0, frozen pnpm dependencies, isolated worktree database setup, lint, typecheck, unit/integration suites, build and affected browser tests. Tests that skip are not acceptance evidence.

## State distinctions

Implemented, locally tested, committed, merged, deployed, enabled and live-accepted are distinct. Seven complete days of FamilyPlan comparison and explicit primary-provider approval cannot be replaced by synthetic tests or a documentation checkbox.

Local delivery: AP01 `827a62cc`, AP02 `e3c16ea9`, AP03 `6a23e983`; AP04 is the subsequent local commit. FamilyPlan disabled pilot: `3a5a0a06` in its separate repository. See [release plan](RELEASE_PLAN.md) for the concrete remaining decisions.
