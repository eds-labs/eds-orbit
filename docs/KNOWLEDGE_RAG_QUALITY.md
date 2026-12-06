# Knowledge retrieval quality investigation

## Root causes

- **Measured search path.** `evaluateIndexGeneration` in `packages/knowledge/src/indexes.ts` ranks eligible embeddings with exact cosine distance. It applies language, validity, freshness, source/model and public-use rules. It omits lexical retrieval, fusion, context diversification and consumer-specific audiences. `retrieve` in `packages/knowledge/src/index.ts` uses PostgreSQL full-text and vectors, applies the consumer's eligibility, and selects passages and governed facts. The vector release gate and runtime hybrid quality require separate measurements.
- **Negative-case reporting.** `readKnowledgeEvaluation` in `apps/api/src/modules/knowledge/evaluation-tools.ts` used rank zero for every case to detect misses. A negative case passes with zero forbidden hits and has no expected rank. The gate already counts Recall@10 and MRR only on positives and counts forbidden hits independently.
- **Comparability.** `buildEvaluationCases` assigns IDs by position in a newly generated list. The overlapping labels cannot prove identical queries or references. The old hash includes query vectors, the generated version label belongs to a run, and implicit evaluation time may differ by case. Sharing a source count or profile does not bind runs to the same corpus, labels or eligibility clock. Intended alternate references are selected by exact normalized passage or validated answer sentence before scoring. Semantically equivalent alternatives and genuine ranking misses are hypotheses until case evidence is reviewed.
- **Historical evidence.** The connected production MCP returns case IDs, ranks and forbidden-hit counts. It does not expose the original case definitions. The original scorer did not persist ranked candidates or scores. Historical ranking and score details cannot be recovered from those receipts. Replaying against materially different rights, documents or eligibility time would answer a different question.
- **Sources and ingestion.** Ingestion versions documents identified by source and external ID. Its content hash includes metadata and is unsuitable for detecting identical text across sources. The chunk hash includes heading and chunk profile. Retrieval already collapses identical chunk hashes during diversification, after candidate collection. Source names alone cannot prove duplicate documents or conflicts.
- **Lifecycle and consumers.** Generation building and active state are independent. The project lock and single-active constraint protect the pointer. The live gate independently compares the active manifest with the current corpus. A failed candidate leaves the current active pointer in place. Marketing release readiness requires a currently valid live evaluation. Other readers use current source/document eligibility and the existing lexical fallback where permitted. Activation had weaker verification of receipts and rollback readiness than the strict release check.
- **Jobs.** Reindex and evaluation use queued batches, project transactions and paid receipts. Retries must preserve settled accounting and respect current managed refresh authority. Comparisons must keep embedding spaces separate and preserve the existing owner and budget controls.

## Architecture inspected

| Stage | Owning implementation and evidence |
| --- | --- |
| Source and import | `apps/api/src/platform/knowledge/ingestion.ts` queues document embeddings after approved import. Source and sync entities supply origin, rights and current generation. `packages/knowledge/src/index.ts` stores document versions and language-tagged chunks. Changed documents invalidate dependent evidence. |
| Search | The shared engine uses language-specific PostgreSQL full-text search, an identifier vector, weighted term coverage and exact project-generation pgvector cosine. Both branches order by source authority before selecting candidates. Reciprocal rank fusion and diversification use the same source eligibility predicates and collapse identical chunk hashes afterward. Prioritization, truncated pools and German compound coverage may affect runtime recall and need a matched benchmark. |
| Index build and test | `packages/knowledge/src/indexes.ts` owns the snapshots and index state. `reindex.ts`, `evaluation-set.ts` and `index-evaluation.ts` queue durable paid batches through the existing Orbit spending authority. The deployment requires settled provider receipts scoped to its exact build and test run. |
| Consumers | The module-independent services in `apps/api/src/platform/knowledge` enforce the project, purpose and model-use context. Marketing and Support pass their module audience, while the platform assistant and MCP use sources open to all modules. Marketing readiness and publication consume the strict live evaluation gate. MCP configuration, route guards and project module roles govern owner diagnostic access. |

## Implementation and verification plan

