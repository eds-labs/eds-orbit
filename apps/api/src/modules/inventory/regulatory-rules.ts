import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  countryRestrictions,
  inventoryRecall,
  type CountryRulesEdit,
  type ProductOperationAssessment,
  type Recall,
  type RecallTrace,
  type recallDraft,
  type recallEdit,
  type recallAction,
  type recallTransition,
} from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import type { z } from "zod";
import {
  registeredProductRecallTask,
  registeredProductRecallTrace,
} from "../../platform/modules/contributions.ts";
import { audit, canonical, DomainError } from "../../shared.ts";
import { requireRow, tenant } from "./product-safety-data.ts";

type CountryRow = Prisma.InventoryCountryRuleRevisionGetPayload<object>;
type RecallRow = Prisma.InventoryRecallRevisionGetPayload<object>;
const date = (value: string | null) =>
  value === null ? null : new Date(value);
const iso = (value: Date | null) => value?.toISOString() ?? null;
const available = (start: Date | null, end: Date | null, at: Date) =>
  (!start || start <= at) && (!end || at < end);

async function articleFor(tx: DbTx, scope: Scope, id: string) {
  return requireRow(
    await tx.inventoryArticle.findFirst({
      where: { ...tenant(scope), id },
      select: { id: true, version: true },
    }),
  );
}

export async function countryRules(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
) {
  if (!articleIds.length) return [];
  return tx.$queryRaw<CountryRow[]>`
    SELECT current.* FROM (
      SELECT DISTINCT ON ("articleId","ruleId") *
      FROM "InventoryCountryRuleRevision"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
        AND "articleId" = ANY(${articleIds}::uuid[])
      ORDER BY "articleId","ruleId",revision DESC
    ) current WHERE NOT current.deleted
  `;
}

export async function activeProductRecalls(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
  at: Date,
) {
  if (!articleIds.length) return [];
  return tx.$queryRaw<
    (Pick<RecallRow, "recallId" | "title" | "revision" | "effectiveAt"> & {
      articleId: string;
    })[]
  >`
    SELECT r."recallId", r.title, r.revision, r."effectiveAt", coverage."articleId"
    FROM "InventoryRecallArticle" coverage JOIN "InventoryRecallRevision" r
      ON (r."workspaceId",r."projectId",r.id) = (coverage."workspaceId",coverage."projectId",coverage."revisionId")
    WHERE coverage."workspaceId" = ${scope.workspaceId}::uuid AND coverage."projectId" = ${scope.projectId}::uuid
      AND coverage."articleId" = ANY(${articleIds}::uuid[])
      AND r.hold AND r."effectiveAt" <= ${at}
      AND NOT EXISTS (
        SELECT 1 FROM "InventoryRecallRevision" newer
        WHERE (newer."projectId",newer."recallId") = (r."projectId",r."recallId") AND newer.revision > r.revision
      )
    ORDER BY r."recallId", coverage."articleId"
  `;
}

const editableRule = (row: CountryRow) => ({
  id: row.ruleId,
  mode: row.mode,
  countries: row.countries,
  actions: row.actions,
  reason: row.reason,
  source: row.source,
  startAt: iso(row.startAt),
  endAt: iso(row.endAt),
});

export async function readCountryRestrictions(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const article = await articleFor(tx, scope, articleId);
  const now = new Date();
  const [rules, recalls] = await Promise.all([
    countryRules(tx, scope, [articleId]),
    activeProductRecalls(tx, scope, [articleId], now),
  ]);
  return countryRestrictions.parse({
    version: article.version,
    rules: rules.map((row) => ({
      ...editableRule(row),
      revision: row.revision,
    })),
    activeRuleIds: rules
      .filter((row) => available(row.startAt, row.endAt, now))
      .map(({ ruleId }) => ruleId),
    activeRecalls: recalls.map((row) => ({
      id: row.recallId,
      title: row.title,
      revision: row.revision,
      effectiveAt: row.effectiveAt.toISOString(),
    })),
  });
}

