import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  convert,
  decimalToMicros,
  formatMicros,
  roundHalfEven,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  purchasingPriceChangeInput,
  type PurchasingBulkOperation,
  type PurchasingPriceCatalogItem,
} from "../../../../../packages/schemas/src/purchasing-price-changes.ts";
import { publishPriceListEdition } from "../../../../../packages/schemas/src/purchasing-price-lists.ts";
import {
  createSourcePrice,
  uuid,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
import {
  purchasingArticleReferences,
  purchasingPriceUnitsBatch,
} from "../inventory/contract.ts";
import type {
  PriceChangePlan,
  PriceChangeReview,
} from "../../platform/price-changes/contract.ts";
import {
  IMPORT_DECIDE,
  PRICE_PUBLISH,
  PRICE_READ,
  PRICE_WRITE,
} from "./permissions.ts";
import { purchasingSelectedPrices } from "./price-change-catalog.ts";
import { readPurchasingPriceCsv } from "./price-change-csv.ts";
import { priceListEditionDetail, publishPriceList } from "./price-lists.ts";
import {
  appendPrice,
  knownCurrency,
  normalizedConditions,
  projectSourcePrice,
} from "./prices.ts";
import { requireSupplierImportActor } from "./supplier-import-batches.ts";

const sourceCommand = z.strictObject({
  supplierId: uuid,
  sourceId: uuid,
  articleId: uuid,
  sku: z.string(),
  supplierSku: z.string(),
  priceId: uuid.nullable(),
  price: createSourcePrice,
});
const editionTarget = z.strictObject({
  code: publishPriceListEdition.shape.code,
  name: publishPriceListEdition.shape.name,
  expectedRevision: publishPriceListEdition.shape.expectedRevision,
});
const purchaseCommand = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("source"), line: sourceCommand }),
  z.strictObject({
    kind: z.literal("edition"),
    target: editionTarget,
    lines: z.array(sourceCommand).min(1).max(50),
  }),
]);
type Line = z.output<typeof sourceCommand>;
type Edition = z.output<typeof editionTarget>;
type Command = z.output<typeof purchaseCommand>;
type PlanLine = Line & { row: number; edition: Edition | null };
type Price = Line["price"];

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const base = "/api/projects/:projectId/purchasing/price-changes";

async function authorizeChange(
  tx: DbTx,
  scope: Scope,
  permission: typeof PRICE_READ,
) {
  const actor = await requireSupplierImportActor(tx, scope, PRICE_READ);
  authorize(actor, permission);
  await purchasingArticleReferences(tx, actor, []);
  return actor;
}

function centsCurrency(currency: string) {
  knownCurrency(currency);
  return CURRENCY_DECIMALS[currency as keyof typeof CURRENCY_DECIMALS];
}

function changedAmount(
  value: string,
  currency: string,
  operation: PurchasingBulkOperation,
  tier = false,
) {
  const { amount, rounding } = operation;
  const starting = decimalToMicros(value);
  let result = starting;
  if (amount.kind === "fixed" && !tier) result = decimalToMicros(amount.net);
  if (amount.kind === "adjust")
    result += decimalToMicros(amount.net) * (amount.subtract ? -1n : 1n);
  if (amount.kind === "percent")
    result = convert(
      starting,
      formatMicros(BigInt(10_000 + amount.basisPoints) * 100n, 6),
      rounding === "currency" ? centsCurrency(currency) : 6,
    );
  if (result < 0n) throw new DomainError("PRICE_BULK_NEGATIVE", 422);
  if (rounding === "currency")
    result = roundHalfEven(result, centsCurrency(currency));
  if (rounding === "end90" || rounding === "end99") {
    if (centsCurrency(currency) !== 2)
      throw new DomainError("PRICE_ROUNDING_UNAVAILABLE", 422);
    const ending = rounding === "end90" ? 900_000n : 990_000n;
    const candidate = (result / 1_000_000n) * 1_000_000n + ending;
    result = candidate < result ? candidate + 1_000_000n : candidate;
  }
  return formatMicros(result, 6);
}

