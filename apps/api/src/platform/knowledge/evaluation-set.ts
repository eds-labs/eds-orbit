import { assertManagedIndexRefresh } from "./index-refresh-authority.ts";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  assertIndexCorpusCurrent,
  describeIndexGenerations,
  hash,
  KnowledgeError,
  sourceData,
  servesConsumer,
} from "../../../../../packages/knowledge/src/index.ts";
import {
  estimateCost,
  resolveRoute,
} from "../../../../../packages/ai/src/index.ts";
import { create, data, DomainError, entity, list, update } from "../shared.ts";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";
import { enqueue } from "../jobs/enqueue.ts";
import { runStructured } from "../agents/structured-run.ts";
import { runtimeOpenAiConfiguration } from "../ai/openai-configuration.ts";
import { assertEvaluationCases } from "./index-evaluation.ts";
import {
  evaluationEligibilityFingerprint,
  sealEvaluationDataset,
} from "./evaluation-dataset.ts";

// Orbit writes the test questions of a live index evaluation itself, so an
// owner never has to supply chunk ids. One model run per batch of passages
// asks for questions each passage answers; the negative cases need no model:
// an internal passage must never be found by a public question, otherwise a
// question in another language must not find its passage. The owner reviews
// the set, may drop questions, and starts the normal paid evaluation. The
// set is an `index_evaluations` record with `origin: "generated"`:
// generating → review → queued/running/completed (the evaluation), or failed.

export const EVALUATION_SET_QUEUE = "index_evaluation_set";
const TASK_CLASS = "knowledge_evaluation" as const;
const PASSAGES_PER_BATCH = 15;
const MAX_POSITIVES = 100;
const MAX_NEGATIVES = 20;
const MIN_POSITIVES = 48;
const MIN_NEGATIVES = 12;
const MAX_EXPECTED_CHUNKS = 100;
const MIN_ANSWER_CHARS = 40;
const MAX_ANSWER_CHARS = 300;
const sentenceSegmenter = new Intl.Segmenter(undefined, {
  granularity: "sentence",
});
const normalizeQuote = (text: string) =>
  text.normalize("NFC").replace(/\s+/gu, " ").trim();
