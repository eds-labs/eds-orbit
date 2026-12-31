# AP-KNOW-HOTFIX.01

## AP01 historical reproduction

The inspected baseline is `38710391a0038f176578156a8204a6c23ba9a753`. Read-only Orbit queries returned generation 17 active with `INDEX_EVALUATION_CORPUS_CHANGED`, and generation 27 complete at 570/570 embeddings. The historical run `52a3d77d-cadb-45ea-afea-7dc68106f33b` was generated acceptance with 100 positive cases and 20 negative controls. Its stored exact cosine result is Recall@5 0.71, Recall@10 0.83, MRR 0.5088968254, nDCG@10 0.5850922583, 20/20 controls passed and zero forbidden hits.

| Cases | Archived result |
| --- | --- |
| q14, q59, q62 | The expected chunk missed. A different chunk of the same version was at raw rank 2, 7 and 5, respectively. Semantic equivalence requires independent review. |
| q35, q43, q99 | The expected passage remains eligible in current diagnostics. Visible archived candidates contain no passage of its document. |
| q11, q16, q31, q34, q37, q39, q52, q56, q58, q65, q76 | Current diagnostics withhold the historic expected passage. All five English misses are in this group. A recent rights, version or freshness check can hide an archived reference. The cause at the historical cutoff remains undetermined. |

Reproduction via `knowledge_evaluation_run_get` with `outcome=failed` and all 17 `knowledge_evaluation_case_get` reads. This is a replay of archived outcomes. Exact reranking needs the historical corpus, rights and query vectors. The completed run clears the stored query vectors. The reproduced evidence contains only case outcomes and permitted reference metadata. Generations 26 and 27 have the same manifest fingerprint and different dataset fingerprints and cutoffs. The benchmark endpoint rejects their comparison.

The curated knowledge source has 106 current chunks, of which 96 are embedded in active generation 17. Candidate coverage uses its own manifest. The source health read returned 45 sources and four with no documents. The German canonical-document group contains ten documents and ten distinct contents. Equal display names and canonical URLs convey neither content equivalence nor shared rights.

`evaluateIndexGeneration` used a separate exact cosine query without the production audience filter, while `retrieve` uses full-text, cosine and RRF, then applies the document, duplicate and context limits. `readiness` reported the failed evaluation globally and omitted it from `actionReadiness`. The FamilyPlan Social project returned `test_ready` with three `publish_*` actions marked `ready`.

## Local implementation and acceptance

- AP02 evaluates the production passage ranker with the Marketing audience at the recorded case cutoff. The same run scores raw exact cosine, the lexical branch, and the hybrid selection. Every branch uses the selected generation, project, language, purpose, source rights and cutoff. The exact baseline returns the first ten by cosine. The text and hybrid branches use the production candidate ordering and passage diversity. Fact-context token reservation is covered by the normal product path. This comparison measures the passage layer at top ten. Relevance weights use only eligible passages in the corpus. RRF weights and authority priority retain their existing values pending a representative benchmark.
- The active legacy evaluation remains subject to its original corpus, age and receipt checks. A new activation needs the hybrid ranking and version, complete embeddings, settled build and query evidence and a matching current eligibility fingerprint. Development and acceptance reject overlapping normalized questions even when case IDs, labels or suite versions differ. The generated suite assigns public purpose only to a currently public target and labels only public equivalents for those cases. A representative release holdout needs independent review before execution.
- AP03 exposes the active generation and separate coverage of the newest candidate matching the current manifest. Empty sources have an explicit state. Source IDs, facts, references and access settings retain their existing lifecycle.
- AP04 keeps the searchable document version stable when a reimport changes only the provider timestamp. The manual refresh can rerun the saved dataset of a complete failed candidate on the same manifest. A new generation can copy matching vectors from an original settled batch in the same project, same document and same embedding configuration. The target records the original receipt IDs and only newly incurred provider spend. Old independently built vectors without recorded per-batch lineage remain eligible for same-generation reevaluation. Activation and concurrent source changes use the project transaction lock. Activation retires the prior index and changes the active index in one transaction. Publishing intents retain their existing approval and dispatch paths.
- AP05 shows the global live gate on schedule and publish actions for both backends. Saving a draft and content review have their existing prerequisites. The release dialog shows the server's package check in the user's language. The exact-package owner exception for corpus-only drift still goes through preflight. The draft and history stay available after a refusal.
- AP06 local test vectors and receipts are synthetic. They verify retrieval, coverage, provenance, source rights and activation mechanics. FamilyPlan model quality requires separate live acceptance. The historical 17-case rerank and any factual equivalence review of q14, q59 and q62 need an authorized historical dataset or a new independently reviewed live run.

## Verified synthetic comparison

The isolated pgvector suite in `packages/knowledge/tests/hybrid-release.integration.test.ts` uses 29 indexed passages, 100 positive questions and 20 negative controls. The vectors and provider receipt fixture are synthetic. All methods use the same snapshot and labels. The local exact replay places the labelled answer outside the top ten for the 17 listed case IDs using invented, purpose-built passages. The real FamilyPlan replay remains an archival result.

| Method | Recall@10 | Negative controls passed | Forbidden hits |
| --- | ---: | ---: | ---: |
| Exact cosine | 83% | 20/20 | 0 |
| Full-text | 100% | 20/20 | 0 |
| Hybrid RRF | 100% | 20/20 | 0 |

The fixture copies all 29 embeddings from an original settled batch, persists the original cost receipt and activates the candidate atomically. The Marketing readout drops the RAG blocker after activation while external writes are disabled. The publication and outbox counts do not increase. A subsequent audience-only change blocks the release gate again.

## Verification

The implementation worktree advanced to main commit `3399a971` before delivery. The blocking design gate reported zero new findings. Root and web TypeScript checks and the optimized web build passed. The repository unit run passed 5,411 tests and skipped 13. The targeted PostgreSQL and Redis run passed all 362 integration tests across 13 files, including RLS, Knowledge, paid lifecycle, Marketing and Social. The deterministic knowledge fixture replayed 64 queries with no provider spend. Its local timing was 6 ms p50 and 9 ms p95 on the final database run.

Chromium passed the three approval and Knowledge layout tests. The release dialog was checked with a simulated HTTP refusal at 390 and 1440 pixels. It retained focusable controls, showed the localized gate text, and passed the scoped WCAG axe check at both widths. The synthetic browser and integration stacks were removed after the runs. No test-only Compose container, volume or image was retained.

## Production sequence after separate approvals

Review the code deployment and index-automation settings before changing production. First authorize the candidate's live evaluation against an independently frozen German and English holdout covering public and internal questions and forbidden sources. Archive the run, corpus and eligibility fingerprints, branch metrics and provider receipts. Require at least 90% hybrid Recall@10, complete embedding coverage, all negative controls passed and no forbidden hits. Then obtain separate approval for activation. Verify the intended active generation and live-readiness by reading the project. Verify approval and publishing separation in the isolated environment with external writes disabled.

Monitor the active index verdict, evaluation jobs, provider spend and publishing outbox after rollout. A code rollback returns to the preceding implementation. Only reactivate a generation whose evaluation, eligibility, corpus and receipts still validate. Generation 17 currently fails its corpus check. Keep the release blocked if a valid rollback generation is unavailable.