function bulkLine(
  item: PurchasingPriceCatalogItem,
  operation: PurchasingBulkOperation,
  row: number,
) {
  const {
    price,
    sourceVersion,
    sku,
    supplierSku,
    articleId,
    sourceId,
    supplierId,
  } = item;
  const conditions =
    operation.conditions === undefined
      ? price.conditions
      : (operation.conditions ?? undefined);
  const tiers = conditions?.tiers;
  const candidate = createSourcePrice.safeParse({
    version: sourceVersion,
    currency: price.currency,
    unitCode: price.unitCode,
    net: changedAmount(price.net, price.currency, operation),
    validFrom: operation.validFrom ?? price.validFrom,
    validUntil:
      operation.validUntil === undefined
        ? price.validUntil
        : (operation.validUntil ?? undefined),
    conditions:
      tiers && operation.conditions === undefined
        ? {
            ...conditions,
            tiers: tiers.map((tier) => ({
              ...tier,
              net: changedAmount(tier.net, price.currency, operation, true),
            })),
          }
        : conditions,
  });
  if (!candidate.success) throw new DomainError("PRICE_BULK_INVALID", 422);
  return {
    row,
    supplierId,
    sourceId,
    articleId,
    sku,
    supplierSku,
    priceId: price.id,
    price: candidate.data,
  };
}

function groupedCommands(lines: PlanLine[], errors: PriceChangePlan["errors"]) {
  const seen = new Set<string>();
  const commands: Command[] = [];
  const groups = new Map<string, PlanLine[]>();
  for (const { row, edition, ...line } of lines) {
    if (seen.has(line.sourceId)) {
      errors.push({ row, code: "PRICE_DUPLICATE_SOURCE" });
      continue;
    }
    seen.add(line.sourceId);
    if (!edition) commands.push({ kind: "source", line });
    else {
      const key = `${line.supplierId}:${edition.code}`;
      const rows = groups.get(key) ?? [];
      rows.push({ row, edition, ...line });
      groups.set(key, rows);
    }
  }
  for (const rows of groups.values()) {
    const first = rows[0]!;
    if (rows.length > 50) {
      errors.push({ row: first.row, code: "PRICE_EDITION_TOO_MANY_ROWS" });
      continue;
    }
    if (
      !rows.every(
        ({ edition, price }) =>
          hash(edition) === hash(first.edition) &&
          price.currency === first.price.currency &&
          price.validFrom === first.price.validFrom &&
          price.validUntil === first.price.validUntil,
      )
    ) {
      errors.push({ row: first.row, code: "PRICE_EDITION_CONTEXT_CONFLICT" });
      continue;
    }
    commands.push({
      kind: "edition",
      target: first.edition!,
      lines: rows.map(({ row: _row, edition: _edition, ...line }) => line),
    });
  }
  return commands;
}

async function plan(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
): Promise<PriceChangePlan> {
  const input = purchasingPriceChangeInput.parse(raw);
  if (input.kind === "csv") {
    const { lines, errors } = readPurchasingPriceCsv(input.csv);
    return {
      selection: {
        kind: "csv",
        format: "orbit-purchasing-prices/v1",
        rowCount: lines.length + errors.length,
      },
      commands: groupedCommands(lines, errors),
      errors,
    };
  }
  const items = await purchasingSelectedPrices(tx, scope, input.selection);
  const target = input.operation.edition;
  const revisions =
    target && items.length
      ? await tx.purchasingPriceListEdition.groupBy({
          by: ["supplierId"],
          where: {
            ...tenant(scope),
            supplierId: { in: items.map(({ supplierId }) => supplierId) },
            code: target.code,
          },
          _max: { revision: true },
        })
      : [];
  const versionBySupplier = new Map(
    revisions.map(({ supplierId, _max }) => [supplierId, _max.revision]),
  );
  const errors: PriceChangePlan["errors"] = [];
  const lines = items.flatMap((item, index) => {
    const row = index + 1;
    try {
      return [
        {
          ...bulkLine(item, input.operation, row),
          edition: target
            ? {
                ...target,
                expectedRevision:
                  versionBySupplier.get(item.supplierId) ?? null,
              }
            : null,
        },
      ];
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      errors.push({ row, code: error.code });
      return [];
    }
  });
  return {
    selection: input.selection,
    commands: groupedCommands(lines, errors),
    errors,
  };
}

