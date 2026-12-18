import type { SalesUnitFactor } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  inventoryPhysicalUnitPresets,
  type UnitDimension,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { audit, DomainError } from "../../shared.ts";
import type {
  articleUnitInput,
  conversionQuery,
  createUnitInput,
  patchUnitInput,
} from "./identity-schemas.ts";

type Unit = {
  code: string;
  label: string;
  dimension: UnitDimension;
  factorNumerator: string | null;
  factorDenominator: string | null;
  builtin: boolean;
};
type Ratio = { numerator: bigint; denominator: bigint };
type ArticleBase = { id: string; unit: string; baseUnitCode: string | null };
type UnitContext = { rows: Record<string, Unit>; base: Unit | undefined };
type ArticleUnit = z.infer<typeof articleUnitInput>;

function preset(
  code: string,
  label: string,
  dimension: UnitDimension,
  denominator: string | null = "1",
): Unit {
  return {
    code,
    label,
    dimension,
    factorNumerator: denominator ? "1" : null,
    factorDenominator: denominator,
    builtin: true,
  };
}

const builtins = new Map(
  [
    preset("piece", "Piece", "count"),
    preset("carton", "Carton", "package", null),
    preset("pallet", "Pallet", "package", null),
    ...inventoryPhysicalUnitPresets.map(
      ({ code, label, dimension, denominator }) =>
        preset(code, label, dimension, denominator),
    ),
  ].map((row) => [row.code, row]),
);
const aliases = new Map([
  ["stück", "piece"],
  ["stueck", "piece"],
  ["stk", "piece"],
  ["stk.", "piece"],
  ["pc", "piece"],
  ["pcs", "piece"],
  ["karton", "carton"],
  ["palette", "pallet"],
  ["hour", "h"],
  ["stunde", "h"],
]);

export function effectiveBaseUnit(
  article: Pick<ArticleBase, "unit" | "baseUnitCode">,
) {
  if (article.baseUnitCode !== null) return article.baseUnitCode;
  const legacy = article.unit.trim().toLowerCase();
  return aliases.get(legacy) ?? (builtins.has(legacy) ? legacy : null);
}

export function salesUnitOptions(
  article: Pick<ArticleBase, "unit" | "baseUnitCode">,
  rows: {
    unitCode: string;
    roles: string[];
    numerator: string;
    denominator: string;
  }[],
  legacyUnit = article.unit,
) {
  const baseUnitCode = effectiveBaseUnit(article) ?? legacyUnit;
  const units: SalesUnitFactor[] = [
    { unitCode: baseUnitCode, baseUnitCode, numerator: "1", denominator: "1" },
    ...rows
      .filter(({ roles }) => roles.includes("sale"))
      .map(({ unitCode, numerator, denominator }) => ({
        unitCode,
        baseUnitCode,
        numerator,
        denominator,
      })),
  ];
  return { baseUnitCode, units };
}

const scopeOf = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
export async function salesUnitsByArticle(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
) {
  if (!articleIds.length) return new Map<string, []>();
  const unitRows = await tx.inventoryArticleUnit.findMany({
    where: {
      ...scopeOf(scope),
      articleId: { in: [...articleIds] },
      roles: { has: "sale" },
    },
    orderBy: { unitCode: "asc" },
    select: {
      articleId: true,
      unitCode: true,
      roles: true,
      numerator: true,
      denominator: true,
    },
  });
  const unitsByArticle = new Map<string, typeof unitRows>();
  for (const row of unitRows) {
    const rows = unitsByArticle.get(row.articleId) ?? [];
    rows.push(row);
    unitsByArticle.set(row.articleId, rows);
  }
  return unitsByArticle;
}

const invalid = (code = "INVENTORY_UNIT_INVALID", status = 400): never => {
  throw new DomainError(code, status);
};

