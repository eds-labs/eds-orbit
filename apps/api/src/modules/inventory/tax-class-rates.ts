import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import type { CreateTaxClassRate } from "./tax-class-rate-schemas.ts";
import {
  builtinTaxId,
  builtinTaxKinds,
  isVatReferenceEffective,
  matchesVatReferenceSource,
  vatRateReferences,
} from "./vat-rate-reference.ts";

type ProjectScope = Pick<Scope, "workspaceId" | "projectId">;

const projectOf = ({ workspaceId, projectId }: ProjectScope) => ({
  workspaceId,
  projectId,
});

const builtinNames = { standard: "Standard", reduced: "Ermäßigt" };
const toDate = (value: string) => new Date(`${value}T00:00:00Z`);
const toDay = (value: Date) => value.toISOString().slice(0, 10);

const rateSelect = {
  id: true,
  countryCode: true,
  basisPoints: true,
  effectiveFrom: true,
  sourceUrl: true,
  sourceCheckedOn: true,
  createdAt: true,
} as const;

type StoredRate = {
  id: string;
  countryCode: string;
  basisPoints: number;
  effectiveFrom: Date;
  sourceUrl: string | null;
  sourceCheckedOn: Date | null;
  createdAt: Date;
};

function referenceFor(
  rate: {
    countryCode: string;
    basisPoints: number;
    sourceUrl: string | null;
    effectiveFrom: string;
  },
  managedKind?: string | null,
) {
  const { sourceUrl } = rate;
  if (!sourceUrl) return undefined;
  return vatRateReferences
    .find(({ countryCode }) => countryCode === rate.countryCode)
    ?.candidates.find(
      (candidate) =>
        matchesVatReferenceSource(
          rate.countryCode,
          candidate,
          sourceUrl,
        ) &&
        candidate.basisPoints === rate.basisPoints &&
        (!managedKind || candidate.category === managedKind) &&
        isVatReferenceEffective(candidate, rate.effectiveFrom),
    );
}

function taxRateView(rate: StoredRate, nextStart: string | null) {
  const { createdAt, sourceCheckedOn, ...rest } = rate;
  const effectiveFrom = toDay(rate.effectiveFrom);
  const reference = referenceFor({ ...rest, effectiveFrom });
  const endsBefore = reference?.validUntilExclusive ?? null;
  const validUntilExclusive =
    endsBefore && (!nextStart || endsBefore < nextStart)
      ? endsBefore
      : nextStart;
  return {
    ...rest,
    effectiveFrom,
    validUntilExclusive,
    statutoryEffectiveFrom: reference?.statutoryEffectiveFrom ?? null,
    sourceCheckedOn: sourceCheckedOn ? toDay(sourceCheckedOn) : null,
    sourceRecognized: rate.sourceUrl ? !!reference : null,
    recordedAt: createdAt.toISOString(),
  };
}

/**
 * Provision the first time a project uses the Inventory tax directory. The
 * project transaction serializes this with class writes. Existing user classes
 * are never mapped to a built-in type by their name or code.
 */
export async function provisionBuiltinTaxClasses(
  tx: DbTx,
  scope: ProjectScope,
) {
  const project = projectOf(scope);
  const existing = await tx.erpTaxClass.findMany({
    where: project,
    select: { managedKind: true, code: true },
  });
  const usedCodes = new Set(existing.map(({ code }) => code));
  for (const kind of builtinTaxKinds) {
    if (existing.some(({ managedKind }) => managedKind === kind)) continue;
    const id = builtinTaxId(scope.projectId, kind);
    const baseCode = `ORBIT-${kind.toUpperCase()}`;
    let code = baseCode;
    for (let suffix = 2; usedCodes.has(code); suffix++)
      code = `${baseCode}-${suffix}`;
    usedCodes.add(code);
    await tx.erpTaxClass.create({
      data: {
        ...project,
        id,
        code,
        name: builtinNames[kind],
        managedKind: kind,
      },
      select: { id: true },
    });
    const rates = vatRateReferences.flatMap(({ countryCode, candidates }) => {
      const applicable = candidates.filter(
        ({ category, validUntilExclusive, effectiveFrom, checkedOn }) =>
          category === kind &&
          !validUntilExclusive &&
          effectiveFrom <= checkedOn,
      );
      // Where multiple regular reduced rates exist, defer to the administrator
      // instead of inferring the applicable rate from the percentage.
      if (applicable.length !== 1) return [];
      const rate = applicable[0]!;
      return [
        {
          ...project,
          id: builtinTaxId(id, countryCode, rate.effectiveFrom),
          taxClassId: id,
          countryCode,
          basisPoints: rate.basisPoints,
          effectiveFrom: toDate(rate.effectiveFrom),
          sourceUrl: rate.sourceUrl,
          sourceCheckedOn: toDate(rate.checkedOn),
        },
      ];
    });
    await tx.erpTaxClassRate.createMany({ data: rates });
  }
}

export async function listTaxClassRates(
  tx: DbTx,
  scope: ProjectScope,
  taxClassId: string,
) {
  const project = projectOf(scope);
  const taxClass = await tx.erpTaxClass.findFirst({
    where: { ...project, id: taxClassId },
    select: { id: true },
  });
  if (!taxClass) throw new DomainError("NOT_FOUND", 404);
  const items = await tx.erpTaxClassRate.findMany({
    where: { ...project, taxClassId },
    orderBy: [{ countryCode: "asc" }, { effectiveFrom: "desc" }],
    select: rateSelect,
  });
  const followingStarts = new Map<string, string>();
  return {
    items: items.map((item) => {
      const current = taxRateView(
        item,
        followingStarts.get(item.countryCode) ?? null,
      );
      followingStarts.set(item.countryCode, current.effectiveFrom);
      return current;
    }),
    references: vatRateReferences,
  };
}

