import { assertShippingCurrencies } from "./shipping-currencies.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  packagingView,
  type CreatePackagingInput,
  type PackagingPreferenceInput,
  type PatchPackagingInput,
} from "../../../../../packages/schemas/src/logistics-packaging.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  validatePackagingMaterial,
  validatePackagingPreferenceUnit,
} from "../inventory/contract.ts";
import { SETTINGS } from "./permissions.ts";

export const packagingTenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
type PackagingRow = NonNullable<
  Awaited<ReturnType<DbTx["logisticsPackaging"]["findFirst"]>>
>;

export function viewPackaging(row: PackagingRow, includeCost: boolean) {
  const { workspaceId: _workspace, projectId: _project, ...view } = row;
  return packagingView.parse({
    ...view,
    costAmount: includeCost ? (row.costAmount?.toFixed() ?? null) : null,
    costCurrency: includeCost ? row.costCurrency : null,
  });
}

export async function activePackaging(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.logisticsPackaging.findFirst({
    where: { ...packagingTenant(scope), id, active: true },
  });
  if (!row) throw new DomainError("PACKAGING_UNAVAILABLE", 404);
  return row;
}

export async function listPackaging(tx: DbTx, scope: Scope) {
  const canManage = can(scope, SETTINGS);
  const items = await tx.logisticsPackaging.findMany({
    where: packagingTenant(scope),
    orderBy: { code: "asc" },
  });
  return {
    items: items.map((row) => viewPackaging(row, canManage)),
    canManage,
  };
}

function normalized<T extends CreatePackagingInput | PatchPackagingInput>(
  input: T,
) {
  const costAmount =
    input.costAmount?.replace(/(\.\d*?)0+$/u, "$1").replace(/\.$/u, "") ?? null;
  return {
    ...input,
    costAmount,
    compatibleServices: [...input.compatibleServices].sort(),
  };
}

export async function createPackaging(
  tx: DbTx,
  scope: Scope,
  input: CreatePackagingInput,
) {
  const data = normalized(input);
  const where = { ...packagingTenant(scope), code: input.code };
  const existing = await tx.logisticsPackaging.findFirst({ where });
  if (existing) {
    const current = viewPackaging(existing, true);
    if (
      existing.active &&
      existing.version === 1 &&
      Object.entries(data).every(
        ([key, value]) =>
          JSON.stringify(current[key as keyof typeof current]) ===
          JSON.stringify(value),
      )
    ) {
      return current;
    }
    throw new DomainError("PACKAGING_CODE_CONFLICT", 409);
  }
  await assertShippingCurrencies(tx, scope, [data.costCurrency]);
  await validatePackagingMaterial(
    tx,
    scope,
    data.materialArticleId,
    data.trackMaterial,
  );
  const row = await tx.logisticsPackaging.create({
    data: { ...ids(scope), ...data },
  });
  await audit(tx, scope, "logistics.packaging.created", row.id, {
    code: row.code,
  });
  return viewPackaging(row, true);
}

export async function updatePackaging(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: PatchPackagingInput,
) {
  const { version, ...data } = normalized(input);
  const where = { ...packagingTenant(scope), id };
  const row = await tx.logisticsPackaging.findFirst({ where });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== version)
    throw new DomainError("PACKAGING_VERSION_CONFLICT", 409);
  if (data.costCurrency !== row.costCurrency || data.costAmount !== (row.costAmount?.toFixed() ?? null))
    await assertShippingCurrencies(tx, scope, [data.costCurrency]);
  if (
    data.active ||
    data.materialArticleId !== row.materialArticleId ||
    data.trackMaterial !== row.trackMaterial
  )
    await validatePackagingMaterial(
      tx,
      scope,
      data.materialArticleId,
      data.trackMaterial,
    );
  const result = await tx.logisticsPackaging.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
  await audit(tx, scope, "logistics.packaging.updated", id, {
    version: result.version,
    active: result.active,
  });
  return viewPackaging(result, true);
}

export async function packagingPreferences(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const items = await tx.logisticsPackagingPreference.findMany({
    where: { ...packagingTenant(scope), articleId, packagingId: { not: null } },
    orderBy: { unitCode: "asc" },
    select: { unitCode: true, packagingId: true },
  });
  return {
    items: items.flatMap(({ unitCode, packagingId }) =>
      packagingId ? [{ unitCode, packagingId }] : [],
    ),
  };
}

export async function updatePackagingPreference(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  { unitCode, packagingId }: PackagingPreferenceInput,
) {
  await validatePackagingPreferenceUnit(tx, scope, articleId, unitCode);
  if (packagingId) await activePackaging(tx, scope, packagingId);
  const where = { ...packagingTenant(scope), articleId, unitCode };
  const existing = await tx.logisticsPackagingPreference.findFirst({ where });
  if ((existing?.packagingId ?? null) === packagingId)
    return packagingPreferences(tx, scope, articleId);
  if (existing) {
    await tx.logisticsPackagingPreference.update({
      where: { id: existing.id, version: existing.version },
      data: { packagingId, version: { increment: 1 } },
    });
  } else {
    await tx.logisticsPackagingPreference.create({
      data: { ...ids(scope), articleId, unitCode, packagingId },
    });
  }
  await audit(tx, scope, "logistics.packaging.preference.changed", articleId, {
    unitCode,
    packagingId,
  });
  return packagingPreferences(tx, scope, articleId);
}
