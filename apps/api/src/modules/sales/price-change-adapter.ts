import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { decimalToMicros, formatMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ArticleCalculationInput } from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import {
  salesPriceListCandidate, salesPriceRuleCandidate, salesPositiveDecimal,
  type SalesPriceListInput, type SalesPriceRuleInput, type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import {
  savedSalesChange, salesPriceChangeExport, salesPriceChangeInput, type SavedSalesChange,
} from "../../../../../packages/schemas/src/sales-price-changes.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import { salesPricingArticles } from "../inventory/contract.ts";
import { PriceChangeLineError, type PriceChangeAdapter, type PriceChangeReview } from "../../platform/price-changes/contract.ts";
import { priceChangeRoute, registerPriceChanges } from "../../platform/price-changes/contract.ts";
import { requireModule } from "./gate.ts";
import { inModule } from "./http.ts";
import {
  CONDITIONS_READ, CONDITIONS_WRITE, PRICING_APPROVE, PRICING_EXECUTE,
  PRICING_READ, PRICING_WRITE,
} from "./permissions.ts";
import {
  previewArticlePricePublication, publishArticleCalculation, reviewArticleCalculation,
} from "./article-calculation-publication.ts";
import { readArticleMarginPolicy } from "./article-margin-policy.ts";
import { reviewVariantGroupPriceChange } from "./price-change-variant-review.ts";
import { authorizeCalculation } from "./article-calculation.ts";
import { exportSalesPricingCsv } from "./price-change-csv.ts";
import { isCondition, planSalesPriceChanges, selectedSalesRules } from "./price-change-plan.ts";
import { quoteSalePrice, quoteSalePrices } from "./price-quote.ts";
import { fixedPriceAmount } from "./pricing-resolver.ts";
import { decimalQuantity, discountPercent, roundPrice } from "./pricing-arithmetic.ts";
import { loadPublishedPricing } from "./pricing-publication-store.ts";
import {
  currentRule, listAt, previewPriceList, previewPriceRule, publishPriceList, publishPriceRule,
} from "./pricing-store.ts";

type RuleCommand = Extract<SavedSalesChange, { kind: "rule" }>;
type ListCommand = Extract<SavedSalesChange, { kind: "list" }>;
type ListBundle = Extract<SavedSalesChange, { kind: "listWithRules" }>;
type Price = Extract<SalesPriceRuleInput["value"], { kind: "price" }>;
const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
const required = (code: string) => new DomainError(code, 422);
const stale = () => new DomainError("PRICE_CHANGE_STALE", 409);
const base = "/api/projects/:projectId/sales/pricing";

function ruleKey(rule: SalesPriceRuleInput) {
  return [
    rule.scope, rule.value.kind, rule.articleId ?? rule.variantGroupId, rule.listId, rule.groupId, rule.customerId,
    rule.currency, rule.unitCode, rule.value.kind === "price" ? rule.value.channelId : null,
    rule.value.kind === "price" ? rule.value.campaign : null, rule.priority,
  ].map((value) => value ?? "").join(":");
}

function rawNet(value: SalesPriceRuleInput["value"]) {
  return "net" in value ? value.net : value.kind === "discount" && value.discount.type === "fixed" ? value.discount.net : null;
}

function commercialRule(rule: SalesPriceRuleInput | SalesPriceRuleRevision) {
  const prior = "version" in rule
    ? (({ id, version, kind, recordedAt, recordedBy, unit, ...value }) => value)(rule)
    : (({ requestId, expectedVersion, ...value }) => value)(rule);
  const input = salesPriceRuleCandidate.parse(prior);
  const value = input.value;
  return {
    ...input,
    value: "net" in value
      ? {
          ...value, net: formatMicros(decimalToMicros(value.net), 6),
          ...(value.kind === "price" && value.tiers && {
            tiers: value.tiers.map((tier) => ({
              minimum: formatMicros(decimalToMicros(tier.minimum), 6),
              net: formatMicros(decimalToMicros(tier.net), 6),
            })),
          }),
        }
      : value.kind === "discount" && value.discount.type === "fixed"
        ? { ...value, discount: { type: "fixed", net: formatMicros(decimalToMicros(value.discount.net), 6) } }
        : value,
  };
}

async function validateCsvKeys(tx: DbTx, scope: Scope, command: RuleCommand, plannedList?: SalesPriceListInput) {
  if (!command.csv) return;
  const { change, csv } = command;
  if (change.articleId) {
    const [article] = await salesPricingArticles(tx, scope, [{ articleId: change.articleId }]);
    if (!article || article.sku !== csv.sku) throw required("PRICE_CSV_UNKNOWN_ARTICLE");
  } else if (csv.sku) throw required("PRICE_CSV_UNKNOWN_ARTICLE");
  if (change.listId) {
    const list = plannedList?.listId === change.listId ? plannedList : await listAt(tx, scope, change.listId);
    if (!list || list.code !== csv.listCode) throw required("PRICE_CSV_UNKNOWN_LIST");
  } else if (csv.listCode) throw required("PRICE_CSV_UNKNOWN_LIST");
}

async function assertNoOverlap(tx: DbTx, scope: Scope, rule: SalesPriceRuleInput) {
  if (rule.archived) return;
  const channelId = rule.value.kind === "price" ? rule.value.channelId ?? null : null;
  const campaign = rule.value.kind === "price" ? rule.value.campaign : false;
  const [result] = await tx.$queryRaw<{ overlaps: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM "SalesPriceRule" h
      CROSS JOIN LATERAL (
        SELECT ${rule.validFrom}::date AS at
        UNION
        SELECT r."validFrom"
        FROM "SalesPriceRuleRevision" r
        WHERE (r."workspaceId", r."projectId", r."ruleId") = (h."workspaceId", h."projectId", h.id)
          AND r."validFrom" >= ${rule.validFrom}::date
          AND (${rule.validUntil}::date IS NULL OR r."validFrom" <= ${rule.validUntil}::date)
      ) day
      CROSS JOIN LATERAL (
        SELECT r.archived, r."validUntil", r.priority, r.details, r."resolverOptions"
        FROM "SalesPriceRuleRevision" r
        WHERE (r."workspaceId", r."projectId", r."ruleId") = (h."workspaceId", h."projectId", h.id)
          AND r."validFrom" <= day.at
        ORDER BY r.version DESC LIMIT 1
      ) current
      WHERE h."workspaceId" = ${scope.workspaceId}::uuid AND h."projectId" = ${scope.projectId}::uuid
        AND h.id <> ${rule.ruleId}::uuid AND h.scope = ${rule.scope} AND h.kind = ${rule.value.kind}
        AND h.currency = ${rule.currency}
        AND h."articleId" IS NOT DISTINCT FROM ${rule.articleId}::uuid
        AND h."variantGroupId" IS NOT DISTINCT FROM ${rule.variantGroupId ?? null}::uuid
        AND h."listId" IS NOT DISTINCT FROM ${rule.listId}::uuid
        AND h."customerId" IS NOT DISTINCT FROM ${rule.customerId}::uuid
        AND h."groupId" IS NOT DISTINCT FROM ${rule.groupId}::uuid
        AND h."unitCode" IS NOT DISTINCT FROM ${rule.unitCode}::text
        AND (current."validUntil" IS NULL OR current."validUntil" >= day.at)
        AND current.priority = ${rule.priority}
        AND current."resolverOptions"->>'channelId' IS NOT DISTINCT FROM ${channelId}::text
        AND COALESCE(current.details->>'campaign', 'false') = ${String(campaign)}
        AND CASE WHEN current."resolverOptions"->>'channelId' IS NULL
          THEN NOT current.archived ELSE current."resolverOptions"->>'channelActive' = 'true' END
    ) AS overlaps
  `;
  if (result?.overlaps) throw required("PRICE_CHANGE_OVERLAP");
}

async function selectedImpact(tx: DbTx, scope: Scope, listId: string | null, on: string) {
  if (!listId) return [];
  const active = await loadPublishedPricing(tx, scope);
  const linked = new Set([listId]);
  const impact: { id: string; version: number; listId: string }[] = [];
  for (let depth = 0; depth < 8; depth++) {
    const before = linked.size;
    for (const { id, version, value } of active) {
      if (value.kind !== "derivation" || linked.has(value.listId) || !linked.has(value.referenceListId) ||
        value.validFrom > on || (value.validUntil && value.validUntil < on)) continue;
      linked.add(value.listId);
      impact.push({ id, version, listId: value.listId });
    }
    if (linked.size === before) break;
  }
  return impact;
}

function points(value: Price, decimals: number) {
  const tiers = value.tiers ?? [];
  const discounts = value.combinable ? (value.quantityDiscounts ?? []) : [];
  const thresholds = new Map([...tiers, ...discounts].map(({ minimum }) => [decimalToMicros(minimum), minimum]));
  return [
    { quantity: "1", net: value.net },
    ...[...thresholds.entries()].map(([quantity, minimum]) => {
      const current = fixedPriceAmount({ value, ratio: [1n, 1n] }, decimalQuantity(minimum));
      const discount = discounts.findLast((entry) => decimalToMicros(entry.minimum) <= quantity);
      const net = discount ? discountPercent(current.net, discount.basisPoints) : current.net;
      return { quantity: minimum, net: formatMicros(roundPrice(net, decimals), decimals) };
    }),
  ];
}

async function floorCheck(tx: DbTx, scope: Scope, change: SalesPriceRuleInput) {
  if (!change.articleId || !change.unitCode || change.value.kind !== "price") return [];
  const amounts = points(change.value, CURRENCY_DECIMALS[change.currency]);
  if (amounts.some(({ net }) => !salesPositiveDecimal.safeParse(net).success))
    throw required("NON_POSITIVE_SALE_PRICE");
  const quotes = await quoteSalePrices(tx, scope, amounts.map(({ quantity, net }) => ({
    articleId: change.articleId!, unit: change.unitCode!, on: change.validFrom,
    currency: change.currency, channelId: (change.value as Price).channelId, quantity, manualUnitNet: net,
  })));
  return quotes.map((quote, index) => ({
    quantity: amounts[index]!.quantity,
    blocked: quote.status !== "resolved",
    reason: quote.status === "resolved" ? null : quote.reason,
    ...(quote.status === "resolved" && {
      outcome: quote.snapshot?.floorOutcome ?? null,
      floor: quote.snapshot?.floor ?? null,
      unit: quote.snapshot?.unit ?? null,
      net: quote.unitNet,
    }),
  }));
}

async function governedReview(tx: DbTx, scope: Scope, command: RuleCommand, plannedList?: SalesPriceListInput) {
  const rule = command.change;
  if (rule.archived || rule.value.kind !== "price" || !rule.articleId || !rule.unitCode) return null;
  const policy = await readArticleMarginPolicy(tx, scope, rule.articleId, rule.currency);
  if (!command.calc && (!policy || policy.mode === "off")) return null;
  if (plannedList) throw required("PRICE_CHANGE_NEW_LIST_REVIEW_REQUIRED");
  const calculation: ArticleCalculationInput = command.calc ?? {
    on: rule.validFrom, currency: rule.currency, unit: rule.unitCode, quantity: command.reference?.quantity ?? "1",
    costBasis: policy!.costBasis, strategy: { kind: "manual", net: rule.value.net },
    ...(rule.value.channelId && { channelId: rule.value.channelId }),
  };
  if (command.calc) {
    const exact = await reviewArticleCalculation(tx, scope, rule.articleId, calculation);
    if (!exact.proposal || !("net" in exact.proposal) ||
      decimalToMicros(exact.proposal.net) !== decimalToMicros(rule.value.net)) throw stale();
  }
  const draft = { calculation, rule };
  return { draft, review: await previewArticlePricePublication(tx, scope, rule.articleId, draft) };
}

async function reviewRule(tx: DbTx, scope: Scope, command: RuleCommand, plannedList?: SalesPriceListInput): Promise<PriceChangeReview> {
  const { change } = command;
  const conditions = isCondition(change);
  if (conditions) {
    authorize(scope, CONDITIONS_READ);
    authorize(scope, CONDITIONS_WRITE);
  }
  await validateCsvKeys(tx, scope, command, plannedList);
  const current = await currentRule(tx, scope, change.ruleId, conditions);
  const unchanged = current && hash(commercialRule(current)) === hash(commercialRule(change));
  const [articles, list] = await Promise.all([
    change.articleId ? salesPricingArticles(tx, scope, [{ articleId: change.articleId }]) : [],
    plannedList ?? (change.listId ? listAt(tx, scope, change.listId) : null),
  ]);
  const article = articles[0];
  const subject = article ? `${article.sku} · ${article.name}` : change.articleId ?? change.variantGroupId ?? change.ruleId;
  const result = {
    key: ruleKey(change), label: list ? `${subject} · ${list.code}` : subject,
    currency: change.currency, unit: change.unitCode,
    before: current ? rawNet(current.value) : null, after: change.archived ? null : rawNet(change.value),
  };
  if (unchanged) return { ...result, status: "unchanged", evidence: { version: current.version } };
  const reviewed = await previewPriceRule(tx, scope, change, conditions, article, plannedList);
  await assertNoOverlap(tx, scope, change);

  if (command.selectionRuleId && command.selectionRuleId !== current?.id) {
    const source = await tx.salesPriceRuleRevision.findFirst({
      where: { ...tenant(scope), id: command.selectionRuleId }, select: { ruleId: true },
    });
    const latest = source && (
      await currentRule(tx, scope, source.ruleId, false) ??
      (conditions ? await currentRule(tx, scope, source.ruleId, true) : null)
    );
    if (!latest || latest.id !== command.selectionRuleId) throw stale();
  }
  if (command.reference) {
    if (!change.articleId) throw stale();
    const ref = await quoteSalePrice(tx, scope, {
      articleId: change.articleId, unit: change.unitCode ?? undefined, currency: change.currency,
      on: change.validFrom, listId: command.reference.listId, quantity: command.reference.quantity,
    });
    if (ref.status !== "resolved" || ref.fingerprint !== command.reference.fingerprint) throw stale();
    result.before = ref.unitNet;
  }
  if (plannedList && change.variantGroupId) throw required("PRICE_CHANGE_NEW_LIST_REVIEW_REQUIRED");
  const [floor, policy, impacts, variant] = await Promise.all([
    change.archived ? [] : floorCheck(tx, scope, change),
    governedReview(tx, scope, command, plannedList),
    selectedImpact(tx, scope, change.listId, change.validFrom),
    reviewVariantGroupPriceChange(tx, scope, change),
  ]);
  const statuses = [policy?.review.outcome, variant?.outcome];
  const status = floor.some(({ blocked }) => blocked) || statuses.includes("blocked")
    ? "blocked"
    : statuses.includes("warning") ? "warning" : "ready";
  const issue = floor.find(({ blocked }) => blocked)?.reason ??
    (variant?.outcome === status ? variant.reason : undefined) ??
    policy?.review.terms.find((term) => term.status === status)?.reason;
  return {
    ...result, status, ...(issue && { reason: issue }),
    evidence: {
      nativeRevision: reviewed.before?.id ?? null,
      unit: reviewed.unit, floor, policy: policy?.review ?? null,
      targetListOverride: Boolean(command.reference), potentiallyAffectedDerivedLists: impacts,
      variantGroup: variant?.evidence ?? null, variantCalculation: variant?.requiresCalculation ?? false,
      beforeRule: current?.value ?? null, afterRule: change.value,
      validFrom: change.validFrom, validUntil: change.validUntil,
    },
  };
}

async function reviewList(tx: DbTx, scope: Scope, command: ListCommand): Promise<PriceChangeReview> {
  const change = command.change;
  const current = await listAt(tx, scope, change.listId);
  const before = current ? {
    listId: current.listId, code: current.code, name: current.name, currency: current.currency,
    standard: current.standard, validFrom: current.validFrom, validUntil: current.validUntil, archived: current.archived,
  } : null;
  const { expectedVersion: _version, requestId: _id, ...after } = change;
  const unchanged = current && hash(before) === hash(salesPriceListCandidate.parse(after));
  if (!unchanged) await previewPriceList(tx, scope, change);
  return {
    key: `list:${change.listId}`, label: change.code, before: null, after: null,
    currency: change.currency, unit: null, status: unchanged ? "unchanged" : "ready",
    evidence: { nativeRevision: current?.id ?? null, before, after },
  };
}

async function reviewBundle(tx: DbTx, scope: Scope, bundle: ListBundle): Promise<PriceChangeReview> {
  const change = bundle.change;
  if (change.expectedVersion !== null || await listAt(tx, scope, change.listId)) throw stale();
  const header = await reviewList(tx, scope, { kind: "list", change });
  const reviews: PriceChangeReview[] = [];
  const keys = new Set<string>();
  for (const { row, command } of bundle.rules) {
    try {
      if (command.change.listId !== change.listId) throw required("PRICE_CSV_UNKNOWN_LIST");
      const review = await reviewRule(tx, scope, command, change);
      if (keys.has(review.key)) throw required("PRICE_CHANGE_DUPLICATE_TARGET");
      keys.add(review.key);
      reviews.push(review);
    } catch (error) {
      if (!(error instanceof DomainError) || error.status >= 500) throw error;
      throw new PriceChangeLineError(row, error.code, error.status);
    }
  }
  const problem = reviews.find(({ status }) => status === "blocked") ??
    reviews.find(({ status }) => status === "warning");
  return {
    ...header, status: problem?.status ?? "ready", reason: problem?.reason,
    lines: reviews.map(({ label, before, after, currency, unit }) => ({ label, before, after, currency, unit })),
    evidence: { header: header.evidence, rules: reviews.map(({ evidence }) => evidence) },
  };
}

async function applyRule(tx: DbTx, scope: Scope, command: RuleCommand, reason: string, acceptWarning: boolean) {
  const change = command.change;
  const review = await reviewRule(tx, scope, command);
  if (review.status === "blocked") throw new DomainError(review.reason ?? "PRICE_CHANGE_BLOCKED", 409);
  if (review.status === "warning" && !acceptWarning)
    throw new DomainError("PRICE_CHANGE_WARNING_CONFIRMATION_REQUIRED", 409);
  const reviewed = await governedReview(tx, scope, command);
  const revision = reviewed && change.articleId
    ? await publishArticleCalculation(tx, scope, change.articleId, {
        ...reviewed.draft, fingerprint: reviewed.review.fingerprint, reason,
        ...(acceptWarning && { acceptWarning: true as const }),
      })
    : await publishPriceRule(tx, scope, change, isCondition(change));
  await audit(tx, scope, "sales.price_change.revision", revision.id);
  return { id: revision.id, version: revision.version };
}

async function read(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  authorize(scope, PRICING_READ);
}

export const salesPriceChangeAdapter: PriceChangeAdapter = {
  owner: "sales",
  base: `${base}/price-changes`,
  inputContract: salesPriceChangeInput,
  commandWeight(input) {
    const command = savedSalesChange.parse(input);
    return command.kind === "listWithRules" ? command.rules.length + 1 : command.kind === "rule" && command.change.variantGroupId ? 50 : 1;
  },
  authorizeRead: read,
  async authorizeEvidence(tx, scope, input, rows) {
    const commands = input.map((item) => savedSalesChange.parse(item));
    const rules = commands.flatMap((command) =>
      command.kind === "rule" ? [command] : command.kind === "listWithRules" ? command.rules.map(({ command }) => command) : [],
    );
    if (rules.some((command) => isCondition(command.change))) authorize(scope, CONDITIONS_READ);
    if (rules.some((command) => Boolean(command.calc)) ||
      rows.some(({ evidence }) => {
        const rule = evidence as { policy?: unknown; variantCalculation?: boolean } | null;
        return Boolean(rule?.policy || rule?.variantCalculation);
      })) {
      await authorizeCalculation(tx, scope);
    }
  },
  async authorizePrepare(tx, scope) { await read(tx, scope); authorize(scope, PRICING_WRITE); },
  async authorizeApprove(tx, scope) { await read(tx, scope); authorize(scope, PRICING_APPROVE); },
  async authorizePublish(tx, scope) { await read(tx, scope); authorize(scope, PRICING_EXECUTE); },
  plan: planSalesPriceChanges,
  async review(tx, scope, input) {
    const command = savedSalesChange.parse(input);
    if (command.kind === "rule") return reviewRule(tx, scope, command);
    return command.kind === "list" ? reviewList(tx, scope, command) : reviewBundle(tx, scope, command);
  },
  async apply(tx, scope, input, reason, acceptWarning) {
    const command = savedSalesChange.parse(input);
    if (command.kind === "rule") return applyRule(tx, scope, command, reason, acceptWarning);
    if (command.kind === "list") return publishPriceList(tx, scope, command.change);
    await reviewBundle(tx, scope, command);
    const list = await publishPriceList(tx, scope, command.change);
    for (const { command: rule } of command.rules) await applyRule(tx, scope, rule, reason, acceptWarning);
    return { id: list.id, version: list.version };
  },
};

export const salesPriceChangeRoutes: RoutesContribution = (context) => {
  registerPriceChanges(context, salesPriceChangeAdapter);
  const { app, auth } = context;
  app.post(`${base}/price-change-export`, priceChangeRoute(
    z.strictObject({ filename: z.string(), csv: z.string() }), { key: "body", schema: salesPriceChangeExport },
  ), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, PRICING_READ, async (tx, scope) => {
      const input = salesPriceChangeExport.parse(req.body);
      if (input.scope === "conditions") authorize(scope, CONDITIONS_READ);
      const records = input.selection ? await selectedSalesRules(tx, scope, input.selection, input.scope === "conditions") : [];
      const listIds = [...new Set([...(input.listIds ?? []), ...records.flatMap(({ listId }) => listId ? [listId] : [])])];
      const byList = new Map<string, NonNullable<Awaited<ReturnType<typeof listAt>>>>();
      for (const id of listIds) {
        const list = await listAt(tx, scope, id);
        if (!list) throw new DomainError("NOT_FOUND", 404);
        byList.set(id, list);
      }
      const articles = new Map<string, string>();
      const ids = [...new Set(records.flatMap(({ articleId }) => articleId ? [articleId] : []))];
      for (let index = 0; index < ids.length; index += 50) {
        const batch = await salesPricingArticles(tx, scope, ids.slice(index, index + 50).map((articleId) => ({ articleId })));
        for (const article of batch) if (article) articles.set(article.id, article.sku);
      }
      const rules = records.map((revision) => {
        const sku = revision.articleId ? articles.get(revision.articleId) : "";
        if (sku === undefined) throw new DomainError("PRICE_CSV_ARTICLE_UNAVAILABLE", 409);
        return { revision, sku, listCode: revision.listId ? byList.get(revision.listId)!.code : "" };
      });
      return { filename: "orbit-sales-pricing-v1.csv", csv: exportSalesPricingCsv(rules, [...byList.values()]) };
    }, { readOnly: true });
  });
};
