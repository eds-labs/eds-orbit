import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { articleCalculationCost } from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import {
  salesCostProposalView,
  salesCostWatchSettings,
  salesCostWatchView,
  type SalesCostProposalEvidence,
  type SalesCostWatchInput,
} from "../../../../../packages/schemas/src/sales-cost-proposals.ts";
import {
  assertArticlePricingReference,
  salesPricingArticles,
} from "../inventory/contract.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  authorizeCalculation,
  readArticleCalculationCost,
} from "./article-calculation.ts";
import { reviewArticleCalculation } from "./article-calculation-publication.ts";
import { CALCULATION_MANAGE } from "./permissions.ts";
import { quoteSalePrice } from "./price-quote.ts";
import { listAt } from "./pricing-store.ts";

type Watch = Awaited<ReturnType<DbTx["salesCostWatch"]["create"]>>;
type Proposal = Awaited<ReturnType<DbTx["salesCostProposal"]["create"]>>;
type WatchContext = Pick<Watch, "articleId" | "listId" | "unit"> &
  Pick<SalesCostWatchInput, "currency" | "settings">;
const observation = z.strictObject({
  cost: articleCalculationCost,
  exact: z.tuple([z.string().regex(/^\d+$/), z.string().regex(/^[1-9]\d*$/)]),
  sequence: z.int().nonnegative(),
});
const PAGE_SIZE = 25;
const CHECK_INTERVAL_MS = 5 * 60_000;
const WATCH_LIMIT = 500;
const tenant = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const notFound = () => new DomainError("NOT_FOUND", 404);

function view(row: Watch) {
  return salesCostWatchView.parse({
    id: row.id,
    articleId: row.articleId,
    listId: row.listId,
    currency: row.currency,
    unit: row.unit,
    version: row.version,
    settings: row.configuration,
    enabled: row.enabled,
    configuredBy: row.configuredBy,
    reason: row.reason,
    configuredAt: row.configuredAt.toISOString(),
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastIssue: row.lastIssue,
    nextCheckAt: row.nextCheckAt?.toISOString() ?? null,
  });
}

function proposalView(row: Proposal) {
  const snapshot = row.snapshot as Record<string, unknown>;
  return salesCostProposalView.parse({
    ...snapshot,
    id: row.id,
    watchId: row.watchId,
    watchVersion: row.watchVersion,
    recordedAt: row.recordedAt.toISOString(),
  });
}

async function currentDay(tx: DbTx, scope: Scope, at: Date) {
  const project = await tx.project.findFirstOrThrow({
    where: { workspaceId: scope.workspaceId, id: scope.projectId },
    select: { timezone: true },
  });
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: project.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  return ["year", "month", "day"]
    .map((part) =>
      date.find(({ type }) => type === part)!.value.padStart(2, "0"),
    )
    .join("-");
}

async function readContext(tx: DbTx, s: Scope, target: WatchContext, at: Date) {
  const { articleId, listId, currency, unit, settings } = target;
  const on = await currentDay(tx, s, at);
  const list = await listAt(tx, s, listId, on);
  if (!list || list.currency !== currency)
    throw new DomainError("SALES_COST_WATCH_LIST_UNAVAILABLE", 404);
  const input = {
    currency,
    unit,
    on,
    ...settings,
  };
  const measure = await readArticleCalculationCost(tx, s, articleId, input);
  return { input, ...measure };
}

function matches(
  before: z.output<typeof observation>,
  current: readonly [bigint, bigint],
) {
  return (
    BigInt(before.exact[0]) * current[1] ===
    current[0] * BigInt(before.exact[1])
  );
}