export async function saveCountryRestrictions(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: CountryRulesEdit,
) {
  const article = await articleFor(tx, scope, articleId);
  if (article.version !== input.version)
    throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
  const previous = await countryRules(tx, scope, [articleId]);
  const untouched = new Map(previous.map((row) => [row.ruleId, row]));
  const writes: Prisma.InventoryCountryRuleRevisionCreateManyInput[] = [];
  for (const { id, ...rule } of input.rules) {
    if (rule.countries.some((country) => !isErpCountryCode(country)))
      throw new DomainError("REGULATORY_UNKNOWN_COUNTRY", 422);
    const old = id && untouched.get(id);
    if (id && !old) throw new DomainError("COUNTRY_RULE_INVALID", 409);
    if (id) untouched.delete(id);
    const normalized = {
      ...rule,
      id,
      countries: [...rule.countries].sort(),
      actions: [...rule.actions].sort(),
      startAt: iso(date(rule.startAt)),
      endAt: iso(date(rule.endAt)),
    };
    if (old && canonical(editableRule(old)) === canonical(normalized)) continue;
    const { id: ruleId, startAt, endAt, ...fields } = normalized;
    writes.push({
      ...ids(scope),
      ...fields,
      articleId,
      ruleId: ruleId ?? randomUUID(),
      revision: old ? old.revision + 1 : 1,
      startAt: date(startAt),
      endAt: date(endAt),
      recordedBy: scope.userId,
    });
  }
  for (const row of untouched.values()) {
    const { mode, countries, actions, startAt, endAt, reason, source } = row;
    writes.push({
      ...ids(scope),
      articleId,
      ruleId: row.ruleId,
      revision: row.revision + 1,
      mode,
      countries,
      actions,
      startAt,
      endAt,
      reason,
      source,
      deleted: true,
      recordedBy: scope.userId,
    });
  }
  if (writes.length) {
    const updated = await tx.inventoryArticle.updateMany({
      where: { ...tenant(scope), id: articleId, version: input.version },
      data: { version: { increment: 1 } },
    });
    if (!updated.count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
    await tx.inventoryCountryRuleRevision.createMany({ data: writes });
    await audit(tx, scope, "inventory.country_rules.updated", articleId, {
      count: writes.length,
    });
  }
  return readCountryRestrictions(tx, scope, articleId);
}

async function recallHead(tx: DbTx, scope: Scope, recallId: string) {
  return requireRow(
    await tx.inventoryRecallRevision.findFirst({
      where: { ...tenant(scope), recallId },
      orderBy: { revision: "desc" },
    }),
  );
}

async function recallViews(tx: DbTx, scope: Scope, rows: RecallRow[]) {
  const coverage = rows.length
    ? await tx.inventoryRecallArticle.findMany({
        where: {
          ...tenant(scope),
          revisionId: { in: rows.map(({ id }) => id) },
        },
        select: { articleId: true, revisionId: true },
        orderBy: { articleId: "asc" },
      })
    : [];
  const byRevision = new Map<string, string[]>();
  for (const row of coverage) {
    const list = byRevision.get(row.revisionId) ?? [];
    list.push(row.articleId);
    byRevision.set(row.revisionId, list);
  }
  const now = new Date();
  return rows.map(
    ({
      id,
      recallId,
      workspaceId: _,
      projectId: _project,
      effectiveAt,
      recordedAt,
      ...row
    }) =>
      inventoryRecall.parse({
        ...row,
        id: recallId,
        active: row.hold && effectiveAt <= now,
        articleIds: byRevision.get(id) ?? [],
        effectiveAt: effectiveAt.toISOString(),
        recordedAt: recordedAt.toISOString(),
      }),
  );
}

export async function listProductRecalls(
  tx: DbTx,
  scope: Scope,
  articleId?: string,
) {
  if (articleId) await articleFor(tx, scope, articleId);
  const filter = articleId
    ? Prisma.sql`WHERE EXISTS (
    SELECT 1 FROM "InventoryRecallArticle" c
    WHERE (c."workspaceId",c."projectId",c."revisionId",c."articleId") = (current."workspaceId",current."projectId",current.id,${articleId}::uuid)
  )`
    : Prisma.empty;
  const rows = await tx.$queryRaw<RecallRow[]>`
    SELECT current.* FROM (
      SELECT DISTINCT ON ("recallId") * FROM "InventoryRecallRevision"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      ORDER BY "recallId",revision DESC
    ) current ${filter} ORDER BY current."recordedAt" DESC, current.id
  `;
  return { items: await recallViews(tx, scope, rows) };
}

export async function readProductRecall(
  tx: DbTx,
  scope: Scope,
  recallId: string,
) {
  const rows = await tx.inventoryRecallRevision.findMany({
    where: { ...tenant(scope), recallId },
    orderBy: { revision: "desc" },
  });
  const current = (await recallViews(tx, scope, [requireRow(rows[0])]))[0]!;
  return {
    ...current,
    history: rows.map(
      ({
        revision,
        status,
        hold,
        effectiveAt,
        recordedAt,
        recordedBy,
        actionReason,
      }) => ({
        revision,
        status: inventoryRecall.shape.status.parse(status),
        hold,
        effectiveAt: effectiveAt.toISOString(),
        recordedAt: recordedAt.toISOString(),
        recordedBy,
        actionReason,
      }),
    ),
  };
}

type RecallDraft = z.infer<typeof recallDraft>;
async function appendRecall(
  tx: DbTx,
  scope: Scope,
  fields: RecallDraft,
  state: Pick<
    RecallRow,
    "recallId" | "revision" | "status" | "hold" | "ownerId" | "actionReason"
  >,
) {
  const { effectiveAt, articleIds, ...draft } = fields;
  if (
    (await tx.inventoryArticle.count({
      where: { ...tenant(scope), id: { in: articleIds } },
    })) !== articleIds.length
  )
    throw new DomainError("NOT_FOUND", 404);
  const current = await tx.inventoryRecallRevision.create({
    data: {
      ...ids(scope),
      ...draft,
      ...state,
      recordedBy: scope.userId,
      effectiveAt: new Date(effectiveAt),
    },
  });
  await tx.inventoryRecallArticle.createMany({
    data: articleIds.map((articleId) => ({
      ...tenant(scope),
      articleId,
      revisionId: current.id,
    })),
  });
  await audit(tx, scope, "inventory.recall.revised", current.recallId, {
    revision: current.revision,
    status: current.status,
    hold: current.hold,
    articleCount: articleIds.length,
  });
  return (await recallViews(tx, scope, [current]))[0]!;
}

export function createProductRecall(
  tx: DbTx,
  scope: Scope,
  input: RecallDraft,
) {
  return appendRecall(tx, scope, input, {
    recallId: randomUUID(),
    revision: 1,
    status: "draft",
    hold: false,
    ownerId: scope.userId,
    actionReason: null,
  });
}

export async function editProductRecall(
  tx: DbTx,
  scope: Scope,
  recallId: string,
  input: z.infer<typeof recallEdit>,
) {
  const { revision, ...draft } = input;
  const current = await recallHead(tx, scope, recallId);
  if (current.revision !== revision)
    throw new DomainError("RECALL_VERSION_CONFLICT", 409);
  if (current.status !== "draft")
    throw new DomainError("RECALL_EDIT_DRAFT_ONLY", 409);
  return appendRecall(tx, scope, draft, {
    recallId,
    revision: revision + 1,
    status: current.status,
    hold: current.hold,
    ownerId: current.ownerId,
    actionReason: null,
  });
}

export async function transitionProductRecall(
  tx: DbTx,
  scope: Scope,
  recallId: string,
  action: z.infer<typeof recallAction>,
  input: z.infer<typeof recallTransition>,
) {
  const {
    revision,
    status,
    hold,
    ownerId,
    title,
    reason,
    source,
    articleIds,
    effectiveAt,
  } = await readProductRecall(tx, scope, recallId);
  if (revision !== input.revision)
    throw new DomainError("RECALL_VERSION_CONFLICT", 409);
  if (
    (action === "activate" && status !== "draft") ||
    (action === "close" && status !== "open") ||
    (action === "lift" && !hold)
  )
    throw new DomainError("RECALL_STATE_CONFLICT", 409);
  return appendRecall(
    tx,
    scope,
    { title, reason, source, articleIds, effectiveAt },
    {
      recallId,
      revision: revision + 1,
      ownerId,
      actionReason: input.reason,
      status:
        action === "activate" ? "open" : action === "close" ? "closed" : status,
      hold: action === "activate" || (action !== "lift" && hold),
    },
  );
}

export async function prepareProductRecallTask(
  tx: DbTx,
  scope: Scope,
  recallId: string,
) {
  const recall = await readProductRecall(tx, scope, recallId);
  if (recall.status === "draft")
    throw new DomainError("RECALL_STATE_CONFLICT", 409);
  const create = registeredProductRecallTask();
  if (!create) throw new DomainError("RECALL_WORK_UNAVAILABLE", 404);
  const originPath = `/p/${scope.projectId}/inventory/articles/${recall.articleIds[0]}?safetyPane=recalls&recall=${recall.id}`;
  return create(tx, scope, originPath);
}

export async function traceProductRecall(
  tx: DbTx,
  scope: Scope,
  recall: Recall,
) {
  const unavailable: RecallTrace = {
    status: "unavailable",
    items: [],
    unresolved: 0,
    truncated: false,
  };
  const providers = await Promise.all(
    (["sales", "logistics"] as const).map(async (module) => {
      const trace = registeredProductRecallTrace(module);
      return {
        module,
        ...(trace ? await trace(tx, scope, recall.articleIds) : unavailable),
      };
    }),
  );
  return { scope: "article_only" as const, providers };
}

export async function evaluateRestrictions(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
  action: ProductOperationAssessment["action"],
  country: string | null,
  now: Date,
) {
  const issues: ProductOperationAssessment["issues"] = [];
  const revisions: ProductOperationAssessment["revisions"] = [];
  let blocked = false;
  const required = new Set<string>();
  if (action === "return_transport")
    return { issues, revisions, blocked, required };
  const relevantAction = action === "label" ? "dispatch" : action;
  const [allRules, recalls] = await Promise.all([
    countryRules(tx, scope, articleIds),
    activeProductRecalls(tx, scope, articleIds, now),
  ]);
  for (const row of recalls) {
    blocked = true;
    issues.push({
      code: "PRODUCT_RECALL_HOLD",
      articleId: row.articleId,
      sourceId: row.recallId,
    });
    revisions.push({
      domain: "recall",
      id: row.recallId,
      revision: String(row.revision),
    });
  }
  for (const row of allRules) {
    if (
      !row.actions.includes(relevantAction) ||
      !available(row.startAt, row.endAt, now)
    )
      continue;
    required.add(row.articleId);
    revisions.push({
      domain: "country",
      id: row.ruleId,
      revision: String(row.revision),
    });
    if (row.mode === "unrestricted") continue;
    if (!country || !isErpCountryCode(country)) {
      issues.push({
        code: "PRODUCT_DESTINATION_REQUIRED",
        articleId: row.articleId,
        sourceId: row.ruleId,
      });
      continue;
    }
    const matches = row.countries.includes(country);
    if (
      (row.mode === "deny" && matches) ||
      (row.mode === "allow" && !matches)
    ) {
      blocked = true;
      issues.push({
        code: "PRODUCT_COUNTRY_RESTRICTED",
        articleId: row.articleId,
        sourceId: row.ruleId,
      });
    }
  }
  return { issues, revisions, blocked, required };
}