function values(price: Price) {
  return {
    net: formatMicros(decimalToMicros(price.net), 6),
    currency: price.currency,
    unitCode: price.unitCode,
    validFrom: price.validFrom,
    validUntil: price.validUntil,
    conditions: price.conditions && normalizedConditions(price.conditions),
  };
}

async function review(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
): Promise<PriceChangeReview> {
  const command = purchaseCommand.parse(raw);
  const lines = command.kind === "source" ? [command.line] : command.lines;
  const head = lines[0]!;
  const supplierId = head.supplierId;
  const key =
    command.kind === "source"
      ? head.sourceId
      : `${supplierId}:${command.target.code}`;
  const label = command.kind === "source" ? head.sku : command.target.code;
  const basic = {
    key,
    label,
    before: null,
    after: null,
    currency: head.price.currency,
    unit: null,
  };
  const blocked = (reason: string): PriceChangeReview => ({
    ...basic,
    label: "–",
    status: "blocked",
    reason,
    evidence: { reason },
  });
  const where = tenant(scope);
  const [supplier, sources, articles, units, priorPrices, edition] =
    await Promise.all([
      tx.purchasingSupplier.findFirst({
        where: { ...where, id: supplierId },
        select: { active: true },
      }),
      tx.purchasingSupplierSource.findMany({
        where: {
          ...where,
          supplierId,
          id: { in: lines.map(({ sourceId }) => sourceId) },
        },
      }),
      purchasingArticleReferences(
        tx,
        scope,
        lines.map(({ articleId }) => articleId),
      ),
      purchasingPriceUnitsBatch(
        tx,
        scope,
        lines.map(({ articleId }) => articleId),
      ),
      tx.purchasingSourcePrice.findMany({
        where: {
          ...where,
          id: {
            in: lines.flatMap(({ priceId }) => (priceId ? [priceId] : [])),
          },
        },
      }),
      command.kind === "edition"
        ? tx.purchasingPriceListEdition.findFirst({
            where: { ...where, supplierId, code: command.target.code },
            orderBy: { revision: "desc" },
            select: {
              id: true,
              revision: true,
              currency: true,
              name: true,
              validFrom: true,
              validUntil: true,
            },
          })
        : null,
    ]);
  if (!supplier || sources.length !== lines.length)
    return blocked("PRICE_SOURCE_UNAVAILABLE");
  if (!supplier.active) return blocked("SUPPLIER_ARCHIVED");
  if (
    command.kind === "edition" &&
    ((edition?.revision ?? null) !== command.target.expectedRevision ||
      Boolean(edition && edition.currency !== head.price.currency))
  )
    return blocked("PRICE_LIST_REVISION_CONFLICT");

  const bySource = new Map(sources.map((source) => [source.id, source]));
  const byArticle = new Map(articles.map((article) => [article.id, article]));
  const byPrice = new Map(priorPrices.map((prior) => [prior.id, prior]));
  const reviewed = [];
  const evidence = [];
  let unchanged = true;
  for (const line of lines) {
    const { sku, sourceId, articleId, price } = line;
    const source = bySource.get(sourceId);
    const prior = line.priceId && byPrice.get(line.priceId);
    const unit = units
      .get(articleId)
      ?.find(({ unitCode }) => unitCode === price.unitCode);
    if (
      !source ||
      supplierId !== line.supplierId ||
      articleId !== source.articleId ||
      byArticle.get(articleId)?.sku !== sku ||
      source.supplierSku !== line.supplierSku ||
      (line.priceId && (!prior || prior.sourceId !== sourceId))
    )
      return blocked("PRICE_SOURCE_UNAVAILABLE");
    if (source.version !== price.version) return blocked("VERSION_CONFLICT");
    if (!source.active) return blocked("SUPPLIER_SOURCE_INACTIVE");
    if (!unit) return blocked("INVENTORY_UNIT_INCOMPATIBLE");
    if (!Object.hasOwn(CURRENCY_DECIMALS, price.currency))
      return blocked("CURRENCY_UNSUPPORTED");
    if (
      prior &&
      (prior.unitCode !== price.unitCode || prior.currency !== price.currency)
    )
      return blocked("PRICE_IDENTITY_FIXED");
    const reference = prior ? projectSourcePrice(prior) : null;
    const same = Boolean(
      reference &&
      hash(values({ ...reference, version: price.version })) ===
        hash(values(price)),
    );
    unchanged &&= same;
    reviewed.push({
      label: sku,
      before: reference?.net ?? null,
      after: formatMicros(decimalToMicros(price.net), 6),
      currency: price.currency,
      unit: price.unitCode,
    });
    evidence.push({
      priceId: line.priceId,
      sourceVersion: source.version,
      unit,
      before: reference,
    });
  }
  if (command.kind === "edition" && unchanged) {
    const existing =
      edition &&
      (await priceListEditionDetail(tx, scope, supplierId, edition.id));
    unchanged = Boolean(
      existing &&
      existing.name === command.target.name &&
      existing.validFrom === head.price.validFrom &&
      (existing.validUntil ?? undefined) === head.price.validUntil &&
      lines.every(({ priceId, sourceId }) =>
        existing.entries.some(
          ({ sourceId: oldSource, price }) =>
            oldSource === sourceId && price.id === priceId,
        ),
      ),
    );
  }
  return {
    ...basic,
    ...(command.kind === "source" ? reviewed[0] : { lines: reviewed }),
    status: unchanged ? "unchanged" : "ready",
    evidence: { editionId: edition?.id ?? null, rows: evidence },
  };
}

