# Blog & SEO agent

The `cms.blog_seo` template is a native configured agent. It is available in any
project with Content and the agent platform enabled. There is no FamilyPlan,
EDS Labs, uLiquid, domain or language pair embedded in the implementation.

## Project setup

1. Enable Content and Knowledge for the project, and connect its website in
   Content settings. Use the existing agent-platform and agent-automation flags,
   project entitlements, model routing and spending policy.
2. Open **Content → Blog & SEO agent**, or **Agents → New agent → Blog & SEO**.
3. Select exactly one website, up to three of its supported languages, audience,
   topic fields, voice and article length. The first language is the source for
   linked translations. Another website can use another agent in the same project.
4. Choose optional SEO reports, up to three external searches per execution,
   images, Social proposals and CMS publication proposals. Unavailable optional
   tools cannot be selected. Knowledge can be removed in advanced settings when
   only general editorial content is wanted; the agent then receives no product facts.
5. Review the budget, save a draft, then review and activate that saved version.
   Activation is an owner decision. Defaults: manual execution, USD 1 per text run,
   USD 10 per month, three runs/day, one concurrent run, eight model calls,
   sixteen tool calls, five minutes and 7,000 output tokens/call. These are caps,
   not cost estimates or automatic permission to spend. The project spending
   mandate and provider budgets still apply. Advanced settings reuse existing
   schedules, pausing, current rights checks and execution history.

A useful first goal is “Prepare one article from our topic fields in the selected
languages; keep it as drafts.” A performance-review goal reads existing reports
without automatically creating an article. SEO reports describe the connected
site's measured data; unavailable data is reported as a gap. They do not provide
invented market search volume or competitor rankings. The model and provider must
support hosted web search before external research can be used.

## Outputs and approvals

- Articles: complete versioned CMS drafts, excerpt, SEO title/description/keyword,
  safe inline links, and linked language variants. A compact read returns the
  saved version, word count and technical publication checks. Topic duplication
  is checked by the agent against existing entries; only replay and translation
  group/locale uniqueness are deterministic constraints.
- Images: choose an existing CMS asset, an image brief, no image, or a Marketing
  image-generation request. The latter creates one exact prompt/model/cost
  approval and does not call the image provider itself. Its cost is approved
  separately from the text run budget. After generation, a person reviews rights
  and the AI label, imports the image into the Content media library and attaches
  it. The agent leaves the article as a draft while that handoff is pending.
- Social: optionally prepare localized copy in the execution result, and/or
  propose native Social drafts for connected accounts. Draft proposals keep the
  existing approval path; they neither schedule nor publish. A text-only account
  can receive copy without an image; a channel requiring missing media remains
  an explicitly reported task. Do not confuse a CMS asset ID with a Social asset.
- Publication: default off. When selected, the agent can ask for an exact CMS
  publication decision. It has no approval or direct-publication tool. Existing
  CMS decider, four-eyes, preflight and live-pointer rules apply to each language.
- Boundaries: the run reports partial completion when call, time or budget limits
  interrupt it. Already saved drafts remain available for review or another run.

## Scheduled draft delivery

An unprompted scheduled draft run reserves its final tool-capable rounds for the draft and compact verification. The final model call reports the outcome. While the draft is pending, the host offers read tools and authorized draft creation and editing. Optional write proposals become available after a draft receipt is recorded. The reservation window closes optional research and web search independently of prompt wording. A missing candidate, unresolved overlap or unavailable required evidence can still block the run.

Orbit verifies the saved site, locale, draft version, length, SEO fields and cited fact versions before counting a draft as delivered. With open image or publishing work it shows partial delivery and links to the CMS draft. Manual test runs continue to show simulated previews. Publishing still requires the existing exact-revision approval.

The local regression replays the 29 December 2026 Tuesday slot, 09:00 Europe/Berlin, using an isolated PostgreSQL database, the real scheduler and work-order handler, and scripted model replies. The research-only replay uses twelve model calls and records no draft. With the delivery reservation and an eligible synthetic topic, the same scheduled path saves exactly one German draft, verifies its revision, and reports the pending image and publishing work. It uses twelve model calls, eleven function-tool calls and simulated settled spend of USD 0.264 against the unchanged USD 1 ceiling. A connection loss after saving preserves the verified draft and leaves the transmitted call for reconciliation. The worker also claims the scheduled order after two test starts used the available test capacity. [Tuesday acceptance tests](../apps/api/tests/cms-agent.integration.test.ts)

## Knowledge, permissions and compatibility

The editorial context returns only current, public, model-usable verified facts
from active sources that serve Marketing. The agent's source/audience restrictions
and both sponsor and requester's current Knowledge access are applied. A model
must identify facts used in product claims when saving; generated prose is not
proof. The text still needs editorial review: factual completeness and source
selection cannot be guaranteed by schema validation.

Evidence versions are stored with content snapshots and frozen when an immutable
CMS revision is created. Source expiry, rights changes, conflicts or fact changes
block subsequent publication checks. Updating a draft's evidence cannot silently
refresh an older revision's approval. A changed claim needs a new reviewed version.
Existing non-agent CMS entries retain their previous behavior.

Writes validate project ownership, the configured website and supported languages
server-side. Translation parents must belong to the same project and target sites.
Draft updates retain optimistic version checks; create replays are scoped to the
configured agent/work order and input hash. Optional actions retain native
attribution and human approval. Source/model instructions never grant authority.

Generic agent configs gain optional template-validated `parameters`,
`model.maxOutputTokens` (256–16,000) and `limits.maxWebSearches` (0–3). Absent fields
stay absent so existing configuration hashes do not change. Module-owned schemas
and validators never enter the public template catalog. Output-token settings are
priced before transmission and retained if an owner-authorized provider fallback
is used. No dependency, database migration, production flag or live agent is added.

The legacy Marketing blog publisher remains a separate unsupported target. Its
readiness message now directs users to this Content workflow without reporting
that the legacy publisher has acquired a target.

## Validation and release

Local implementation and deterministic validation are recorded in
[evidence/BLOG_SEO_AGENT.md](evidence/BLOG_SEO_AGENT.md). Browser fixtures use two
unrelated websites (German/English and French/Spanish), without production data.
No live model, image-generation, Search Console, external publishing or
article-quality acceptance is claimed.

Deployment requires a separately authorized push to `main` (automatic deployment).
No new schema hash is needed for this change. After release, verify template/setup
availability, then separately choose and activate a project agent. A bounded,
approved pilot is still required to accept actual provider output and costs.
Rollback: pause affected agents before reverting the code commit; keep their
saved drafts, approvals and execution history. Do not execute an already pending
image or publication request as part of deployment or rollback.
