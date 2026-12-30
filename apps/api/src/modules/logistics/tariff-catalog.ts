import { canSetShippingRuleChannel } from "../commerce/contract.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  shippingZoneView,
  shippingRuleView,
  type ShippingRuleInput,
  type ShippingZoneInput,
  type TariffCandidate,
  type TariffContext,
} from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { shippingCustomerGroupExists } from "../sales/contract.ts";
import { assertShippingCurrencies } from "./shipping-currencies.ts";
import { evaluateShippingTariff } from "./tariff-evaluator.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
type RuleRow = NonNullable<
  Awaited<ReturnType<DbTx["logisticsShippingRuleRevision"]["findFirst"]>>
>;
type ZonePatch = Omit<ShippingZoneInput, "code"> & { version: number };
type RulePatch = Omit<ShippingRuleInput, "code"> & { version: number };

function ruleView(row: RuleRow) {
  const {
    id,
    ruleId,
    workspaceId: _workspaceId,
    projectId: _projectId,
    createdAt: _createdAt,
    createdBy: _createdBy,
    channelId,
    profileId: _profileId,
    profileRevisionId: _profileRevisionId,
    ...fields
  } = row;
  return shippingRuleView.parse({
    ...fields,
    ...(channelId && { channelId }),
    id: ruleId,
    revisionId: id,
    validFrom: row.validFrom.toISOString(),
    validUntil: row.validUntil?.toISOString() ?? null,
  });
}

function zoneView<T extends { workspaceId: string; projectId: string }>(
  row: T,
) {
  const { workspaceId: _workspaceId, projectId: _projectId, ...fields } = row;
  return shippingZoneView.parse(fields);
}

export async function listShippingZones(tx: DbTx, scope: Scope) {
  const rows = await tx.logisticsShippingZone.findMany({
    where: tenant(scope),
    orderBy: { code: "asc" },
  });
  return { items: rows.map(zoneView) };
}

export async function createTariffZone(
  tx: DbTx,
  scope: Scope,
  input: ShippingZoneInput,
) {
  const data = { ...input, countries: [...input.countries].sort() };
  const existing = await tx.logisticsShippingZone.findFirst({
    where: { ...tenant(scope), code: data.code },
  });
  if (existing) {
    const { id: _id, version, ...old } = zoneView(existing);
    if (version === 1 && hash(old) === hash(data)) return zoneView(existing);
    throw new DomainError("SHIPPING_TARIFF_CODE_CONFLICT", 409);
  }
  const created = await tx.logisticsShippingZone.create({
    data: { ...ids(scope), ...data },
  });
  await audit(tx, scope, "logistics.tariff_zone.created", created.id, {
    version: created.version,
  });
  return zoneView(created);
}

export async function updateTariffZone(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: ZonePatch,
) {
  const where = { ...tenant(scope), id };
  if (
    !(await tx.logisticsShippingZone.findFirst({ where, select: { id: true } }))
  ) {
    throw new DomainError("SHIPPING_TARIFF_ZONE_NOT_FOUND", 404);
  }
  const { version, ...data } = input;
  const result = await tx.logisticsShippingZone.updateMany({
    where: { ...tenant(scope), id, version },
    data: {
      ...data,
      countries: [...data.countries].sort(),
      version: { increment: 1 },
    },
  });
  if (!result.count)
    throw new DomainError("SHIPPING_TARIFF_VERSION_CONFLICT", 409);
  const updated = await tx.logisticsShippingZone.findFirstOrThrow({
    where: { ...tenant(scope), id },
  });
  await audit(tx, scope, "logistics.tariff_zone.updated", id, {
    version: updated.version,
  });
  return zoneView(updated);
}

async function latestRules(tx: DbTx, scope: Scope, at?: Date) {
  return tx.$queryRaw<RuleRow[]>`
    SELECT DISTINCT ON ("ruleId") *
    FROM "LogisticsShippingRuleRevision"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
    AND "methodId" IS NOT NULL AND (${at ?? null}::timestamptz IS NULL OR "validFrom" <= ${at ?? null}::timestamptz)
    ORDER BY "ruleId", version DESC
  `;
}

export async function listShippingRules(tx: DbTx, scope: Scope) {
  return {
    items: (await latestRules(tx, scope))
      .map(ruleView)
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

async function validateReferences(
  tx: DbTx,
  scope: Scope,
  rule: ShippingRuleInput,
) {
  const where = { ...tenant(scope), ...(rule.enabled && { active: true }) };
  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...where, id: rule.methodId },
    select: { id: true },
  });
  const zone = rule.zoneId
    ? await tx.logisticsShippingZone.findFirst({
        where: { ...where, id: rule.zoneId },
      })
    : null;
  if (!method || (rule.zoneId && !zone)) {
    throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  }
  if (rule.channelId && !(await canSetShippingRuleChannel(tx, scope, rule.channelId, rule.enabled))) {
    throw new DomainError("SHIPPING_TARIFF_CHANNEL_UNAVAILABLE", 404);
  }
  if (!rule.enabled) return;
  await validateTariffConditions(tx, scope, rule.conditions, zone);
}