async function apply(tx: DbTx, scope: Scope, raw: unknown, reason: string) {
  const command = purchaseCommand.parse(raw);
  if (command.kind === "source") {
    const { supplierId, sourceId, price } = command.line;
    const { id, sourceVersion } = await appendPrice(
      tx,
      scope,
      supplierId,
      sourceId,
      { ...price, reason },
    );
    return { id, version: sourceVersion };
  }
  const { supplierId, price } = command.lines[0]!;
  const input = publishPriceListEdition.parse({
    ...command.target,
    requestId: randomUUID(),
    currency: price.currency,
    validFrom: price.validFrom,
    validUntil: price.validUntil,
    entries: command.lines.map(({ sourceId, price }) => ({
      sourceId,
      expectedSourceVersion: price.version,
      unitCode: price.unitCode,
      net: price.net,
      conditions: price.conditions,
    })),
  });
  const { id, revision } = await publishPriceList(
    tx,
    scope,
    supplierId,
    input,
    reason,
  );
  return { id, version: revision };
}

export const purchasingPriceChangeAdapter = {
  base,
  inputContract: purchasingPriceChangeInput,
  owner: "purchasing" as const,
  async authorizeRead(tx: DbTx, scope: Scope) {
    await authorizeChange(tx, scope, PRICE_READ);
  },
  async authorizePrepare(tx: DbTx, scope: Scope) {
    await authorizeChange(tx, scope, PRICE_WRITE);
  },
  async authorizeApprove(tx: DbTx, scope: Scope) {
    await authorizeChange(tx, scope, IMPORT_DECIDE);
  },
  async authorizePublish(tx: DbTx, scope: Scope) {
    const actor = await authorizeChange(tx, scope, IMPORT_DECIDE);
    authorize(actor, PRICE_PUBLISH);
  },
  plan,
  review,
  apply,
  commandWeight(raw: unknown) {
    const command = purchaseCommand.parse(raw);
    return command.kind === "source" ? 1 : command.lines.length;
  },
};
