# Blog and SEO agent

## Scope and acceptance

Add a reusable `cms.blog_seo` configured agent to the existing agent platform.
Each project chooses its own CMS website, languages, audience, topic clusters,
voice, article length and publication-proposal preference. No product names,
domains, project IDs or language pairs are hard-coded. Optional SEO reads and
bounded public web research complement project knowledge. Runs create complete
versioned CMS drafts and linked translations; publication always remains a CMS
decision by a person. Existing schedules, budgets, current sponsor checks,
cancellation and execution history are reused.

## Plan

1. Extend the generic configured-agent contract with optional, template-validated
   parameters, bounded web research and an explicit output-token ceiling.
2. Register the CMS template and expose reviewed CMS capabilities to configured
   agents. Enforce the selected website and languages on the server, preserve
   draft concurrency, identity, replay protection and publication approval.
3. Add a guided project-specific setup using existing Orbit form components.
   Add localized explanations of optional capabilities and incomplete setup.
4. Verify two unrelated projects, blocked cross-project references, linked
   translations, replay/version conflicts, manual publishing, missing modules,
   budget and tool contracts, plus desktop/mobile setup interaction.

## Risk, environment and design

Risk: high (agent capabilities and writes to project content). Environment:
local, isolated worktree and test database. Primary profile: AI agent app;
supporting profiles: backend API and web frontend. Existing modular monolith
and runtime stay unchanged; no new dependency or database migration is planned.
The alternative of a separate marketing assignment pipeline duplicates the
existing configurable-agent scheduler, governance and execution history.

Imported content and search results remain untrusted. Research is bounded and
charged through the existing reservation/settlement path. Public drafts must
not copy private evidence. Sources remain sources; generated text never becomes
a verified product fact. Activation and publication remain separate decisions.

## Verification and rollback

Use deterministic provider fixtures (no paid live calls), module/role and
cross-project negative tests, existing agent and CMS suites, lint, typecheck,
build, boundary checks and relevant browser tests. Record actual outcomes in
the feature guide. Rollback the code commit; created drafts and agent history
remain stored. Pause new agents before reverting. No production deployment,
activation, recurring job or publication is authorized by local implementation.