export async function validateTariffConditions(
  tx: DbTx,
  scope: Scope,
  conditions: ShippingRuleInput["conditions"],
  zone: { countries: string[] } | null,
) {
  if (conditions.postal && zone && !zone.countries.includes(conditions.postal.country))
    throw new DomainError("SHIPPING_TARIFF_POSTAL_INVALID", 409);
  for (const groupId of conditions.customerGroupIds ?? []) {
    if (!(await shippingCustomerGroupExists(tx, scope, groupId)))
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  }
  if (conditions.shippingClassIds) {
    const count = await tx.logisticsShippingClass.count({
      where: { ...tenant(scope), active: true, id: { in: conditions.shippingClassIds } },
    });
    if (count !== conditions.shippingClassIds.length)
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  }
}

async function saveRevision(
  tx: DbTx,
  scope: Scope,
  ruleId: string,
  version: number,
  input: ShippingRuleInput,
) {
  await validateReferences(tx, scope, input);
  await assertShippingCurrencies(tx, scope, [
    input.conditions.orderValue?.currency,
    input.effect.price.kind === "fixed" ? input.effect.price.currency : null,
  ]);

  const row = await tx.logisticsShippingRuleRevision.create({
    data: {
      ...ids(scope),
      ...input,
      channelId: input.channelId ?? null,
      ruleId,
      version,
      createdBy: scope.userId,
      validFrom: new Date(input.validFrom),
      validUntil: input.validUntil ? new Date(input.validUntil) : null,
      conditions: json(input.conditions),
      effect: json(input.effect),
    },
  });
  await audit(tx, scope, "logistics.tariff_rule.published", ruleId, {
    version,
    revisionId: row.id,
  });
  return ruleView(row);
}

export async function createTariffRule(
  tx: DbTx,
  scope: Scope,
  input: ShippingRuleInput,
) {
  const existing = await tx.logisticsShippingRule.findFirst({
    where: { ...tenant(scope), code: input.code },
  });
  if (existing) {
    const revision = await tx.logisticsShippingRuleRevision.findFirst({
      where: { ...tenant(scope), ruleId: existing.id, methodId: { not: null } },
      orderBy: { version: "desc" },
    });
    if (!revision) throw new DomainError("SHIPPING_TARIFF_CODE_CONFLICT", 409);
    if (revision.channelId && !(await canSetShippingRuleChannel(tx, scope, revision.channelId, false)))
      throw new DomainError("SHIPPING_TARIFF_CHANNEL_UNAVAILABLE", 404);
    const view = ruleView(revision);
    const { id: _id, revisionId: _revisionId, version, ...old } = view;
    const { channelId, ...fields } = input;
    const normalized = {
      ...fields,
      ...(channelId && { channelId }),
      validFrom: new Date(input.validFrom).toISOString(),
      validUntil: input.validUntil
        ? new Date(input.validUntil).toISOString()
        : null,
    };
    if (version === 1 && hash(old) === hash(normalized)) return view;
    throw new DomainError("SHIPPING_TARIFF_CODE_CONFLICT", 409);
  }
  const record = await tx.logisticsShippingRule.create({
    data: { ...ids(scope), code: input.code },
  });
  return saveRevision(tx, scope, record.id, 1, input);
}

export async function reviseTariffRule(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: RulePatch,
) {
  const row = await tx.logisticsShippingRuleRevision.findFirst({
    where: { ...tenant(scope), ruleId: id, methodId: { not: null } },
    orderBy: { version: "desc" },
  });
  if (!row) throw new DomainError("SHIPPING_TARIFF_RULE_NOT_FOUND", 404);
  if (row.channelId && !(await canSetShippingRuleChannel(tx, scope, row.channelId, false)))
    throw new DomainError("SHIPPING_TARIFF_CHANNEL_UNAVAILABLE", 404);
  if (row.version !== input.version)
    throw new DomainError("SHIPPING_TARIFF_VERSION_CONFLICT", 409);
  const { version, ...data } = input;
  return saveRevision(tx, scope, id, version + 1, { ...data, channelId: data.channelId === undefined ? row.channelId : data.channelId, code: row.code });
}

export async function evaluateConfiguredShippingTariffs(
  tx: DbTx,
  scope: Scope,
  context: TariffContext,
  candidates: readonly TariffCandidate[],
  at: Date,
  channelId?: string,
) {
  const [rows, { items: zones }] = await Promise.all([
    latestRules(tx, scope, at),
    listShippingZones(tx, scope),
  ]);
  const rules = rows.map(ruleView);
  return candidates.map((candidate) =>
    evaluateShippingTariff(context, candidate, rules, zones, at, channelId),
  );
}

export async function evaluateConfiguredShippingTariff(
  tx: DbTx,
  scope: Scope,
  context: TariffContext,
  candidate: TariffCandidate,
  at: Date,
) {
  return (
    await evaluateConfiguredShippingTariffs(tx, scope, context, [candidate], at)
  )[0]!;
}
