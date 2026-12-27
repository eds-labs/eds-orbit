# Required Checks

EDS Orbit uses direct commits and pushes to `main` by Mario's instruction of 2026-10-19. These are local validation requirements; GitHub CI remains background feedback and is not a required merge or push gate.

## Lokale Mindestprüfungen vor direktem Push auf main

- Lint
- Typecheck/Compile
- Unit Tests
- Build
- `pnpm design:delivery` on the clean, committed candidate after integrating the current `origin/main`. The command verifies the remote tip and runs the same versioned checker as lint and CI. The design inventory job on a main push uses the event's previous commit for its trusted policy and baseline. The current report policy records design findings without failing delivery. Review changes to the checker, tokens, policy, baseline, exceptions, and CI wiring in the delivery diff. Record the candidate SHA and the result.

## Je nach Änderung zusätzlich

- DB Migration Test
- Integration Tests
- E2E Smoke Tests
- API Contract Tests
- Security Tests
- Visual Regression Tests
- Mobile Build
- Desktop Packaging

## High/Critical Risk

Bei High/Critical Risk darf Codex nicht nur sagen "sieht gut aus". Es muss konkrete Checks nennen, die gelaufen sind oder noch laufen müssen.