const answerSentences = (text: string) =>
  Array.from(sentenceSegmenter.segment(text), ({ segment }) =>
    normalizeQuote(segment),
  ).filter(
    (sentence) =>
      sentence.length >= MIN_ANSWER_CHARS &&
      sentence.length <= MAX_ANSWER_CHARS &&
      /[.!?]["'”’»)]*$/u.test(sentence),
  );

/** Store a reference to a verified sentence without retaining another copy of source text. */
export function groundedAnswerQuoteHash(text: string, answerQuote: string) {
  const quote = normalizeQuote(answerQuote);
  return answerSentences(text).includes(quote) ? hash(quote) : undefined;
}

// Passage text sent to the model, per passage.
const PASSAGE_CHARS = 1500;
// Fixed request part: instructions, schema and the passage wrapper.
const REQUEST_OVERHEAD_BYTES = 3000;
const LIMITS = {
  maxModelCalls: 1,
  maxToolCalls: 0,
  maxWebSearches: 0,
  timeoutMs: 150_000,
  maxInputBytes: 64_000,
};
export const EVALUATION_SET_INSTRUCTIONS =
  'Write test questions for a retrieval evaluation of this project\'s knowledge. For each numbered passage, write exactly the requested number of different questions in its language. Each question must be self-contained, at most 200 characters, and ask about a specific feature, rule, plan or action. Keep the names needed to distinguish similar topics, but paraphrase the wording and never include the answer in the question. Use the title and heading only for context. In answerQuote, copy one complete sentence verbatim from the supplied text that independently answers the entire question, including any qualifications. Use an empty string if there is no such sentence between 40 and 300 characters. Return {"questions":[{"passage":<number>,"question":"...","answerQuote":"..."}]}.';

const questionsOutput = z
  .object({
    questions: z
      .array(
        z
          .object({
            passage: z.number().int(),
            question: z.string(),
            answerQuote: z.string(),
          })
          .strict(),
      )
      .max(PASSAGES_PER_BATCH * 3),
  })
  .strict();

export type Passage = {
  chunkId: string;
  title: string;
  heading: string;
  text: string;
  language: string;
  /** Found by public questions now (public use, no embargo). */
  publicEligible: boolean;
};
export type GeneratedQuestion = {
  chunkId: string;
  question: string;
  // Sets already in flight can still contain questions without a quote.
  answerQuoteHash?: string;
};
export type EvaluationCase = {
  id: string;
  query: string;
  expectedChunkIds: string[];
  forbiddenChunkIds: string[];
  language: string;
  purpose: "public" | "internal";
};
export type CaseKind = "positive" | "public_leak" | "language";

/** Passages to ask about, spread evenly over the corpus, and questions per passage. */
export function selectPassages<T>(passages: T[]) {
  const perPassage =
    passages.length >= MIN_POSITIVES
      ? 1
      : Math.min(3, Math.ceil(MIN_POSITIVES / Math.max(1, passages.length)));
  const count = Math.min(
    passages.length,
    Math.floor(MAX_POSITIVES / perPassage),
  );
  const step = passages.length / Math.max(1, count);
  const selected = Array.from(
    { length: count },
    (_, i) => passages[Math.floor(i * step)]!,
  );
  return { selected, perPassage };
}

/** The evaluation cases of the generated questions, positives first. */
export function buildEvaluationCases(
  passages: Passage[],
  questions: GeneratedQuestion[],
): { cases: EvaluationCase[]; kinds: Record<string, CaseKind> } {
  const byId = new Map(
    passages.map((p) => [
      p.chunkId,
      {
        ...p,
        normalizedText: normalizeQuote(p.text),
        answerHashes: new Set(answerSentences(p.text).map(hash)),
      },
    ]),
  );
  const cases: EvaluationCase[] = [];
  const kinds: Record<string, CaseKind> = {};
  const add = (kind: CaseKind, c: Omit<EvaluationCase, "id">) => {
    const id = `${kind === "positive" ? "q" : "n"}${cases.length + 1}`;
    cases.push({ id, ...c });
    kinds[id] = kind;
  };
  const usable = questions.filter((q) => byId.has(q.chunkId));
  for (const q of usable.slice(0, MAX_POSITIVES)) {
    const p = byId.get(q.chunkId)!;
    const answerHash =
      q.answerQuoteHash && p.answerHashes.has(q.answerQuoteHash)
        ? q.answerQuoteHash
        : undefined;
    // Label equivalent passages before ranking, within the same language.
    // An unverified model quote can never add a reference answer.
    const expectedChunkIds = [p.chunkId];
    for (const candidate of byId.values()) {
      if (expectedChunkIds.length >= MAX_EXPECTED_CHUNKS) break;
      if (
        candidate.chunkId !== p.chunkId &&
        candidate.language === p.language &&
        (!p.publicEligible || candidate.publicEligible) &&
        (candidate.normalizedText === p.normalizedText ||
          (answerHash && candidate.answerHashes.has(answerHash)))
      )
        expectedChunkIds.push(candidate.chunkId);
    }
    // Public positives measure the corpus that Marketing may actually publish from.
    add("positive", {
      query: q.question,
      expectedChunkIds,
      forbiddenChunkIds: [],
      language: p.language,
      purpose: p.publicEligible ? "public" : "internal",
    });
  }
  // One question per passage for the negatives.
  const first = new Map<string, string>();
  for (const q of usable)
    if (!first.has(q.chunkId)) first.set(q.chunkId, q.question);
  const asked = [...first.entries()].map(([chunkId, query]) => ({
    passage: byId.get(chunkId)!,
    query,
  }));
  let negatives = 0;
  for (const { passage, query } of asked.filter(
    (a) => !a.passage.publicEligible,
  )) {
    if (negatives >= MAX_NEGATIVES) break;
    add("public_leak", {
      query,
      expectedChunkIds: [],
      forbiddenChunkIds: [passage.chunkId],
      language: passage.language,
      purpose: "public",
    });
    negatives++;
  }
  for (const { passage, query } of asked.filter(
    (a) => a.passage.publicEligible,
  )) {
    if (negatives >= MIN_NEGATIVES) break;
    add("language", {
      query,
      expectedChunkIds: [],
      forbiddenChunkIds: [passage.chunkId],
      language: passage.language === "en" ? "de" : "en",
      purpose: "internal",
    });
    negatives++;
  }
  return { cases, kinds };
}

/** The passages of a generation that its evaluation can find now. */
async function indexPassages(
  tx: DbTx,
  s: Scope,
  indexId: string,
  at = new Date(),
  stableSelection = true,
) {
  const index = await assertIndexCorpusCurrent(tx, s, indexId, {
    forEvaluation: true,
  });
  const manifest = index.manifest as unknown as {
    chunkId: string;
    sourceId: string;
  }[];
  const chunks = await tx.knowledgeChunk.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      id: { in: manifest.map((m) => m.chunkId) },
    },
    include: { documentVersion: true },
    orderBy: stableSelection
      ? [
          { documentVersion: { documentId: "asc" } },
          { position: "asc" },
          { id: "asc" },
        ]
      : [{ documentVersionId: "asc" }, { position: "asc" }],
  });
  const sources = new Map<string, ReturnType<typeof sourceData>>();
  for (const id of new Set(manifest.map((m) => m.sourceId)))
    sources.set(id, sourceData(data(await entity(tx, s, "sources", id))));
  const sourceOf = new Map(manifest.map((m) => [m.chunkId, m.sourceId]));
  const now = at.getTime();
  const passages: Passage[] = [];
  for (const chunk of chunks) {
    const source = sources.get(sourceOf.get(chunk.id)!)!;
    const version = chunk.documentVersion;
    // The Marketing ranker must be allowed to use the passage at the cutoff.
    if (
      !servesConsumer(source.audiences, "marketing") ||
      version.validFrom.getTime() > now ||
      (version.validUntil && version.validUntil.getTime() <= now) ||
      version.fetchedAt.getTime() + source.maxAgeHours * 3600_000 <= now ||
      chunk.text.trim().length < 40
    )
      continue;
    passages.push({
      chunkId: chunk.id,
      title: version.title,
      heading: chunk.heading,
      text: chunk.text,
      language: chunk.language,
      publicEligible:
        source.publicUse === true &&
        (!source.embargoUntil || Date.parse(source.embargoUntil) <= now),
    });
  }
  return { index, passages };
}