Risk is high in a local isolated environment because lifecycle decisions and diagnostic visibility share tenant, source and model-use boundaries. The primary profile is the existing AI agent app, supplemented by backend API, data pipeline and web frontend. The existing Next.js / Fastify / PostgreSQL stack applies with the bugfix and feature workflows.

1. Make diagnostics use recorded cases with explicit positive and negative outcomes. Retain the settled vector gate. Bind replay to a fixed dataset and corpus and keep optimization separate from acceptance.
2. Audit current sources without changing imports or rights. Surface duplicate candidates and provenance justified by stored data. Keep current authorization authoritative for historical and new diagnostics.
3. Preserve the active pointer for permitted readers and harden candidate activation. Preserve the strict Marketing release gate. Test cross-project access, source withdrawal, incomplete generations and interrupted evaluation.
4. Reuse scoped owner endpoints and the Knowledge search index screen for diagnostics. Keep provider-free reads bounded. Verify locale, keyboard interaction, and narrow layout using synthetic data.
5. Compare variants on identical approved cases and corpus before recommending different ranking or profile. Any live provider benchmark or index activation uses Orbit approval.

The local changes are reversible by reverting the branch. Raw old queries may have been derived from knowledge whose model-use rights were withdrawn. Recheck current rights before resolving references and limit MCP output to current eligible records and bounded metadata. Keep Production questions and document content out of fixtures and committed artifacts.

## Local implementation

| Package | Result |
| --- | --- |
| K01 | Recorded the production observations and the separate vector and hybrid paths. Historical runs contain aggregate metrics but omit ranked passages and component scores. Tenant-specific release evidence is maintained in the private operations record. |
| K02 | Seals versioned supplied and generated cases, pins generated passage selection and records the evaluation cutoff. Case labels support several relevant passages. Source, document version and chunk references permit exact, rights-checked rebinds for development. Dataset versions cannot be overwritten with changed labels. The same case content cannot cross from development to acceptance by changing the version or case IDs. The eligibility fingerprint detects a change in audience or freshness eligibility even when the corpus metadata hash stays stable. Development runs cannot change release checkpoints. Keep the independently reviewed acceptance corpus separate from tuning questions. |
| K03 | Added owner diagnostics for stale or empty sources, source rights, missing active embeddings, import failures and verified-fact conflicts. Candidate grouping uses exact document text, existing chunk hashes, NFC and whitespace-normalized text, or the stored canonical URL. Groups are language-scoped and count distinct content. They do not infer translation, paraphrase or contradiction. Source names and similar facts are not deduplication rules. |
| K04 | Ran the existing lexical and hybrid paths on the same isolated fixture. Kept ranking, candidate pool, language normalization, chunking and fusion settings as deployed. The synthetic fixture did not establish that any change improves a production corpus. |
| K05 | The evaluation stores Recall@5/10, MRR, nDCG@10, controls, forbidden hits, rank latency p50/p95, ranking duration, build duration, stored pgvector bytes, and separate build/evaluation receipt costs. Live matched-profile results remain pending. Vector bytes exclude index/table overhead. Ranking latency excludes embedding requests and queue waits. Use the timestamps of the full runs for end-to-end comparisons. |
| K06 | Activation and rollback now check receipt settlement, current manifest and complete embeddings. An alternate profile requires a valid rollback checkpoint. Reindex resume skips a confirmed batch and rechecks the managed job after provider return. A sanitized revoked-evidence record can no longer be replayed as an originally empty cache hit. No automatic fallback weakens the Marketing release gate. Generational garbage collection and reuse across candidate generations remain open due to artifact retention and paid provenance. |
| K07 | Index overview shows separate operational and quality fields. Owners can open paginated runs, filter outcomes, inspect archived ranked passages and see source health and duplicate groups. The detail shows available evidence, rank, cosine score and filters as of read time. Legacy scores and passages that cannot currently be used are withheld. |
| K08 | Seven read tools expose evaluation history, a single run/case, reproducible comparison, live lexical candidate trace, source health and duplicate groups. The original summary and paid approval tool remain available. Provider calls are absent from diagnostic reads. The generic project collection and export now use a content-free evaluation projection. |
| K09 | Added coverage for fixed/versioned datasets, rights-safe replay, negative reporting, source diagnostics, tenant isolation, activation/rollback, interrupted workloads and withdrawn evidence. Extended MCP authorization and browser assertions. |
| K10 | Controlled production comparisons, recall acceptance and activation require the team's release and spending approvals. |