export async function listCostWatches(
  tx: DbTx,
  scope: Scope,
  articleId: string | undefined,
  page: number,
) {
  await authorizeCalculation(tx, scope);
  if (articleId) await assertArticlePricingReference(tx, scope, articleId);
  const rows = await tx.salesCostWatch.findMany({
    where: { ...tenant(scope), articleId },
    orderBy: [{ configuredAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  const selected = rows.slice(0, PAGE_SIZE);
  const [articles, lists] = await Promise.all([
    salesPricingArticles(
      tx,
      scope,
      selected.map(({ articleId }) => ({ articleId })),
    ),
    tx.salesPriceList.findMany({
      where: {
        ...tenant(scope),
        id: { in: selected.map(({ listId }) => listId) },
      },
      select: { id: true, code: true },
    }),
  ]);
  const codes = new Map(lists.map(({ id, code }) => [id, code]));
  return {
    items: selected.map((row, i) => {
      const article = articles[i];
      return {
        ...view(row),
        ...(article && { articleLabel: `${article.sku} · ${article.name}` }),
        listCode: codes.get(row.listId),
      };
    }),
    hasNextPage: rows.length > PAGE_SIZE,
  };
}

async function requireWatch(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.salesCostWatch.findFirst({
    where: { ...tenant(scope), id },
  });
  if (!row) throw notFound();
  return row;
}

export async function listCostProposals(
  tx: DbTx,
  scope: Scope,
  id: string,
  page: number,
) {
  await authorizeCalculation(tx, scope);
  const watch = await requireWatch(tx, scope, id);
  await assertArticlePricingReference(tx, scope, watch.articleId);
  const rows = await tx.salesCostProposal.findMany({
    where: { ...tenant(scope), watchId: id },
    orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  return {
    items: rows.slice(0, PAGE_SIZE).map(proposalView),
    hasNextPage: rows.length > PAGE_SIZE,
  };
}

export async function configureCostWatch(
  tx: DbTx,
  scope: Scope,
  raw: SalesCostWatchInput,
  at = new Date(),
) {
  await authorizeCalculation(tx, scope);
  authorize(scope, CALCULATION_MANAGE);
  const {
    articleId,
    listId,
    currency,
    unit,
    settings,
    expectedVersion,
    requestId,
    enabled,
    reason,
  } = raw;
  const target = { articleId, listId, currency, unit };
  const where = { ...tenant(scope), ...target };
  const request = hash({ actor: scope.userId, raw });
  const replay = await tx.salesCostWatch.findFirst({
    where: { ...tenant(scope), requestId },
  });
  if (replay) {
    if (replay.requestHash !== request)
      throw new DomainError("RETRY_CONFLICT", 409);
    return view(replay);
  }
  const current = await tx.salesCostWatch.findFirst({ where });
  if ((current?.version ?? null) !== expectedVersion)
    throw new DomainError("SALES_COST_WATCH_VERSION_CONFLICT", 409);
  if (!current && !enabled) throw notFound();
  if (
    !current &&
    (await tx.salesCostWatch.count({ where: tenant(scope) })) >= WATCH_LIMIT
  )
    throw new DomainError("SALES_COST_WATCH_LIMIT", 409);

  const initial = enabled
    ? await readContext(tx, scope, { ...target, settings }, at)
    : null;
  const data = {
    version: (current?.version ?? 0) + 1,
    configuredBy: scope.userId,
    configuredAt: at,
    configuration: settings,
    requestId,
    requestHash: request,
    enabled,
    reason,
    baseline: initial?.exact
      ? observation.parse({
          cost: initial.cost,
          exact: initial.exact.map(String),
          sequence: 0,
        })
      : Prisma.DbNull,
    lastCheckedAt: initial ? at : null,
    lastIssue:
      initial?.cost.status === "unavailable" ? initial.cost.reason : null,
    nextCheckAt: enabled ? new Date(+at + CHECK_INTERVAL_MS) : null,
  };
  const saved = current
    ? await tx.salesCostWatch.update({ where: { id: current.id }, data })
    : await tx.salesCostWatch.create({
        data: { id: randomUUID(), ...where, ...data },
      });
  if (data.nextCheckAt) {
    await tx.project.updateMany({
      where: {
        workspaceId: scope.workspaceId,
        id: scope.projectId,
        workDueAt: { gt: data.nextCheckAt },
      },
      data: { workDueAt: data.nextCheckAt },
    });
  }
  await audit(tx, scope, "sales.cost_proposal.watch_configured", saved.id, {
    version: saved.version,
  });
  return view(saved);
}

async function calculateEvidence(
  tx: DbTx,
  scope: Scope,
  target: WatchContext,
  before: z.output<typeof observation>,
  context: Awaited<ReturnType<typeof readContext>>,
): Promise<SalesCostProposalEvidence> {
  const { articleId, listId, currency, unit, settings } = target;
  const { on, quantity } = context.input;
  const [checked, quote] = await Promise.all([
    reviewArticleCalculation(tx, scope, articleId, context.input),
    quoteSalePrice(tx, scope, {
      articleId,
      listId,
      currency,
      unit,
      on,
      quantity,
    }),
  ]);
  if (quote.status !== "resolved") {
    return {
      articleId,
      listId,
      currency,
      unit,
      on,
      settings,
      previousCost: before.cost,
      cost: context.cost,
      previousNet: null,
      deltaNet: null,
      source: "missing",
      sourceRuleId: null,
      sourceRuleVersion: null,
      sourceQuoteFingerprint: null,
      calculationFingerprint: checked.fingerprint,
      set: checked.set,
      proposal: checked.proposal,
      marginPolicy: checked.marginPolicy,
    };
  }
  const revision = quote.snapshot.rule
    ? await tx.salesPriceRuleRevision.findFirst({
        where: { ...tenant(scope), id: quote.snapshot.rule.id },
        select: { ruleId: true, version: true },
      })
    : null;
  const sourceRule = revision
    ? await tx.salesPriceRule.findFirst({
        where: { ...tenant(scope), id: revision.ruleId },
        select: { articleId: true, listId: true, unitCode: true },
      })
    : null;
  const exactTarget =
    sourceRule?.articleId === articleId &&
    sourceRule.listId === listId &&
    sourceRule.unitCode === unit;
  const inherited = quote.snapshot.variant?.decisions.some(
    ({ kind, mode }) => kind === "price" && mode === "inherit",
  );
  const source = inherited
    ? "inherited"
    : quote.snapshot.derivation?.length
      ? "derived"
      : "own";
  const delta =
    checked.proposal && "net" in checked.proposal
      ? formatMicros(
          decimalToMicros(checked.proposal.net) -
            decimalToMicros(quote.unitNet),
          6,
        )
      : null;
  return {
    articleId,
    listId,
    currency,
    unit,
    on,
    settings,
    previousCost: before.cost,
    cost: context.cost,
    previousNet: quote.unitNet,
    deltaNet: delta,
    source,
    sourceRuleId: exactTarget ? (revision?.ruleId ?? null) : null,
    sourceRuleVersion: exactTarget ? (revision?.version ?? null) : null,
    sourceQuoteFingerprint: quote.fingerprint,
    calculationFingerprint: checked.fingerprint,
    set: checked.set,
    proposal: checked.proposal,
    marginPolicy: checked.marginPolicy,
  };
}

export async function reconcileCostWatch(
  tx: DbTx,
  scope: Scope,
  row: Watch,
  at: Date,
) {
  const where = { id: row.id, ...tenant(scope) };
  const schedule = {
    lastCheckedAt: at,
    nextCheckAt: new Date(+at + CHECK_INTERVAL_MS),
  };
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    row.configuredBy,
  );
  try {
    if (!actor)
      throw new DomainError("SALES_COST_WATCH_AUTHORITY_UNAVAILABLE", 403);
    await authorizeCalculation(tx, actor);
    authorize(actor, CALCULATION_MANAGE);
    const parsed = view(row);
    const target = {
      articleId: parsed.articleId,
      listId: parsed.listId,
      unit: parsed.unit,
      currency: parsed.currency,
      settings: parsed.settings,
    };
    const current = await readContext(tx, actor, target, at);
    if (!current.exact) {
      const updated = await tx.salesCostWatch.update({
        where,
        data: {
          ...schedule,
          lastIssue:
            current.cost.status === "unavailable" ? current.cost.reason : null,
        },
      });
      return { watch: view(updated), proposal: null };
    }
    const before = row.baseline ? observation.parse(row.baseline) : null;
    const changed = before !== null && !matches(before, current.exact);
    const sequence = (before?.sequence ?? 0) + Number(changed);
    let proposal: Proposal | null = null;
    if (changed) {
      const snapshot = await calculateEvidence(
        tx,
        actor,
        target,
        before,
        current,
      );
      const changeKey = hash({
        watchId: row.id,
        version: row.version,
        sequence,
        exact: current.exact.map(String),
      });
      proposal = await tx.salesCostProposal.create({
        data: {
          ...tenant(scope),
          id: randomUUID(),
          watchId: row.id,
          watchVersion: row.version,
          changeKey,
          snapshot: JSON.parse(JSON.stringify(snapshot)),
          recordedAt: at,
        },
      });
      await audit(tx, actor, "sales.cost_proposal.recorded", proposal.id, {
        watchId: row.id,
        watchVersion: row.version,
      });
    }
    const updated = await tx.salesCostWatch.update({
      where,
      data: {
        ...schedule,
        lastIssue: null,
        baseline: observation.parse({
          exact: current.exact.map(String),
          cost: current.cost,
          sequence,
        }),
      },
    });
    return {
      watch: view(updated),
      proposal: proposal && proposalView(proposal),
    };
  } catch (issue) {
    if (
      !(issue instanceof DomainError) ||
      ![403, 404, 409, 422].includes(issue.status)
    )
      throw issue;
    const updated = await tx.salesCostWatch.update({
      where,
      data: { ...schedule, lastIssue: issue.code },
    });
    return { watch: view(updated), proposal: null };
  }
}

export async function checkCostWatch(
  tx: DbTx,
  scope: Scope,
  id: string,
  at = new Date(),
) {
  await authorizeCalculation(tx, scope);
  authorize(scope, CALCULATION_MANAGE);
  const row = await requireWatch(tx, scope, id);
  if (!row.enabled) throw new DomainError("SALES_COST_WATCH_DISABLED", 409);
  return reconcileCostWatch(tx, scope, row, at);
}
