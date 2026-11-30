import { z } from "zod";
import {
  modelParameters,
  serviceArgs,
} from "../../platform/tasks/operation-tools.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  sourceData,
  servesConsumer,
} from "../../../../../packages/knowledge/src/index.ts";
import {
  defineTool,
  type ToolContext,
} from "../../platform/agents/tools/registry.ts";
import {
  listUsableFacts,
  usableFactsByIds,
} from "../../platform/knowledge/facts.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, PROJECT_READ } from "../../platform/tenancy/permissions.ts";
import { data, DomainError, hash } from "../../shared.ts";
import {
  activeEditorialParameters,
  editorialKnowledgeAllowed,
} from "./editorial.ts";
import { CMS_READ } from "./permissions.ts";
import { requireCms } from "./gate.ts";

/** Public facts only; the agent's explicit source/audience restriction narrows them further. */
async function sourceAllowed(tx: DbTx, ctx: ToolContext, sourceId: string) {
  const restriction = ctx.principal?.allow.knowledge;
  if (restriction?.sourceIds && !restriction.sourceIds.includes(sourceId))
    return false;
  const row = await tx.entity.findFirst({
    where: { id: sourceId, projectId: ctx.scope.projectId, kind: "sources" },
  });
  if (!row) return false;
  const source = sourceData(row.data);
  if (
    source.status !== "active" ||
    !servesConsumer(source.audiences, "marketing")
  )
    return false;
  const audiences = source.audiences ?? ["all"];
  return (
    !restriction?.audiences ||
    audiences.some((a) => restriction.audiences!.includes(a))
  );
}

export const editorialEvidence = z
  .array(
    z.strictObject({
      id: z.uuid(),
      version: z.int().positive(),
      language: z.string(),
      market: z.string(),
    }),
  )
  .max(20);
export type EditorialEvidence = z.infer<typeof editorialEvidence>;

export async function publicFactEvidence(
  tx: DbTx,
  ctx: ToolContext,
  ids: readonly string[],
): Promise<EditorialEvidence> {
  if (!ids.length) return [];
  if (!(await editorialKnowledgeAllowed(tx, ctx.scope, ctx.principal)))
    throw new DomainError("CMS_EDITORIAL_KNOWLEDGE_REQUIRED", 403);
  authorize(moduleScope(ctx.scope, "knowledge"), PROJECT_READ);
  const out: EditorialEvidence = [];
  for (const id of [...new Set(ids)]) {
    const row = await tx.entity.findFirst({
      where: { id, projectId: ctx.scope.projectId, kind: "facts" },
    });
    if (!row) throw new DomainError("FACT_NOT_USABLE", 409);
    const f = data(row);
    const language = String(f.language),
      market = String(f.market ?? "global");
    const usable = await usableFactsByIds(tx, ctx.scope, [id], {
      at: new Date(),
      language,
      market,
    });
    if (!usable.has(id) || !(await sourceAllowed(tx, ctx, String(f.sourceId))))
      throw new DomainError("FACT_NOT_USABLE", 409);
    out.push({ id, version: row.version, language, market });
  }
  return out;
}

const evidenceContentKey = (content: {
  title: string;
  excerpt?: string | null;
  body: unknown;
  seo: unknown;
  fields?: unknown;
}) =>
  hash({
    title: content.title,
    excerpt: content.excerpt ?? "",
    body: content.body,
    seo: content.seo,
    fields: content.fields ?? {},
  });

/** Preserve evidence for old immutable revisions when a newer draft is reviewed. */
export async function saveEditorialEvidence(
  tx: DbTx,
  scope: Scope,
  entryId: string,
  evidence: EditorialEvidence,
) {
  const entry = await tx.cmsEntry.findFirstOrThrow({
    where: { id: entryId, projectId: scope.projectId },
  });
  const draft = await tx.cmsDraft.findFirstOrThrow({
    where: { entryId, projectId: scope.projectId },
  });
  const ref = (entry.originRef ?? {}) as Record<string, any>;
  const byContent = {
    ...(ref.editorialEvidenceByContent ?? {}),
    [evidenceContentKey(draft)]: evidence,
  };
  if (Object.keys(byContent).length > 100)
    throw new DomainError("CMS_EDITORIAL_HISTORY_LIMIT", 409);
  await tx.cmsEntry.update({
    where: { id: entryId },
    data: {
      originRef: {
        ...ref,
        editorialEvidence: ref.editorialEvidence ?? evidence,
        editorialEvidenceByContent: byContent,
      },
    },
  });
}

/** Bind evidence once to an immutable revision; later drafts cannot refresh an old approval. */
export async function freezeEditorialRevision(
  tx: DbTx,
  scope: Scope,
  entryId: string,
  revision: { id: string } & Parameters<typeof evidenceContentKey>[0],
) {
  const entry = await tx.cmsEntry.findFirstOrThrow({
    where: { id: entryId, projectId: scope.projectId },
    select: { originRef: true },
  });
  const ref = (entry.originRef ?? {}) as Record<string, any>;
  if (
    ref.editorialEvidence === undefined ||
    ref.editorialEvidenceByRevision?.[revision.id] !== undefined
  )
    return;
  const evidence =
    ref.editorialEvidenceByContent?.[evidenceContentKey(revision)] ??
    ref.editorialEvidence;
  await tx.cmsEntry.update({
    where: { id: entryId },
    data: {
      originRef: {
        ...ref,
        editorialEvidenceByRevision: {
          ...ref.editorialEvidenceByRevision,
          [revision.id]: evidence,
        },
      },
    },
  });
}