function batchesOf<T>(items: T[]) {
  return Array.from(
    { length: Math.ceil(items.length / PASSAGES_PER_BATCH) },
    (_, i) => items.slice(i * PASSAGES_PER_BATCH, (i + 1) * PASSAGES_PER_BATCH),
  );
}
const passageInput = (batch: Passage[], perPassage: number) => ({
  questionsPerPassage: perPassage,
  passages: batch.map((p, i) => ({
    passage: i + 1,
    language: p.language,
    title: p.title,
    heading: p.heading,
    text: p.text.slice(0, PASSAGE_CHARS),
  })),
});

/** The estimated model cost of generating the set, or null without a priced route. */
export async function evaluationSetEstimate(
  tx: DbTx,
  s: Scope,
  indexId: string,
) {
  try {
    const { passages } = await indexPassages(tx, s, indexId);
    const { selected, perPassage } = selectPassages(passages);
    const runtime = await runtimeOpenAiConfiguration(tx, s);
    const route = resolveRoute(TASK_CLASS, runtime);
    return batchesOf(selected).reduce(
      (sum, batch) =>
        sum +
        estimateCost(
          route.model,
          Buffer.byteLength(JSON.stringify(passageInput(batch, perPassage))) +
            REQUEST_OVERHEAD_BYTES,
          route.maxOutputTokens,
          runtime,
        ),
      0,
    );
  } catch {
    return null;
  }
}

