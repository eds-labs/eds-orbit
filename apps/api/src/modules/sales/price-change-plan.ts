import type { z } from "zod";
import { type DbTx } from "../../../../../packages/db/src/index.ts";
import { decimalToMicros, formatMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { priceChangeLimit } from "../../../../../packages/schemas/src/price-changes.ts";
import type { ArticleCalculationInput } from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import {
  salesPriceRuleCandidate, salesPriceRuleInput, type SalesPriceRuleInput, type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import {
  salesPriceChangeInput, type SavedSalesChange, type SalesBulkOperation, type SalesBulkSelection,
} from "../../../../../packages/schemas/src/sales-price-changes.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import type { PriceChangePlan } from "../../platform/price-changes/contract.ts";
import { CONDITIONS_READ, CONDITIONS_WRITE } from "./permissions.ts";
import { reviewArticleCalculation } from "./article-calculation-publication.ts";
import { roundedProposal } from "./article-calculation-math.ts";
import { importSalesPricingCsv, priceChangeId } from "./price-change-csv.ts";
import { currentRule, listAt, listPriceRules, priceRuleHistory } from "./pricing-store.ts";
import { quoteSalePrice } from "./price-quote.ts";
import { discountPercent, roundPrice, type Fraction } from "./pricing-arithmetic.ts";
import { readVariantPricePolicy } from "./variant-price-policy.ts";

type Input = z.output<typeof salesPriceChangeInput>;
const day = () => new Date().toISOString().slice(0, 10);
const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
export const isCondition = ({ scope }: Pick<SalesPriceRuleInput, "scope">) => scope === "customer" || scope === "group";
const invalid = (code = "SALES_PRICE_CHANGE_INVALID") => new DomainError(code, 422);

export async function selectedSalesRules(
  tx: DbTx, scope: Scope, selection: SalesBulkSelection, conditions: boolean,
) {
  if (conditions) authorize(scope, CONDITIONS_READ);
  if ("ruleIds" in selection) {
    if (new Set(selection.ruleIds).size !== selection.ruleIds.length) throw invalid("PRICE_CHANGE_DUPLICATE_TARGET");
    const result = [];
    for (const ruleId of selection.ruleIds) {
      const revision = await currentRule(tx, scope, ruleId, conditions);
      if (!revision) throw new DomainError("NOT_FOUND", 404);
      result.push(revision);
    }
    return result;
  }
  const query = { ...selection.query, pageSize: 50, page: 1 };
  const page = await listPriceRules(tx, scope, query, conditions);
  if (page.total > priceChangeLimit) throw invalid("PRICE_CHANGE_LIMIT");
  const result = [...page.items];
  for (let next = 2; result.length < page.total; next++) {
    const page = await listPriceRules(tx, scope, { ...query, page: next }, conditions);
    if (!page.items.length) throw new DomainError("PRICE_CHANGE_STALE", 409);
    result.push(...page.items);
  }
  return result;
}

export function saleAmount(
  value: string, currency: SalesPriceRuleInput["currency"], operation: SalesBulkOperation,
) {
  const decimals = CURRENCY_DECIMALS[currency];
  const base = decimalToMicros(value);
  let exact: Fraction;
  switch (operation.kind) {
    case "absolute": exact = [decimalToMicros(operation.net), 1n]; break;
    case "percent": exact = discountPercent([base, 1n], -operation.basisPoints); break;
    case "adjustment": {
      const signed = operation.net.startsWith("-") ? -decimalToMicros(operation.net.slice(1)) : decimalToMicros(operation.net);
      exact = [base + signed, 1n];
      break;
    }
    case "round": exact = [base, 1n]; break;
    default: throw invalid("PRICE_CHANGE_OPERATION_NOT_SUPPORTED");
  }
  const rounded = operation.kind === "round"
    ? roundedProposal(exact, decimals, operation.rounding)
    : roundPrice(exact, decimals);
  if (rounded <= 0n) throw invalid("NON_POSITIVE_SALE_PRICE");
  return formatMicros(rounded, decimals);
}

function normalizedRule(revision: SalesPriceRuleRevision) {
  const { id: _id, version: _version, recordedAt: _at, recordedBy: _actor, unit: _unit, kind: _kind, ...rule } = revision;
  return salesPriceRuleCandidate.strip().parse(rule);
}

function recentFrom(current: SalesPriceRuleRevision, on: string) {
  return current.validFrom > on ? current.validFrom : on;
}

function termChange(value: SalesPriceRuleInput["value"], currency: SalesPriceRuleInput["currency"], operation: SalesBulkOperation) {
  if (value.kind !== "price" && value.kind !== "retail" && value.kind !== "floor")
    throw invalid("PRICE_CHANGE_OPERATION_NOT_SUPPORTED");
  const net = saleAmount(value.net, currency, operation);
  return {
    ...value, net,
    ...(value.kind === "price" && value.tiers && operation.kind !== "absolute" && {
      tiers: value.tiers.map((tier) => ({ ...tier, net: saleAmount(tier.net, currency, operation) })),
    }),
  };
}

async function calculatedRule(
  tx: DbTx, scope: Scope, change: SalesPriceRuleInput,
  operation: Extract<SalesBulkOperation, { kind: "target" }>,
) {
  if (!change.articleId || !change.unitCode || change.value.kind !== "price")
    throw invalid("PRICE_CHANGE_CALCULATION_TARGET_REQUIRED");
  const calc: ArticleCalculationInput = {
    on: change.validFrom, currency: change.currency, unit: change.unitCode, quantity: operation.quantity,
    costBasis: operation.costBasis, strategy: { kind: operation.strategy, basisPoints: operation.basisPoints },
    ...(operation.rounding && { rounding: operation.rounding }),
    ...(operation.additionalSetCostNet && { additionalSetCostNet: operation.additionalSetCostNet }),
    ...(change.value.channelId && { channelId: change.value.channelId }),
  };
  const review = await reviewArticleCalculation(tx, scope, change.articleId, calc);
  if (!review.proposal || !("net" in review.proposal))
    throw invalid("PRICE_CHANGE_COST_UNAVAILABLE");
  return { ...change, value: { ...change.value, net: review.proposal.net } } satisfies SalesPriceRuleInput;
}

async function planRule(
  tx: DbTx, scope: Scope, current: SalesPriceRuleRevision,
  operation: SalesBulkOperation, on: string,
): Promise<SavedSalesChange> {
  const existing = normalizedRule(current);
  const requestId = priceChangeId(scope, "sales-bulk-command", { version: current.version, ruleId: current.ruleId, operation, on });
  let change: SalesPriceRuleInput = {
    ...existing, requestId, expectedVersion: current.version, validFrom: recentFrom(current, on),
  };
  let calc: ArticleCalculationInput | undefined;
  if (current.archived && operation.kind !== "restore")
    throw invalid("PRICE_CHANGE_RESTORE_REQUIRED");
  switch (operation.kind) {
    case "archive":
      change.archived = true;
      change.validUntil = null;
      break;
    case "restore": {
      const history = await priceRuleHistory(tx, scope, current.ruleId, { pageSize: 100 }, isCondition(current));
      const restore = history.items.find((row) => !row.archived && (!operation.version || row.version === operation.version));
      if (!restore) throw invalid("PRICE_CHANGE_RESTORE_UNAVAILABLE");
      change = { ...normalizedRule(restore), expectedVersion: current.version, requestId, validFrom: on, validUntil: null, archived: false };
      break;
    }
    case "validity":
      change = { ...change, validFrom: operation.validFrom, validUntil: operation.validUntil };
      break;
    case "terms":
      if (change.value.kind !== "price") throw invalid("PRICE_CHANGE_OPERATION_NOT_SUPPORTED");
      change.value = {
        ...change.value,
        ...(operation.tiers !== undefined && { tiers: operation.tiers }),
        ...(operation.quantityDiscounts !== undefined && { quantityDiscounts: operation.quantityDiscounts }),
      };
      break;
    case "assign": {
      if (operation.groupId && operation.customerId) throw invalid();
      const assigning = operation.exclusive !== undefined;
      const target = operation.groupId ? "group" : operation.customerId ? "customer" : "list";
      if ((assigning && (target === "list" || !operation.listId)) ||
        (!assigning && (change.value.kind !== "price" || (target === "list" && !operation.listId)))) throw invalid();
      change = {
        ...change, scope: target, groupId: operation.groupId ?? null, customerId: operation.customerId ?? null,
        listId: operation.listId ?? null, ruleId: priceChangeId(scope, "sales-bulk-assignment", { requestId }),
        expectedVersion: null, articleId: assigning ? null : change.articleId,
        unitCode: assigning ? null : change.unitCode,
        value: assigning ? { kind: "assignment", exclusive: operation.exclusive === true } : change.value,
      };
      break;
    }
    case "target": {
      change.validFrom = operation.on ?? change.validFrom;
      const candidate = await calculatedRule(tx, scope, change, operation);
      calc = {
        on: candidate.validFrom, currency: candidate.currency, unit: candidate.unitCode!, quantity: operation.quantity,
        costBasis: operation.costBasis, strategy: { kind: operation.strategy, basisPoints: operation.basisPoints },
        ...(operation.rounding && { rounding: operation.rounding }),
        ...(operation.additionalSetCostNet && { additionalSetCostNet: operation.additionalSetCostNet }),
        ...(candidate.value.kind === "price" && candidate.value.channelId && { channelId: candidate.value.channelId }),
      };
      change = candidate;
      break;
    }
    default:
      change.value = termChange(change.value, change.currency, operation);
  }
  if (isCondition(change)) authorize(scope, CONDITIONS_WRITE);
  return { kind: "rule", change: salesPriceRuleInput.parse(change), selectionRuleId: current.id, calc };
}

async function planOverride(tx: DbTx, scope: Scope, input: Extract<Input, { kind: "override" }>): Promise<SavedSalesChange> {
  const { articleId, listId, currency, unit, on, quantity, operation } = input;
  const policy = await readVariantPricePolicy(tx, scope, articleId, { kind: "price", listId, currency }, on);
  if (policy.effective?.mode === "inherit" || policy.effective?.mode === "exclude")
    throw invalid("PRICE_CHANGE_VARIANT_POLICY_REVIEW_REQUIRED");
  const quote = await quoteSalePrice(tx, scope, { articleId, listId, currency, unit, on, quantity });
  if (quote.status !== "resolved") throw invalid("PRICE_CHANGE_REFERENCE_UNAVAILABLE");
  const key = { articleId, listId, unit, currency, on };
  let change: SalesPriceRuleInput = {
    ruleId: priceChangeId(scope, "sales-target-rule", key),
    requestId: priceChangeId(scope, "sales-target-request", input),
    expectedVersion: null, validFrom: on, validUntil: null, unitCode: unit, currency,
    articleId, listId, customerId: null, groupId: null, scope: "list", priority: 0, archived: false,
    value: { kind: "price", net: quote.unitNet, campaign: false, combinable: true, convert: false },
  };
  let calc: ArticleCalculationInput | undefined;
  if (operation.kind === "target") {
    if (operation.on && operation.on !== on) throw invalid();
    change = await calculatedRule(tx, scope, change, operation);
    calc = {
      on, unit, currency, quantity: operation.quantity, costBasis: operation.costBasis,
      strategy: { kind: operation.strategy, basisPoints: operation.basisPoints },
      ...(operation.rounding && { rounding: operation.rounding }),
      ...(operation.additionalSetCostNet && { additionalSetCostNet: operation.additionalSetCostNet }),
    };
  } else {
    change.value = termChange(change.value, currency, operation);
  }
  return {
    kind: "rule", change: salesPriceRuleInput.parse(change), calc,
    reference: { listId, fingerprint: quote.fingerprint, quantity },
  };
}

export async function planSalesPriceChanges(tx: DbTx, scope: Scope, raw: unknown): Promise<PriceChangePlan> {
  const parsed = salesPriceChangeInput.safeParse(raw);
  if (!parsed.success) throw invalid();
  const input = parsed.data;
  if (input.kind === "csv") {
    const { items, errors } = importSalesPricingCsv(scope, input.document);
    for (const { command } of items) {
      if (command.kind === "rule" && isCondition(command.change)) authorize(scope, CONDITIONS_WRITE);
    }
    const bundled = new Set<number>();
    const commands: SavedSalesChange[] = [];
    const rowNumbers = [];
    for (const { row, command } of items) {
      if (command.kind !== "list" || command.change.expectedVersion !== null ||
        await listAt(tx, scope, command.change.listId)) continue;
      const dependent = items.flatMap((entry) => entry.command.kind === "rule" &&
        entry.command.change.listId === command.change.listId ? [{ row: entry.row, command: entry.command }] : []);
      if (!dependent.length) continue;
      if (dependent.length > 49) {
        errors.push({ row, code: "PRICE_CSV_NEW_LIST_BATCH_LIMIT" });
        continue;
      }
      bundled.add(row);
      dependent.forEach(({ row }) => bundled.add(row));
      commands.push({ kind: "listWithRules", change: command.change, rules: dependent });
      rowNumbers.push(row);
    }
    for (const item of items) {
      if (!bundled.has(item.row)) {
        commands.push(item.command);
        rowNumbers.push(item.row);
      }
    }
    return {
      selection: { kind: input.kind, hash: hash(input.document), total: items.length + errors.length },
      commands, rowNumbers, errors,
    };
  }
  if (input.kind === "override") {
    return { selection: { kind: input.kind, article: input.articleId, target: input.listId }, commands: [await planOverride(tx, scope, input)], errors: [] };
  }
  const conditions = input.scope === "conditions";
  if (conditions) authorize(scope, CONDITIONS_WRITE);
  const revisions = await selectedSalesRules(tx, scope, input.selection, conditions);
  if (revisions.filter(({ variantGroupId }) => variantGroupId).length > 4)
    throw invalid("PRICE_CHANGE_VARIANT_GROUP_LIMIT");
  const commands = [];
  const rowNumbers = [];
  const errors: PriceChangePlan["errors"] = [];
  const on = input.on ?? day();
  for (const [index, revision] of revisions.entries()) {
    try {
      commands.push(await planRule(tx, scope, revision, input.operation, on));
      rowNumbers.push(index + 1);
    } catch (error) {
      if (!(error instanceof DomainError) || error.status >= 500) throw error;
      errors.push({ row: index + 1, code: error.code });
    }
  }
  return {
    selection: {
      kind: input.kind, scope: input.scope, input: input.selection, operation: input.operation, on,
      total: revisions.length, rules: revisions.map(({ ruleId, version }) => ({ ruleId, version })),
    },
    commands, rowNumbers, errors,
  };
}