/** Rechecked at proposal, decision and publication; generated prose never validates its own evidence. */
export async function editorialEvidenceCurrent(
  tx: DbTx,
  scope: Scope,
  entryId: string,
  content: Parameters<typeof evidenceContentKey>[0] & {
    id?: string;
    contentHash?: string;
  },
) {
  const entry = await tx.cmsEntry.findFirst({
    where: { id: entryId, projectId: scope.projectId },
    select: { originRef: true },
  });
  const ref = entry?.originRef as {
    editorialEvidence?: unknown;
    editorialEvidenceByContent?: Record<string, unknown>;
    editorialEvidenceByRevision?: Record<string, unknown>;
  } | null;
  if (ref?.editorialEvidence === undefined) return true;
  const parsed = editorialEvidence.safeParse(
    content.contentHash && content.id
      ? (ref.editorialEvidenceByRevision?.[content.id] ?? ref.editorialEvidence)
      : (ref.editorialEvidenceByContent?.[evidenceContentKey(content)] ??
          ref.editorialEvidence),
  );
  if (!parsed.success) return false;
  for (const f of parsed.data) {
    const now = await usableFactsByIds(tx, scope, [f.id], {
      at: new Date(),
      language: f.language,
      market: f.market,
    });
    const fact = now.get(f.id);
    if (fact?.version !== f.version) return false;
    const source = await tx.entity.findFirst({
      where: {
        id: String(data(fact).sourceId),
        projectId: scope.projectId,
        kind: "sources",
      },
    });
    if (!source) return false;
    const policy = sourceData(source.data);
    if (
      policy.status !== "active" ||
      !servesConsumer(policy.audiences, "marketing")
    )
      return false;
  }
  return true;
}

const contextInput = z.strictObject({
  q: z.string().trim().min(1).max(100).optional(),
  locale: z.string().max(10).optional(),
});

export const cmsEditorialContextTool = defineTool({
  name: "cms_editorial_context",
  namespace: "cms",
  feature: "cms",
  description:
    "Read this Blog & SEO agent's configured website, editorial brief and current public, model-usable project facts. Facts are filtered by source rights and the agent's knowledge restrictions. No private evidence is returned. Filter q by a fact key or phrase, and locale by a configured article language; use focused reads when factsTruncated is true. Use the returned fact ids when saving product claims.",
  deferLoading: true,
  parameters: modelParameters(contextInput),
  risk: "R0_read",
  permission: CMS_READ,
  exposure: { assistant: false, mcp: false, agent: true },
  catalog: {
    title: { en: "Editorial context", de: "Redaktionskontext" },
    summary: {
      en: "Reads the selected website, brief and public project facts.",
      de: "Liest Zielwebsite, Vorgaben und öffentliche Projektfakten.",
    },
  },
  outputSchema: z.strictObject({
    configuration: z.unknown(),
    site: z.unknown(),
    publicFacts: z.array(z.unknown()),
    factsTruncated: z.boolean(),
    knowledgeAvailable: z.boolean(),
  }),
  async execute(ctx, raw) {
    const args = contextInput.parse(serviceArgs(contextInput, raw));
    const output = await userScoped(ctx.scope, async (tx) => {
      await requireCms(tx, ctx.scope);
      const configuration = await activeEditorialParameters(
        tx,
        ctx.scope,
        ctx.principal,
      );
      if (!configuration)
        throw new DomainError("CMS_EDITORIAL_CONFIG_REQUIRED", 409);
      if (args.locale && !configuration.locales.includes(args.locale))
        throw new DomainError("CMS_EDITORIAL_TARGET_FORBIDDEN", 403);
      const site = await tx.cmsSite.findFirstOrThrow({
        where: { id: configuration.siteId, projectId: ctx.scope.projectId },
        select: {
          id: true,
          name: true,
          baseUrl: true,
          locales: true,
          routes: true,
          contentRules: true,
          verification: true,
        },
      });
      const knowledgeAvailable = await editorialKnowledgeAllowed(
        tx,
        ctx.scope,
        ctx.principal,
      );
      const publicFacts: object[] = [];
      if (knowledgeAvailable) {
        authorize(moduleScope(ctx.scope, "knowledge"), PROJECT_READ);
        for (const language of args.locale
          ? [args.locale]
          : configuration.locales) {
          const rows = await listUsableFacts(tx, ctx.scope, {
            at: new Date(),
            language,
          });
          for (const row of rows) {
            const f = data(row);
            if (
              args.q &&
              !JSON.stringify([f.key, f.value])
                .toLocaleLowerCase()
                .includes(args.q.toLocaleLowerCase())
            )
              continue;
            if (await sourceAllowed(tx, ctx, String(f.sourceId)))
              publicFacts.push({
                id: row.id,
                version: row.version,
                key: f.key,
                value: f.value,
                language: f.language,
                validUntil: f.validUntil ?? null,
              });
          }
        }
      }
      return {
        configuration,
        site,
        publicFacts: publicFacts.slice(0, 20),
        factsTruncated: publicFacts.length > 20,
        knowledgeAvailable,
      };
    });
    return { output, cards: [] };
  },
});
