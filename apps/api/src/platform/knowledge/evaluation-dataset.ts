import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { sourceData } from "../../../../../packages/knowledge/src/index.ts";
import { data, DomainError, entity, hash } from "../shared.ts";

export type EvaluationDatasetRole = "development" | "acceptance";

export type DatasetCase = {
  id: string;
  query: string;
  expectedChunkIds: readonly string[];
  forbiddenChunkIds?: readonly string[];
  language?: string;
  purpose?: "public" | "internal";
  at?: string;
};

function normalizedCase(test: DatasetCase) {
  return {
    query: test.query,
    expectedChunkIds: [...new Set(test.expectedChunkIds)].sort(),
    forbiddenChunkIds: [...new Set(test.forbiddenChunkIds ?? [])].sort(),
    language: test.language ?? "en",
    purpose: test.purpose ?? "public",
    at: test.at ? new Date(test.at).toISOString() : null,
  };
}

/** A positional case ID cannot identify a question across generated datasets. */
export function evaluationCaseFingerprint(test: DatasetCase) {
  return hash(normalizedCase(test));
}

/** Fingerprint labels, query text and applicability, independently from vector model and provider. */
export function evaluationDatasetFingerprint(cases: readonly DatasetCase[]) {
  return hash(
    cases
      .map((test) => [test.id, evaluationCaseFingerprint(test)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function questionFingerprint(question: string) {
  return hash(
    question.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim(),
  );
}

/** Renaming case IDs or the dataset must not turn a development suite into a holdout. */
function evaluationContentFingerprint(cases: readonly DatasetCase[]) {
  return hash(cases.map(evaluationCaseFingerprint).sort());
}

/** Content IDs stay unchanged on a refetch. Compare the effective filters too. */
export async function evaluationEligibilityFingerprint(
  tx: DbTx,
  scope: Pick<Scope, "workspaceId" | "projectId">,
  evaluationAt: string,
  cases: readonly Pick<DatasetCase, "id" | "at">[],
  requireCurrentEligibility = false,
) {
  const cutoffs = [
    ...new Set([
      Date.parse(evaluationAt),
      ...cases.flatMap((test) => (test.at ? [Date.parse(test.at)] : [])),
    ]),
  ].sort((a, b) => a - b);
  const versions = await tx.$queryRaw<
    {
      id: string;
      validFrom: Date;
      validUntil: Date | null;
      freshUntil: Date;
      publicUse: boolean;
      embargoUntil: Date | null;
      audiences: unknown;
    }[]
  >`
    SELECT v.id,v."validFrom",v."validUntil",
      v."fetchedAt"+((src.data->>'maxAgeHours')::double precision*interval '1 hour') AS "freshUntil",
      (src.data->>'publicUse'='true') AS "publicUse",
      (src.data->>'embargoUntil')::timestamptz AS "embargoUntil",src.data->'audiences' AS audiences
    FROM "DocumentVersion" v
    JOIN "KnowledgeDocument" d ON d.id=v."documentId"
      AND d."workspaceId"=v."workspaceId" AND d."projectId"=v."projectId"
    JOIN "Entity" src ON src.id=d."sourceId"
      AND src."workspaceId"=d."workspaceId" AND src."projectId"=d."projectId"
    WHERE v."workspaceId"=${scope.workspaceId}::uuid AND v."projectId"=${scope.projectId}::uuid
      AND v.state='active' AND d."activeVersionId"=v.id
      AND src.kind='sources' AND src.data->>'status'='active' AND src.data->>'modelUse'='true'
      AND src.data->>'authority' IN ('official','website','research')
      AND v."sourceGeneration"=(src.data->>'generation')::int
      AND EXISTS (
        SELECT 1 FROM "KnowledgeChunk" c WHERE c."documentVersionId"=v.id
          AND c."workspaceId"=v."workspaceId" AND c."projectId"=v."projectId"
      )
    ORDER BY v.id
  `;
  const defaultCutoff = Date.parse(evaluationAt);
  const currentTime = Date.now();
  const checkCurrent =
    requireCurrentEligibility && cases.some((test) => !test.at);
  return hash({
    cutoffs,
    versions: versions.map((version) => {
      const starts = version.validFrom.getTime();
      const ends = Math.min(
        version.validUntil?.getTime() ?? Infinity,
        version.freshUntil.getTime(),
      );
      const embargoEnds = version.embargoUntil?.getTime() ?? -Infinity;
      const permissions = Array.isArray(version.audiences)
        ? [...new Set(version.audiences)].sort()
        : ["all"];
      const eligibleAt = (cutoff: number) =>
        starts <= cutoff && cutoff < ends
          ? version.publicUse && cutoff >= embargoEnds
            ? 2
            : 1
          : 0;
      if (checkCurrent && eligibleAt(defaultCutoff) !== eligibleAt(currentTime))
        throw new DomainError("INDEX_EVALUATION_ELIGIBILITY_CHANGED", 409);
      return [version.id, permissions, cutoffs.map(eligibleAt)];
    }),
  });
}

export type EvaluationChunkReference = {
  chunkId: string;
  chunkHash: string;
  passageHash: string;
  documentId: string;
  documentVersionId: string;
  documentContentHash: string;
  sourceId: string;
  sourcePolicyFingerprint: string;
  position: number;
};

/** An unchanged passage can be found after rechunking. Edited or ambiguous passages need review. */
export function resolveEvaluationChunkReference(
  reference: EvaluationChunkReference,
  chunks: readonly EvaluationChunkReference[],
) {
  const matches = chunks.filter(
    (chunk) =>
      chunk.sourceId === reference.sourceId &&
      chunk.documentId === reference.documentId &&
      chunk.documentContentHash === reference.documentContentHash &&
      chunk.sourcePolicyFingerprint === reference.sourcePolicyFingerprint &&
      chunk.passageHash === reference.passageHash,
  );
  return (
    matches.find((chunk) => chunk.chunkId === reference.chunkId)?.chunkId ??
    (matches.length === 1 ? matches[0]!.chunkId : null)
  );
}

export async function sealEvaluationDataset(
  tx: DbTx,
  scope: Scope,
  input: {
    indexId: string;
    datasetVersion: string;
    datasetRole: EvaluationDatasetRole;
    cases: readonly DatasetCase[];
    excludeRunId?: string;
    /** Resolves only references from the scoped, allowed corpus that this run can address. */
    manifest: readonly { chunkId: string }[];
  },
) {
  const datasetFingerprint = evaluationDatasetFingerprint(input.cases);
  const questionFingerprints = [
    ...new Set(input.cases.map((test) => questionFingerprint(test.query))),
  ].sort();
  const questions = new Set(questionFingerprints);
  const datasetContentFingerprint = evaluationContentFingerprint(input.cases);
  const runs = await tx.$queryRaw<
    {
      id: string;
      version: string;
      fingerprint: string | null;
      contentFingerprint: string | null;
      role: string;
      overlappingQuestions: boolean;
      cases: DatasetCase[] | null;
    }[]
  >`SELECT id, data->>'datasetVersion' AS version,
             data->>'datasetFingerprint' AS fingerprint,
             data->>'datasetContentFingerprint' AS "contentFingerprint",
             COALESCE(data->>'datasetRole','acceptance') AS role,
             COALESCE(data->'questionFingerprints' ?| ${questionFingerprints}::text[],false) AS "overlappingQuestions",
             CASE WHEN data->>'datasetFingerprint' IS NULL OR
                       data->>'datasetContentFingerprint' IS NULL OR
                       (data->'questionFingerprints' IS NULL AND COALESCE(data->>'datasetRole','acceptance')<>${input.datasetRole})
                  THEN data->'cases' END AS cases
      FROM "Entity"
      WHERE "workspaceId"=${scope.workspaceId}::uuid AND "projectId"=${scope.projectId}::uuid
        AND kind='index_evaluations'
        AND (
          data->>'datasetVersion'=${input.datasetVersion} OR
          data->>'datasetContentFingerprint'=${datasetContentFingerprint} OR
          (COALESCE(data->>'datasetRole','acceptance')<>${input.datasetRole}
            AND (data->'questionFingerprints' IS NULL OR data->'questionFingerprints' ?| ${questionFingerprints}::text[]))
        )`;
  for (const run of runs) {
    if (run.id === input.excludeRunId) continue;
    const cases =
      Array.isArray(run.cases) && run.cases.length ? run.cases : null;
    const previous =
      run.fingerprint ?? (cases ? evaluationDatasetFingerprint(cases) : null);
    if (
      run.version === input.datasetVersion &&
      previous &&
      (previous !== datasetFingerprint || run.role !== input.datasetRole)
    )
      throw new DomainError("EVALUATION_DATASET_VERSION_CONFLICT", 409);
    if (
      run.role !== input.datasetRole &&
      (run.contentFingerprint ??
        (cases ? evaluationContentFingerprint(cases) : null)) ===
        datasetContentFingerprint
    )
      throw new DomainError("EVALUATION_DATASET_ROLE_CONFLICT", 409);
    if (
      run.role !== input.datasetRole &&
      (run.overlappingQuestions ||
        cases?.some(
          (test) =>
            typeof test.query === "string" &&
            questions.has(questionFingerprint(test.query)),
        ))
    )
      throw new DomainError("EVALUATION_DATASET_ROLE_CONFLICT", 409);
  }

  const allowedIds = new Set(input.manifest.map((row) => row.chunkId));
  const chunkIds = [
    ...new Set(
      input.cases.flatMap((test) => [
        ...test.expectedChunkIds,
        ...(test.forbiddenChunkIds ?? []),
      ]),
    ),
  ].filter((id) => allowedIds.has(id));
  const datasetReferences = await readChunkReferences(
    tx,
    scope,
    input.indexId,
    { chunkIds },
  );
  return {
    datasetFingerprint,
    datasetContentFingerprint,
    questionFingerprints,
    datasetReferences,
  };
}

async function readChunkReferences(
  tx: DbTx,
  scope: Scope,
  indexId: string,
  selector:
    | { chunkIds: string[]; documentIds?: never }
    | { documentIds: string[]; chunkIds?: never },
) {
  const chunks = await tx.$queryRaw<
    (Omit<
      EvaluationChunkReference,
      "sourcePolicyFingerprint" | "passageHash"
    > & {
      text: string;
      source: unknown;
    })[]
  >`
    SELECT c.id AS "chunkId",c.text,c."chunkHash",c.position,
           v.id AS "documentVersionId",v."contentHash" AS "documentContentHash",
           d.id AS "documentId",d."sourceId",src.data AS source
    FROM "KnowledgeIndex" i
    CROSS JOIN LATERAL jsonb_array_elements(i.manifest) m
    JOIN "KnowledgeChunk" c ON c.id=(m->>'chunkId')::uuid
      AND c."workspaceId"=i."workspaceId" AND c."projectId"=i."projectId"
    JOIN "DocumentVersion" v ON v.id=c."documentVersionId"
      AND v."workspaceId"=c."workspaceId" AND v."projectId"=c."projectId"
    JOIN "KnowledgeDocument" d ON d.id=v."documentId"
      AND d."workspaceId"=v."workspaceId" AND d."projectId"=v."projectId"
    JOIN "Entity" src ON src.id=d."sourceId"
      AND src."workspaceId"=d."workspaceId" AND src."projectId"=d."projectId"
    WHERE i."workspaceId"=${scope.workspaceId}::uuid AND i."projectId"=${scope.projectId}::uuid
      AND i.id=${indexId}::uuid AND d."activeVersionId"=v.id AND v.state='active'
      AND src.kind='sources' AND src.data->>'status'='active' AND src.data->>'modelUse'='true'
      AND src.data->>'authority' IN ('official','website','research')
      AND v."sourceGeneration"=(src.data->>'generation')::int
      AND (c.id=ANY(${selector.chunkIds ?? []}::uuid[]) OR d.id=ANY(${selector.documentIds ?? []}::uuid[]))
    ORDER BY c.id
  `;
  const policies = new Map<string, string>();
  return chunks.map(
    ({ source, text, ...reference }): EvaluationChunkReference => {
      const { sourceId } = reference;
      let policy = policies.get(sourceId);
      if (!policy) {
        const current = sourceData(source);
        policy = hash({
          status: current.status,
          generation: current.generation,
          publicUse: current.publicUse,
          modelUse: current.modelUse,
          authority: current.authority,
          maxAgeHours: current.maxAgeHours,
          embargoUntil: current.embargoUntil ?? null,
          audiences: [...new Set(current.audiences ?? ["all"])].sort(),
        });
        policies.set(sourceId, policy);
      }
      return {
        ...reference,
        passageHash: hash(text),
        sourcePolicyFingerprint: policy,
      };
    },
  );
}

/** Rebind existing labels without reinterpreting a question or its expected answer. */
export async function rebindDevelopmentDataset<T extends DatasetCase>(
  tx: DbTx,
  scope: Scope,
  input: {
    runId: string;
    indexId: string;
    datasetVersion: string;
    evaluationAt: string;
    cases: T[];
    manifest: readonly { chunkId: string }[];
  },
) {
  const run = data(await entity(tx, scope, "index_evaluations", input.runId));
  if (
    run.status !== "completed" ||
    run.datasetRole !== "development" ||
    run.datasetVersion === input.datasetVersion ||
    run.evaluationAt !== input.evaluationAt ||
    !Array.isArray(run.datasetReferences) ||
    !run.datasetFingerprint ||
    run.datasetFingerprint !== evaluationDatasetFingerprint(input.cases)
  )
    throw new DomainError("EVALUATION_REBIND_SOURCE_MISMATCH", 409);

  const references = new Map(
    (run.datasetReferences as EvaluationChunkReference[]).map((reference) => [
      reference.chunkId,
      reference,
    ]),
  );
  const currentIds = new Set(input.manifest.map((row) => row.chunkId));
  const candidates = await readChunkReferences(tx, scope, input.indexId, {
    documentIds: [
      ...new Set(
        [...references.values()].map((reference) => reference.documentId),
      ),
    ],
  });
  const current = new Map<string, EvaluationChunkReference[]>();
  for (const candidate of candidates) {
    if (!currentIds.has(candidate.chunkId)) continue;
    const sameDocument = current.get(candidate.documentId) ?? [];
    sameDocument.push(candidate);
    current.set(candidate.documentId, sameDocument);
  }
  const resolutions = new Map<string, string>();
  function rebind(chunkId: string, required: boolean) {
    const alreadyResolved = resolutions.get(chunkId);
    if (alreadyResolved) return alreadyResolved;
    const reference = references.get(chunkId);
    // Negative tests can intentionally name a foreign or revoked chunk absent
    // from the original corpus. Keep those labels; never resolve them across projects.
    if (!reference && !required && !currentIds.has(chunkId)) return chunkId;
    const next =
      reference &&
      resolveEvaluationChunkReference(
        reference,
        current.get(reference.documentId) ?? [],
      );
    if (!next)
      throw new DomainError("EVALUATION_REBIND_TARGET_UNAVAILABLE", 409);
    resolutions.set(chunkId, next);
    return next;
  }
  return input.cases.map((test) => ({
    ...test,
    expectedChunkIds: test.expectedChunkIds.map((id) => rebind(id, true)),
    forbiddenChunkIds: (test.forbiddenChunkIds ?? []).map((id) =>
      rebind(id, false),
    ),
  }));
}
