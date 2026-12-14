import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { keywordAdoptInput, keywordEntry } from "./keyword-contract.ts";
import {
  loadResearchCandidates,
  maxAnalyzedResearchRuns,
} from "./keyword-research-analysis.ts";
import { getKeywordResearch } from "./keyword-research.ts";
import { keywordKey, recordKeywordObservation } from "./keyword-store.ts";

const maxCandidates = 20;
const selections = z
  .array(
    z.strictObject({
      researchId: z.uuid(),
      candidateIds: z
        .array(z.string().regex(/^[a-f0-9]{64}$/))
        .min(1)
        .max(maxCandidates),
    }),
  )
  .min(1)
  .max(maxAnalyzedResearchRuns);

export const keywordResearchAdoptionInput = z.strictObject({
  websiteId: z.uuid(),
  id: z.uuid().optional(),
  keywords: keywordAdoptInput.shape.keywords.max(maxCandidates).optional(),
  stage: keywordAdoptInput.shape.stage,
  selections: selections.optional(),
});

type AdoptionInput = z.output<typeof keywordResearchAdoptionInput>;
type BatchSelection = z.output<typeof selections>;

export function researchAdoptionSelection(input: AdoptionInput) {
  const { id, keywords, selections } = input;
  if (selections !== undefined) {
    const distinctRuns = new Set(
      selections.map(({ researchId }) => researchId),
    );
    const requested = selections.reduce(
      (sum, group) => sum + group.candidateIds.length,
      0,
    );
    if (
      id !== undefined ||
      keywords !== undefined ||
      distinctRuns.size !== selections.length ||
      requested > maxCandidates
    ) {
      throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_INVALID", 400);
    }
    return { kind: "batch" as const, selections };
  }
  if (id === undefined || keywords === undefined) {
    throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_INVALID", 400);
  }
  return { kind: "legacy" as const, id, keywords };
}

async function resolveResearchAdoption(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  selections: BatchSelection,
) {
  const researchIds = selections.map(({ researchId }) => researchId);
  const { candidates } = await loadResearchCandidates(
    tx,
    scope,
    websiteId,
    researchIds,
  );
  const keyOf = (researchId: string, candidateId: string) =>
    researchId + ":" + candidateId;
  const byReference = new Map(
    candidates.map((candidate) => [
      keyOf(candidate.researchId, candidate.candidateId),
      candidate,
    ]),
  );
  const requested = selections.flatMap(({ researchId, candidateIds }) =>
    candidateIds.map((candidateId) => {
      const match = byReference.get(keyOf(researchId, candidateId));
      if (!match) {
        throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_STALE", 409);
      }
      return match;
    }),
  );
  requested.sort(
    (left, right) =>
      right.observedAt.getTime() - left.observedAt.getTime() ||
      left.researchId.localeCompare(right.researchId) ||
      left.candidateId.localeCompare(right.candidateId),
  );

  const byMarketKeyword = new Map<string, (typeof requested)[number]>();
  for (const candidate of requested) {
    const key = JSON.stringify([
      candidate.country,
      candidate.language,
      keywordKey(candidate.observation.keyword),
    ]);
    if (!byMarketKeyword.has(key)) byMarketKeyword.set(key, candidate);
  }
  return { researchIds, candidates: [...byMarketKeyword.values()] };
}

export async function validateResearchAdoption(
  tx: DbTx,
  scope: Scope,
  input: AdoptionInput,
) {
  const selection = researchAdoptionSelection(input);
  if (selection.kind === "batch") {
    await resolveResearchAdoption(
      tx,
      scope,
      input.websiteId,
      selection.selections,
    );
    return;
  }
  const run = await getKeywordResearch(
    tx,
    scope,
    input.websiteId,
    selection.id,
  );
  const available = new Set(
    run.items.map(({ keyword }) => keywordKey(keyword)),
  );
  if (
    selection.keywords.some((keyword) => !available.has(keywordKey(keyword)))
  ) {
    throw new DomainError("SEO_KEYWORD_RESEARCH_SELECTION_INVALID", 409);
  }
}

export async function reviewResearchAdoption(
  tx: DbTx,
  scope: Scope,
  input: AdoptionInput,
) {
  try {
    const selection = researchAdoptionSelection(input);
    if (selection.kind === "legacy") return {};
    const { candidates } = await resolveResearchAdoption(
      tx,
      scope,
      input.websiteId,
      selection.selections,
    );
    return {
      reviewKeywords: candidates.map((candidate) => ({
        keyword: candidate.observation.keyword,
        country: candidate.country,
        language: candidate.language,
        researchId: candidate.researchId,
      })),
    };
  } catch (error) {
    if (error instanceof DomainError && error.status < 500) {
      return { selectionUnavailable: true };
    }
    throw error;
  }
}

export async function adoptResearchBatch(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  selections: BatchSelection,
  stage: AdoptionInput["stage"],
) {
  const { researchIds, candidates } = await resolveResearchAdoption(
    tx,
    scope,
    websiteId,
    selections,
  );
  for (const {
    observation,
    researchId,
    provider,
    capability,
    observedAt,
    country,
    language,
  } of candidates) {
    const entry = keywordEntry.parse({
      keyword: observation.keyword,
      country,
      language,
      stage,
    });
    await recordKeywordObservation(tx, scope, websiteId, entry, observation, {
      researchId,
      provider,
      capability,
      observedAt,
    });
  }
  await audit(tx, scope, "seo.keyword_research_adopted", websiteId, {
    researchIds,
    count: candidates.length,
  });
  return {
    websiteId,
    researchIds,
    count: candidates.length,
    status: "adopted",
  };
}