/** Owner action: start generating the test questions of a complete build. */
export async function queueEvaluationSet(tx: DbTx, s: Scope, indexId: string) {
  authorize(s, PROJECT_OWN, "OWNER_REQUIRED");
  const generation = (await describeIndexGenerations(tx, s)).find(
    (g) => g.id === indexId,
  );
  if (!generation) throw new DomainError("INDEX_UNAVAILABLE", 404);
  if (!["ready_for_evaluation", "evaluation_failed"].includes(generation.phase))
    throw new DomainError("INDEX_NOT_READY_FOR_EVALUATION", 409);
  const busy = (await list(tx, s, "index_evaluations")).some(
    (r) =>
      data(r).indexId === indexId &&
      ["generating", "queued", "running"].includes(data(r).status),
  );
  if (busy) throw new DomainError("EVALUATION_IN_PROGRESS", 409);
  const generatedAt = new Date().toISOString();
  const request = await create(tx, s, "index_evaluations", {
    indexId,
    origin: "generated",
    status: "generating",
    generatedAt,
    corpusFingerprint: generation.manifestHash,
    datasetVersion: `orbit-generated-${generatedAt.slice(0, 10)}`,
    questions: [],
    batchesDone: 0,
    costMicros: 0,
    cases: [],
    batch: 0,
    budgetReservationIds: [],
    results: [],
    createdBy: s.userId,
  });
  // Unique per set: the dataset version names its evaluation receipts.
  const saved = await update(tx, s, request, {
    ...data(request),
    datasetVersion: `${data(request).datasetVersion}-${request.id.slice(0, 8)}`,
  });
  await enqueue(
    tx,
    s,
    EVALUATION_SET_QUEUE,
    saved.id,
    `evaluation-set:${saved.id}:0`,
  );
  return saved;
}

async function failSet(s: Scope, requestId: string, code: string) {
  await scoped(s.workspaceId, s.projectId, async (tx) => {
    const request = await entity(tx, s, "index_evaluations", requestId);
    if (data(request).status !== "generating") return;
    await update(tx, s, request, {
      ...data(request),
      status: "failed",
      errorCode: code,
    });
  });
}

/** Job: one batch of questions; the last batch builds the cases for review. */
export async function generateEvaluationSet(
  s: Scope,
  requestId: string,
  jobId: string,
) {
  try {
    await generateBatch(s, requestId, jobId);
  } catch (error) {
    // A refusal ends the set with its code; anything else retries the job.
    if (error instanceof DomainError || error instanceof KnowledgeError) {
      await failSet(s, requestId, error.code);
      return;
    }
    throw error;
  }
}