function reduce(numerator: bigint, denominator: bigint): Ratio {
  let a = numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

function fraction(numerator: string, denominator: string) {
  return reduce(BigInt(numerator), BigInt(denominator));
}

function parseDefinition(input: {
  dimension: UnitDimension;
  factorNumerator?: string | null;
  factorDenominator?: string | null;
}) {
  const { dimension, factorNumerator = null, factorDenominator = null } = input;
  if (dimension === "package") {
    if (factorNumerator !== null || factorDenominator !== null) invalid();
    return { factorNumerator: null, factorDenominator: null };
  }
  if (factorNumerator === null || factorDenominator === null) return invalid();
  const canonical = fraction(factorNumerator, factorDenominator);
  return {
    factorNumerator: canonical.numerator.toString(),
    factorDenominator: canonical.denominator.toString(),
  };
}

function asUnit(
  row: Omit<Unit, "dimension" | "builtin"> & { dimension: string },
): Unit {
  return { ...row, dimension: row.dimension as UnitDimension, builtin: false };
}

const unitFields = {
  code: true,
  label: true,
  dimension: true,
  factorNumerator: true,
  factorDenominator: true,
} as const;

export async function listUnits(tx: DbTx, scope: Scope) {
  const rows = await tx.inventoryUnit.findMany({
    where: scopeOf(scope),
    select: unitFields,
  });
  const units = new Map(rows.map((row) => [row.code, asUnit(row)]));
  for (const [code, row] of builtins) units.set(code, row);
  return {
    items: [...units.values()].sort((a, b) => a.code.localeCompare(b.code)),
  };
}

export async function readUnit(tx: DbTx, scope: Scope, code: string): Promise<Unit> {
  const builtin = builtins.get(code);
  if (builtin) return builtin;
  const row = await tx.inventoryUnit.findFirst({
    where: { ...scopeOf(scope), code },
    select: unitFields,
  });
  return row ? asUnit(row) : invalid();
}

async function demandUnit(tx: DbTx, scope: Scope, code: string): Promise<Unit> {
  const builtin = builtins.get(code);
  if (builtin) {
    const { builtin: _, ...fields } = builtin;
    await tx.inventoryUnit.upsert({
      where: { projectId_code: { projectId: scope.projectId, code } },
      create: { ...scopeOf(scope), ...fields },
      update: {},
    });
    return builtin;
  }
  return readUnit(tx, scope, code);
}

export async function materializeBaseUnit(
  tx: DbTx,
  scope: Scope,
  code: string,
) {
  await demandUnit(tx, scope, code);
}

export async function createUnit(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof createUnitInput>,
) {
  const where = { ...scopeOf(scope), code: input.code };
  if (
    builtins.has(input.code) ||
    (await tx.inventoryUnit.findFirst({ where, select: { code: true } }))
  )
    return invalid("INVENTORY_UNIT_CONFLICT", 409);
  const fields = {
    label: input.label,
    dimension: input.dimension,
    ...parseDefinition(input),
  };
  const saved = await tx.inventoryUnit.create({
    data: { ...where, ...fields },
    select: unitFields,
  });
  await audit(tx, scope, "inventory.unit.created", saved.code);
  return asUnit(saved);
}

async function customUnit(tx: DbTx, scope: Scope, code: string) {
  if (builtins.has(code)) return invalid("INVENTORY_UNIT_PRESET", 409);
  const where = { ...scopeOf(scope), code };
  const row = await tx.inventoryUnit.findFirst({ where, select: unitFields });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return asUnit(row);
}

async function requireUnused(tx: DbTx, scope: Scope, code: string) {
  const where = scopeOf(scope);
  const [article, conversion, identifier, variantGroup] = await Promise.all([
    tx.inventoryArticle.findFirst({
      where: { ...where, baseUnitCode: code },
      select: { id: true },
    }),
    tx.inventoryArticleUnit.findFirst({
      where: { ...where, unitCode: code },
      select: { articleId: true },
    }),
    tx.inventoryArticleIdentifier.findFirst({
      where: { ...where, unitCode: code },
      select: { id: true },
    }),
    tx.inventoryVariantGroup.findFirst({
      where: { ...where, baseUnitCode: code },
      select: { id: true },
    }),
  ]);
  if (article || conversion || identifier || variantGroup)
    invalid("INVENTORY_UNIT_IN_USE", 409);
}

export async function updateUnit(
  tx: DbTx,
  scope: Scope,
  code: string,
  input: z.infer<typeof patchUnitInput>,
) {
  const existing = await customUnit(tx, scope, code);
  const dimension = input.dimension ?? existing.dimension;
  const label = input.label ?? existing.label;
  const factors = parseDefinition({
    dimension,
    factorNumerator:
      input.factorNumerator === undefined
        ? existing.factorNumerator
        : input.factorNumerator,
    factorDenominator:
      input.factorDenominator === undefined
        ? existing.factorDenominator
        : input.factorDenominator,
  });
  if (
    dimension !== existing.dimension ||
    factors.factorNumerator !== existing.factorNumerator ||
    factors.factorDenominator !== existing.factorDenominator
  )
    await requireUnused(tx, scope, code);
  const saved = await tx.inventoryUnit.update({
    where: { projectId_code: { projectId: scope.projectId, code } },
    data: { label, dimension, ...factors },
    select: unitFields,
  });
  await audit(tx, scope, "inventory.unit.updated", saved.code);
  return asUnit(saved);
}

export async function deleteUnit(tx: DbTx, scope: Scope, code: string) {
  await customUnit(tx, scope, code);
  await requireUnused(tx, scope, code);
  await tx.inventoryUnit.delete({
    where: { projectId_code: { projectId: scope.projectId, code } },
  });
  await audit(tx, scope, "inventory.unit.deleted", code);
  return { deleted: true as const };
}

function conversionToBase(from: Unit, base: Unit, entry: ArticleUnit) {
  const { numerator, denominator } = entry;
  if ((numerator === undefined) !== (denominator === undefined))
    return invalid();
  const entered =
    numerator && denominator ? fraction(numerator, denominator) : null;
  if (from.dimension === "package" || base.dimension === "package") {
    if (!entered) return invalid("INVENTORY_UNIT_INCOMPATIBLE");
    return entered;
  }
  if (from.dimension !== base.dimension)
    return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  const derived = reduce(
    BigInt(from.factorNumerator!) * BigInt(base.factorDenominator!),
    BigInt(from.factorDenominator!) * BigInt(base.factorNumerator!),
  );
  if (
    entered &&
    (entered.numerator !== derived.numerator ||
      entered.denominator !== derived.denominator)
  )
    return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  return derived;
}

function articleUnitKey(scope: Scope, articleId: string) {
  return { ...scopeOf(scope), articleId };
}

export async function replaceArticleUnits(
  tx: DbTx,
  scope: Scope,
  article: ArticleBase,
  entries: ArticleUnit[],
) {
  const key = articleUnitKey(scope, article.id);
  const baseCode = effectiveBaseUnit(article);
  if (entries.length && !baseCode)
    return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  const codes = new Set(entries.map(({ unitCode }) => unitCode));
  if (codes.size !== entries.length || (baseCode && codes.has(baseCode)))
    return invalid();
  await tx.inventoryArticleUnit.deleteMany({
    where: { ...key, unitCode: { notIn: [...codes] } },
  });
  if (!entries.length || !baseCode) return;
  const base = await demandUnit(tx, scope, baseCode);
  let physicalDimension =
    base.dimension === "package" ? undefined : base.dimension;
  for (const entry of entries) {
    const unit = await demandUnit(tx, scope, entry.unitCode);
    if (unit.dimension !== "package") {
      if (physicalDimension && unit.dimension !== physicalDimension)
        return invalid("INVENTORY_UNIT_INCOMPATIBLE");
      physicalDimension = unit.dimension;
    }
    const factor = conversionToBase(unit, base, entry);
    const numerator = factor.numerator.toString();
    const denominator = factor.denominator.toString();
    if (numerator.length > 18 || denominator.length > 18) return invalid();
    const changes = { roles: entry.roles, numerator, denominator };
    await tx.inventoryArticleUnit.upsert({
      where: {
        projectId_articleId_unitCode: {
          projectId: scope.projectId,
          articleId: article.id,
          unitCode: entry.unitCode,
        },
      },
      create: { ...key, unitCode: entry.unitCode, ...changes },
      update: changes,
    });
  }
}

export async function articleUnits(tx: DbTx, scope: Scope, articleId: string) {
  return tx.inventoryArticleUnit.findMany({
    where: articleUnitKey(scope, articleId),
    orderBy: { unitCode: "asc" },
    select: { unitCode: true, roles: true, numerator: true, denominator: true },
  });
}

export async function convertArticleQuantity(
  tx: DbTx,
  scope: Scope,
  article: ArticleBase,
  input: z.infer<typeof conversionQuery>,
) {
  const base = effectiveBaseUnit(article);
  if (!base) return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  const rows = await articleUnits(tx, scope, article.id);
  const factors = new Map<string, Ratio>(
    rows.map((entry) => [
      entry.unitCode,
      fraction(entry.numerator, entry.denominator),
    ]),
  );
  factors.set(base, { numerator: 1n, denominator: 1n });
  const from = factors.get(input.from);
  const to = factors.get(input.to);
  if (!from || !to) return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  const source = await readUnit(tx, scope, input.from);
  const target = await readUnit(tx, scope, input.to);
  if (
    source.dimension !== target.dimension &&
    source.dimension !== "package" &&
    target.dimension !== "package"
  )
    return invalid("INVENTORY_UNIT_INCOMPATIBLE");
  const [whole, decimals = ""] = input.quantity.split(".");
  const quantity = BigInt(whole + decimals);
  const result = reduce(
    quantity * from.numerator * to.denominator,
    10n ** BigInt(decimals.length) * from.denominator * to.numerator,
  );
  return {
    numerator: result.numerator.toString(),
    denominator: result.denominator.toString(),
  };
}