export async function addTaxClassRate(
  tx: DbTx,
  scope: Scope,
  taxClassId: string,
  input: CreateTaxClassRate,
) {
  const project = projectOf(scope);
  const where = { ...project, id: taxClassId };
  const taxClass = await tx.erpTaxClass.findFirst({
    where,
    select: { version: true, active: true, managedKind: true },
  });
  if (!taxClass) throw new DomainError("NOT_FOUND", 404);
  if (!taxClass.active)
    throw new DomainError("ERP_TAX_CLASS_RATE_ARCHIVED", 409);
  if (taxClass.version !== input.version)
    throw new DomainError("ERP_TAX_CLASS_VERSION_CONFLICT", 409);
  const { countryCode, basisPoints, sourceUrl } = input;
  const effectiveFrom = toDate(input.effectiveFrom);
  const key = { ...project, taxClassId, countryCode, effectiveFrom };
  const exists = await tx.erpTaxClassRate.findFirst({
    where: key,
    select: { id: true },
  });
  if (exists) throw new DomainError("ERP_TAX_CLASS_RATE_DATE_CONFLICT", 409);
  const reference = referenceFor(
    {
      countryCode,
      basisPoints,
      sourceUrl: sourceUrl ?? null,
      effectiveFrom: input.effectiveFrom,
    },
    taxClass.managedKind,
  );
  if (sourceUrl && !reference)
    throw new DomainError("ERP_TAX_CLASS_RATE_SOURCE_INVALID", 422);
  const { count } = await tx.erpTaxClass.updateMany({
    where: { ...where, version: input.version, active: true },
    data: { version: { increment: 1 }, updatedAt: new Date() },
  });
  if (count !== 1) throw new DomainError("ERP_TAX_CLASS_VERSION_CONFLICT", 409);
  const saved = await tx.erpTaxClassRate.create({
    data: {
      ...key,
      id: randomUUID(),
      basisPoints,
      sourceUrl: sourceUrl ?? null,
      sourceCheckedOn: reference ? toDate(reference.checkedOn) : null,
    },
    select: rateSelect,
  });
  await audit(tx, scope, "erp.tax_class.rate_created", taxClassId, {
    rateId: saved.id,
    countryCode,
    basisPoints,
    effectiveFrom: input.effectiveFrom,
  });
  const following = await tx.erpTaxClassRate.findFirst({
    where: { ...key, effectiveFrom: { gt: effectiveFrom } },
    orderBy: { effectiveFrom: "asc" },
    select: { effectiveFrom: true },
  });
  return {
    item: taxRateView(saved, following ? toDay(following.effectiveFrom) : null),
    version: input.version + 1,
  };
}

/** Validate an existing class reference without resolving or exposing rates. */
export async function shippingTaxClassExists(tx: DbTx, scope: ProjectScope, id: string) {
  return Boolean(await tx.erpTaxClass.findFirst({
    where: { ...projectOf(scope), id, active: true },
    select: { id: true },
  }));
}

export async function resolveTaxClassRate(
  tx: DbTx,
  scope: ProjectScope,
  {
    taxClassId,
    countryCode,
    on,
    includeArchived = false,
  }: {
    taxClassId: string;
    countryCode: string;
    on: string;
    includeArchived?: boolean;
  },
) {
  const rate = await tx.erpTaxClassRate.findFirst({
    where: {
      ...projectOf(scope),
      taxClassId,
      countryCode,
      effectiveFrom: { lte: toDate(on) },
      ...(!includeArchived && { taxClass: { active: true } }),
    },
    orderBy: { effectiveFrom: "desc" },
    select: rateSelect,
  });
  if (!rate) return null;
  const applied = taxRateView(rate, null);
  if (
    applied.sourceRecognized === false ||
    (applied.validUntilExclusive && on >= applied.validUntilExclusive)
  )
    return null;
  return {
    taxClassId,
    rateId: rate.id,
    basisPoints: rate.basisPoints,
    effectiveFrom: applied.effectiveFrom,
  };
}

/** Explains a failed lookup without choosing among national reduced rates. */
export async function describeMissingTaxClassRate(
  tx: DbTx,
  scope: ProjectScope,
  {
    taxClassId,
    countryCode,
    on,
  }: { taxClassId: string; countryCode: string; on: string },
): Promise<"missing" | "ambiguous"> {
  const taxClass = await tx.erpTaxClass.findFirst({
    where: { ...projectOf(scope), id: taxClassId, active: true },
    select: { managedKind: true },
  });
  if (!taxClass?.managedKind) return "missing";
  const candidates = vatRateReferences
    .find((reference) => reference.countryCode === countryCode)
    ?.candidates.filter(
      (candidate) =>
        candidate.category === taxClass.managedKind &&
        isVatReferenceEffective(candidate, on),
    );
  return new Set(candidates?.map(({ basisPoints }) => basisPoints)).size > 1
    ? "ambiguous"
    : "missing";
}


export async function futureTaxClassRateDays(
  tx: DbTx, scope: ProjectScope, taxClassId: string, countryCode: string, on: string,
) {
  return tx.erpTaxClassRate.findMany({
    where: { ...projectOf(scope), taxClassId, countryCode, effectiveFrom: { gt: toDate(on) } },
    orderBy: { effectiveFrom: "asc" }, select: { effectiveFrom: true }, take: 51,
  });
}