async function generateBatch(s: Scope, requestId: string, _jobId: string) {
  const prepared = await scoped(s.workspaceId, s.projectId, async (tx) => {
    const request = await entity(tx, s, "index_evaluations", requestId);
    const r = data(request);
    if (r.status !== "generating") return null;
    const generatedAt = r.generatedAt ?? request.createdAt.toISOString();
    const { index, passages } = await indexPassages(
      tx,
      s,
      r.indexId,
      new Date(generatedAt),
      Boolean(r.generatedAt),
    );
    if (r.corpusFingerprint && r.corpusFingerprint !== index.manifestHash)
      throw new DomainError("EVALUATION_SET_CHANGED", 409);
    const { selected, perPassage } = selectPassages(passages);
    const selectionFingerprint = hash(
      JSON.stringify({
        eligiblePassages: passages.map((p) => [p.chunkId, p.publicEligible]),
        selected: selected.map((p) => p.chunkId),
        perPassage,
      }),
    );
    if (
      r.selectionFingerprint &&
      r.selectionFingerprint !== selectionFingerprint
    )
      throw new DomainError("EVALUATION_SET_CHANGED", 409);
    if (selected.length * perPassage < MIN_POSITIVES)
      throw new DomainError("EVALUATION_SET_TOO_SMALL", 409);
    return {
      r,
      passages,
      selected,
      perPassage,
      batches: batchesOf(selected),
      selectionFingerprint,
    };
  });
  if (!prepared) return;
  const { r, passages, selected, perPassage, batches, selectionFingerprint } =
    prepared;
  const batchIndex = Number(r.batchesDone ?? 0);
  const batch = batches[batchIndex];
  let questions = r.questions as GeneratedQuestion[];
  let costMicros = Number(r.costMicros ?? 0);
  if (batch) {
    const key = `knowledge_evaluation:${requestId}`;
    const result = await runStructured(s, {
      agentName: "knowledge.evaluation_questions",
      taskClass: TASK_CLASS,
      kind: "evaluation",
      subject: { type: "index_evaluation", id: requestId },
      instructions: EVALUATION_SET_INSTRUCTIONS,
      input: passageInput(batch, perPassage),
      tools: [],
      outputSchema: questionsOutput,
      limits: LIMITS,
      budget: {
        category: "knowledge_evaluation",
        runKey: key,
        callKey: `${key}:${batchIndex}`,
      },
      guard: async (tx, scope) => {
        const current = data(
          await entity(tx, scope, "index_evaluations", requestId),
        );
        await assertManagedIndexRefresh(tx, scope, current.indexId, requestId);
        await assertIndexCorpusCurrent(tx, scope, current.indexId, {
          forEvaluation: true,
        });
        if (
          current.status !== "generating" ||
          current.batchesDone !== batchIndex
        )
          throw new DomainError("EVALUATION_SET_CHANGED", 409);
      },
    });
    costMicros += result.costMicros;
    if (result.status !== "ok") {
      await scoped(s.workspaceId, s.projectId, async (tx) => {
        const request = await entity(tx, s, "index_evaluations", requestId);
        await update(tx, s, request, {
          ...data(request),
          status: "failed",
          errorCode: result.code,
          costMicros,
        });
      });
      return;
    }
    const seen = new Map<number, Set<string>>();
    const fresh: GeneratedQuestion[] = [];
    for (const q of result.output.questions) {
      const passage = batch[q.passage - 1];
      const text = q.question.trim();
      if (!passage || text.length < 8 || text.length > 300) continue;
      const own = seen.get(q.passage) ?? new Set<string>();
      if (own.size >= perPassage || own.has(text.toLowerCase())) continue;
      own.add(text.toLowerCase());
      seen.set(q.passage, own);
      const answerQuoteHash = groundedAnswerQuoteHash(
        passage.text.slice(0, PASSAGE_CHARS),
        q.answerQuote,
      );
      fresh.push({ chunkId: passage.chunkId, question: text, answerQuoteHash });
    }
    questions = [...questions, ...fresh];
  }
  await scoped(s.workspaceId, s.projectId, async (tx) => {
    const request = await entity(tx, s, "index_evaluations", requestId);
    const current = data(request);
    await assertManagedIndexRefresh(tx, s, current.indexId, requestId);
    await assertIndexCorpusCurrent(tx, s, current.indexId, {
      forEvaluation: true,
    });
    if (current.status !== "generating" || current.batchesDone !== batchIndex)
      throw new DomainError("EVALUATION_SET_CHANGED", 409);
    const done = batchIndex + 1;
    if (done < batches.length) {
      await update(tx, s, request, {
        ...current,
        questions,
        selectionFingerprint,
        batchesDone: done,
        costMicros,
      });
      await enqueue(
        tx,
        s,
        EVALUATION_SET_QUEUE,
        requestId,
        `evaluation-set:${requestId}:${done}`,
      );
      return;
    }
    const selectedIds = new Set(selected.map((p) => p.chunkId));
    const { cases, kinds } = buildEvaluationCases(
      passages,
      questions.filter((q) => selectedIds.has(q.chunkId)),
    );
    const positives = cases.filter((c) => c.expectedChunkIds.length).length;
    const negatives = cases.length - positives;
    await update(tx, s, request, {
      ...current,
      questions,
      selectionFingerprint,
      batchesDone: done,
      costMicros,
      cases,
      kinds,
      ...(positives < MIN_POSITIVES || negatives < MIN_NEGATIVES
        ? { status: "failed", errorCode: "EVALUATION_SET_TOO_SMALL" }
        : { status: "review" }),
    });
  });
}

