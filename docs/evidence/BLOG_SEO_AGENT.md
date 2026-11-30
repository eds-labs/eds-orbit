# Blog & SEO agent — local validation

Date: 2026-11-30. Final base: `a934519f` (`origin/main` integrated without conflicts).
Worktree: `codex/orbit-blog-seo-agent`. Risk: high. Environment: local.
No production configuration, activation, model call, image generation or publishing
was performed. The worker test uses a scripted provider and synthetic projects.

## Implementation

The reusable CMS template and guided setup use module contributions. Optional
configuration is validated by the owning template; the platform does not import
CMS code. Selected site/languages are checked again for writes. The existing
agent scheduler, scope intersection, budgets, pause/cancel and versioned activation
remain the execution host. There are no new production dependencies or migrations.

Meaningful acceptance covers two independent organizations/projects, workshop
content in English/German and garden content in French/Spanish. The worker test
calls the real work-order handler, verifies the 7,000-token route, exact agent
attribution, steps, scoped context and settled synthetic costs. Optional image
requests remain pending, reuse a repeated request, and make no provider call.

## Security and correctness review

| Concern | Review / test |
|---|---|
| Project separation | Foreign site, draft and translation parent rejected; two separate project fixtures |
| Selected site/language | Server checks on create, update, proposal and context language filter |
| Current access | Standard agent tool authorization plus both people’s current Knowledge role; revoked requester role rejected |
| Source use | Public/model rights, current generation, validity, conflicts, active source, Marketing audience and configured source restriction |
| Stale approvals | Content evidence plus immutable revision evidence; new evidence on unchanged wording cannot refresh old approval |
| Replay/concurrency | Per-agent/work-order input hash, draft version checks and translation-group lock |
| Publishing | Existing exact-content CMS action and native Social draft approval; no direct publish/schedule tool in the template |
| Costs | Native text reservation/settlement, configured output bound through provider fallback, separate exact image-cost decision |
| Untrusted text | Locked instructions, bounded research, safe inline links; raw HTML remains text |
| Compatibility | Optional config fields preserve legacy hashes; default full CMS reads retained; new compact reads are opt-in |

The factual relevance of model-selected evidence and semantic topic duplication
remain editorial checks. Synthetic fixtures do not prove real article quality,
real provider latency, translated prose or SEO improvement. Existing image import
is tested elsewhere; this feature explicitly leaves generated-image review/import
to a person. Source facts return up to twenty matching records per query,
with a truncation indicator and focused key/phrase/language filtering.

## Checks

- Final focused API/UI regression on the integrated base: 180 tests in 13 files
  passed, including CMS, configured agents, model routing, Social, Matomo, module
  contributions, setup and builder validation.
- Browser: 2 tests passed again against the integrated production build, using
  synthetic independent projects at 320, 390, 759, 761,
  1440 and 2560 pixels. Checked form validation, website-specific languages,
  optional capabilities, reachable create action, no horizontal page overflow,
  saved draft payload and reload. Screenshots are local `.runtime/blog-seo-*.png`.
- `pnpm lint`: passed, including zero new import-boundary violations.
- `pnpm typecheck`: passed.
- `pnpm build`: passed, including production web compilation and typecheck.
  Lint, typecheck and build were repeated successfully after the final code changes.
- OpenAPI/client generation: passed; no generated contract diff. The existing
  generator must load `ORBIT_CONFIG_FILE` before its static server import, so
  the validation preloaded that local configuration before invoking the script.
- `git diff --check`: passed.
- A broad 733-file run on the preceding base was interrupted after approximately
  40 minutes to integrate the new upstream Work release. It had started before
  the last filter/access changes and reported two Matomo failures (including a
  30-second timeout) and one fact-filter failure. Fresh runs of those suites
  passed (24 Matomo tests and 12 agent tests), and both also passed in the final
  180-test run above. No successful complete repository-wide run is claimed.

The first broad validation attempts were interrupted by local disk exhaustion,
which also stopped Docker. Only reproducible npm/pnpm and old Next build caches
were removed; no project content or database volume was deleted. Docker and the
two existing local database/cache containers were restarted. Subsequent focused
SQL validation passed. Worktree tests use their own database and queue namespace.
The upstream Work migration was subsequently applied only to that isolated test
database; this feature itself adds no migration.

## Deployment and rollback

Local code only; this is not live acceptance. A push to `main` automatically
ships production, so it requires the repository’s explicit deployment approval.
After release, test template availability and setup with the intended project;
agent activation, a paid pilot and actual article publication remain separate
recorded decisions. Revert the feature commit after pausing affected agents;
retain drafts, approvals and execution history. No database rollback is required.