## Local controlled comparison

The repository test `packages/knowledge/tests/knowledge.integration.test.ts` executes the real PostgreSQL lexical and hybrid branches against the same 48 bilingual synthetic positives and 16 controls, with a pinned corpus and evaluation time. Set `ORBIT_RAG_BENCHMARK_OUTPUT` to an ignored output path to emit a content-free result. Synthetic token vectors make the fixture inexpensive and deterministic. The timings below are the last local sample and include the scoped retrieval transaction. In the first sample, lexical was 27.8/37.0 ms and hybrid was 30.8/35.9 ms. The variance and synthetic vectors preclude a production latency conclusion.

| Runtime path | Recall@5 | Recall@10 | MRR | nDCG@10 | Passed controls | Forbidden hits | p50 / p95 | Provider cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Lexical | 100% | 100% | 1.0 | 1.0 | 16/16 | 0 | 34.9 / 127.9 ms | USD 0 |
| Hybrid with synthetic vectors | 100% | 100% | 1.0 | 1.0 | 16/16 | 0 | 36.6 / 51.2 ms | USD 0 |

The profile mechanics integration fixture also scored the same 48 positives and 12 controls on separate generations for all three registered profiles with synthetic vectors. It verified that development evaluation leaves the active pointer and the candidate acceptance checkpoints in place. Real profile accuracy and provider costs remain unmeasured.

## Production validation and rollback

1. Deploy the reviewed branch only after the normal release approval. There is no database migration. Confirm the diagnostics tools are visible through the project administration feature and the external connector's tool configuration.
2. With the owner session, compare the historical case definitions by exact query, language, purpose, evaluation time and expected/forbidden references. Preserve the legacy distinction between missing trace and a real zero-result trace.
3. Freeze and independently review one multilingual development dataset for the production project using the same allowed manifest and timestamp across the three profiles. Use a separate acceptance set whose cases were not used to tune retrieval. Keep project and source restrictions in both datasets.
4. For each of `text-embedding-3-small:1536`, `text-embedding-3-large:1536` and `text-embedding-3-large:3072`, begin a candidate generation and obtain the normal approval for paid embedding and evaluation steps. Use `datasetRole=development`, the same `expectedCorpusFingerprint`, `evaluationAt` and sealed cases. Abort the comparison if corpus or rights change. Compare the stored runs only when the dataset, manifest and eligibility fingerprints, cutoff, role and provenance agree.
5. Keep the current small model until a controlled benchmark supports a change. Approve an independent acceptance run with current rights, at least 90% Recall@10 and zero forbidden hits. Confirm full embedding coverage before approving activation. The 95% target has no production verification for the current corpus.
6. Build a current, independently accepted same-profile checkpoint before switching to an alternate model from a stale baseline. Use the owner rollback action only when the previous generation still satisfies current corpus, receipt and rights checks. For a code rollback, redeploy the previous approved revision. The additional evaluation metadata lives in existing JSON records and requires no schema restoration.

Last-known-good means preserving the active pointer for eligible reads. Publication still requires a current valid evaluation, and withdrawal still removes the relevant sources.

## Local verification

- TypeScript, repository lint/source guards, and the production web build passed.
- The full unit selection passed 4,505 tests across 430 files.
- The combined Knowledge, paid lifecycle, API access matrix, and MCP regression selection passed all 926 tests. The final source and archived diagnostics verification also passed its eight selected integration tests.
- Two Chromium browser tests passed against the compiled app and a local authenticated synthetic project. Coverage includes 320, 390, 760, 761, 1440 and 2560 px, keyboard opening and dismissal, comparison views, source health and duplicate navigation.
- The PostgreSQL integration database was created and migrated in the isolated worktree. No new migration, dependency or production deployment is part of this branch.