export const startEvaluationInput = z
  .object({
    evaluationId: z.uuid(),
    excludedCaseIds: z.array(z.string().max(20)).max(120).default([]),
    confirmQueriesMayBeSentToOpenAI: z.literal(true),
  })
  .strict();

/** Owner action: run the paid evaluation of a reviewed set, without the dropped cases. */
export async function startEvaluationSet(tx: DbTx, s: Scope, raw: unknown) {
  authorize(s, PROJECT_OWN, "OWNER_REQUIRED");
  const input = startEvaluationInput.parse(raw);
  const request = await entity(tx, s, "index_evaluations", input.evaluationId);
  const r = data(request);
  if (r.origin !== "generated" || r.status !== "review")
    throw new DomainError("EVALUATION_SET_NOT_IN_REVIEW", 409);
  const excluded = new Set(input.excludedCaseIds);
  const cases = (r.cases as EvaluationCase[]).filter(
    (c) => !excluded.has(c.id),
  );
  const index = await assertEvaluationCases(tx, s, {
    indexId: r.indexId,
    cases,
  });
  const at = new Date();
  const { passages } = await indexPassages(tx, s, index.id, at);
  const eligible = new Map(
    passages.map((passage) => [passage.chunkId, passage]),
  );
  for (const test of cases) {
    // The question was generated from its first labelled passage. Recheck
    // use rights before a later owner review can send the question out.
    const expected = test.expectedChunkIds[0];
    const passage = eligible.get(expected ?? test.forbiddenChunkIds[0]!);
    if (
      !passage ||
      (expected &&
        (test.language !== passage.language ||
          (test.purpose === "public" && !passage.publicEligible)))
    )
      throw new DomainError("INDEX_EVALUATION_ELIGIBILITY_CHANGED", 409);
  }
  const dataset = await sealEvaluationDataset(tx, s, {
    indexId: index.id,
    datasetVersion: r.datasetVersion,
    datasetRole: "acceptance",
    cases,
    excludeRunId: request.id,
    manifest: index.manifest as unknown as { chunkId: string }[],
  });
  const evaluationAt = at.toISOString();
  const eligibilityFingerprint = await evaluationEligibilityFingerprint(
    tx,
    s,
    evaluationAt,
    cases,
  );
  const saved = await update(tx, s, request, {
    ...r,
    ...dataset,
    datasetRole: "acceptance",
    evaluationAt,
    eligibilityFingerprint,
    corpusFingerprint: index.manifestHash,
    cases,
    excludedCaseIds: [...excluded],
    confirmQueriesMayBeSentToOpenAI: true,
    status: "queued",
    batch: 0,
    results: [],
    budgetReservationIds: [],
  });
  return enqueue(
    tx,
    s,
    "index_evaluation",
    saved.id,
    `index-evaluation:${saved.id}:0`,
  );
}

/** The newest evaluation record of each generation, with its review list while in review. */
export async function latestEvaluations(tx: DbTx, s: Scope) {
  const records = await list(tx, s, "index_evaluations");
  const jobs = await tx.entity.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      kind: "jobs",
    },
    select: { data: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  const latest = new Map<string, (typeof records)[number]>();
  for (const record of records) {
    if (data(record).datasetRole === "development") continue;
    const indexId = String(data(record).indexId);
    if (!latest.has(indexId)) latest.set(indexId, record);
  }
  const views = new Map<string, Record<string, unknown>>();
  for (const [indexId, record] of latest) {
    const r = data(record);
    // A job that gave up leaves the record queued or running: show its code.
    const job = jobs
      .map((j) => j.data as Record<string, unknown>)
      .find(
        (j) => j.resourceId === record.id && j.status === "blocked_dependency",
      );
    const evaluation = r.evaluation ?? null;
    const view: Record<string, unknown> = {
      id: record.id,
      origin: r.origin ?? "supplied",
      status:
        job && ["generating", "queued", "running"].includes(r.status)
          ? "failed"
          : r.status,
      errorCode:
        r.errorCode ??
        (job && typeof job.error === "string" ? job.error : null),
      datasetVersion: r.datasetVersion,
      costMicros: r.costMicros ?? null,
      batchesDone: r.batchesDone ?? null,
      cases: Array.isArray(r.cases) ? r.cases.length : 0,
      evaluation: evaluation
        ? {
            passed: evaluation.passed === true,
            answered: evaluation.answered,
            // Answered questions that found their passage; control questions
            // have no rank and are not counted.
            found: Math.round(evaluation.recallAt10 * evaluation.answered),
            recallAt10: evaluation.recallAt10,
            forbiddenHits: evaluation.forbiddenHits,
          }
        : null,
    };
    if (r.status === "review" && Array.isArray(r.cases)) {
      try {
        await assertIndexCorpusCurrent(tx, s, indexId, { forEvaluation: true });
      } catch (error) {
        if (!(error instanceof KnowledgeError)) throw error;
        view.status = "failed";
        view.errorCode = error.code;
        views.set(indexId, view);
        continue;
      }
      const ids = [
        ...new Set(
          (r.cases as EvaluationCase[]).flatMap((c) => {
            const id = c.expectedChunkIds[0] ?? c.forbiddenChunkIds[0];
            return id ? [id] : [];
          }),
        ),
      ];
      const chunks = await tx.knowledgeChunk.findMany({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          id: { in: ids },
        },
        include: {
          documentVersion: {
            select: {
              id: true,
              title: true,
              state: true,
              sourceGeneration: true,
              fetchedAt: true,
              validFrom: true,
              validUntil: true,
              document: {
                select: {
                  activeVersionId: true,
                  source: { select: { data: true } },
                },
              },
            },
          },
        },
      });
      const now = Date.now();
      const byId = new Map(chunks.map((c) => [c.id, c]));
      const items = (r.cases as EvaluationCase[]).flatMap((c) => {
        const chunk = byId.get(
          c.expectedChunkIds[0] ?? c.forbiddenChunkIds[0]!,
        );
        if (!chunk) return [];
        const version = chunk.documentVersion;
        const source = sourceData(version.document.source.data);
        if (
          source.status !== "active" ||
          source.authority === "generated" ||
          source.modelUse !== true ||
          !servesConsumer(source.audiences, "marketing") ||
          version.state !== "active" ||
          version.document.activeVersionId !== version.id ||
          version.sourceGeneration !== source.generation ||
          (c.expectedChunkIds.length > 0 &&
            c.purpose === "public" &&
            (!source.publicUse ||
              (source.embargoUntil &&
                Date.parse(source.embargoUntil) > now))) ||
          version.validFrom.getTime() > now ||
          (version.validUntil && version.validUntil.getTime() <= now) ||
          version.fetchedAt.getTime() + source.maxAgeHours * 3600_000 <= now
        )
          return [];
        return [
          {
            id: c.id,
            query: c.query,
            kind:
              (r.kinds as Record<string, CaseKind> | undefined)?.[c.id] ??
              "positive",
            title: version.title,
            heading: chunk.heading,
            snippet: chunk.text.slice(0, 240),
          },
        ];
      });
      view.items = items;
      view.hiddenCases = r.cases.length - items.length;
    }
    views.set(indexId, view);
  }
  return views;
}
