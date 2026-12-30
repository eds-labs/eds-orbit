import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  publishedShippingRule,
  shippingProfileDraft,
  shippingProfileRevision,
  shippingProfileView,
  type ShippingProfileAssignment,
  type ShippingProfilePurpose,
  type shippingProfileCreate,
  type shippingProfileEdit,
  type shippingProfilePublish,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import { shippingZoneView } from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  canReadShipmentCommerce,
  canSetShippingRuleChannel,
} from "../commerce/contract.ts";
import { isCurrency, parseAmount, readFinanceSettings } from "../finance/contract.ts";
import { assertProfileRuleConflicts } from "./profile-rule-conflicts.ts";
import { validateTariffConditions } from "./tariff-catalog.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const revisionList = z.array(shippingProfileRevision.strip());

async function profile(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.logisticsShippingProfile.findFirst({
    where: { ...tenant(scope), id },
  });
  if (!row) throw new DomainError("SHIPPING_PROFILE_NOT_FOUND", 404);
  return shippingProfileView.strip().parse(row);
}

export async function listShippingProfiles(tx: DbTx, scope: Scope) {
  const [profiles, bindings, allowedChannels, finance] = await Promise.all([
    tx.logisticsShippingProfile.findMany({
      where: tenant(scope),
      orderBy: { code: "asc" },
    }),
    tx.logisticsShippingProfileBinding.findMany({
      where: tenant(scope),
      orderBy: [{ methodId: "asc" }, { purpose: "asc" }, { channelId: "asc" }],
      select: {
        methodId: true,
        profileId: true,
        channelId: true,
        purpose: true,
      },
    }),
    canReadShipmentCommerce(tx, scope),
    readFinanceSettings(tx, scope),
  ]);
  return {
    items: profiles.map((row) => shippingProfileView.strip().parse(row)),
    bindings: bindings.filter(({ channelId }) => !channelId || allowedChannels),
    currencies: finance.settings.currencies,
  };
}

export async function getShippingProfile(tx: DbTx, scope: Scope, id: string) {
  const item = await profile(tx, scope, id);
  const rows = await tx.logisticsShippingProfileRevision.findMany({
    where: { ...tenant(scope), profileId: id },
    orderBy: { validFrom: "desc" },
  });
  return { item, revisions: revisionList.parse(rows.map(revisionDates)) };
}

function revisionDates<T extends { validFrom: Date; validUntil: Date | null }>(
  row: T,
) {
  return {
    ...row,
    validFrom: row.validFrom.toISOString(),
    validUntil: row.validUntil?.toISOString() ?? null,
  };
}

export async function createShippingProfile(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof shippingProfileCreate>,
) {
  const result = await tx.logisticsShippingProfile.createMany({
    data: { ...ids(scope), ...input, draft: json(input.draft) },
    skipDuplicates: true,
  });
  const row = await tx.logisticsShippingProfile.findFirstOrThrow({
    where: { ...tenant(scope), code: input.code },
  });
  const view = shippingProfileView.strip().parse(row);
  if (!result.count) {
    if (
      view.version !== 1 ||
      view.purpose !== input.purpose ||
      hash(view.draft) !== hash(input.draft)
    )
      throw new DomainError("SHIPPING_PROFILE_CODE_CONFLICT", 409);
    return view;
  }
  await audit(tx, scope, "logistics.shipping_profile.created", row.id, {
    version: 1,
  });
  return view;
}

export async function editShippingProfile(
  tx: DbTx,
  scope: Scope,
  id: string,
  { version, draft }: z.infer<typeof shippingProfileEdit>,
) {
  await claimDraft(tx, scope, id, version, draft);
  return profile(tx, scope, id);
}

async function claimDraft(
  tx: DbTx,
  scope: Scope,
  id: string,
  version: number,
  draft?: z.infer<typeof shippingProfileDraft>,
) {
  const { count } = await tx.logisticsShippingProfile.updateMany({
    where: { ...tenant(scope), id, version },
    data: { version: { increment: 1 }, ...(draft && { draft: json(draft) }) },
  });
  if (!count) {
    await profile(tx, scope, id);
    throw new DomainError("SHIPPING_PROFILE_VERSION_CONFLICT", 409);
  }
  if (draft)
    await audit(tx, scope, "logistics.shipping_profile.draft_saved", id, {
      version: version + 1,
    });
}

async function validatePublication(
  tx: DbTx,
  scope: Scope,
  draft: z.infer<typeof shippingProfileDraft>,
) {
  const rules = draft.rules.filter(({ enabled }) => enabled);
  if (!rules.length) throw new DomainError("SHIPPING_PROFILE_EMPTY", 409);
  const zoneIds = [
    ...new Set(rules.flatMap(({ zoneId }) => (zoneId ? [zoneId] : []))),
  ];
  const zones = await tx.logisticsShippingZone.findMany({
    where: { ...tenant(scope), active: true, id: { in: zoneIds } },
  });
  if (zones.length !== zoneIds.length)
    throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  const { settings } = await readFinanceSettings(tx, scope);
  for (const { conditions, effect, zoneId } of rules) {
    if (
      conditions.customerId &&
      !(await tx.salesCustomerProfile.findFirst({
        where: { ...tenant(scope), id: conditions.customerId, active: true },
        select: { id: true },
      }))
    )
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
    await validateTariffConditions(
      tx,
      scope,
      conditions,
      zones.find(({ id }) => id === zoneId) ?? null,
    );
    const currencies = [
      ...("currency" in effect ? [effect.currency] : []),
      ...(conditions.orderValue ? [conditions.orderValue.currency] : []),
    ];
    if (
      currencies.some(
        (currency) =>
          !isCurrency(currency) || !settings.currencies.includes(currency),
      )
    )
      throw new DomainError("SHIPPING_TARIFF_CURRENCY_UNAVAILABLE", 409);
    if ("amount" in effect) parseAmount(effect.amount, effect.currency);
    if (conditions.orderValue) {
      const { min, max, currency } = conditions.orderValue;
      if (min) parseAmount(min, currency);
      if (max) parseAmount(max, currency);
    }
  }
  const snapshots = zones.map((zone) => shippingZoneView.strip().parse(zone));
  assertProfileRuleConflicts(rules, snapshots);
  return snapshots;
}

export async function publishShippingProfile(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof shippingProfilePublish>,
) {
  const now = new Date();
  const validFrom = input.validFrom ? new Date(input.validFrom) : now;
  const validUntil = input.validUntil ? new Date(input.validUntil) : null;
  if (
    (input.validFrom && validFrom < now) ||
    (validUntil && validUntil <= validFrom)
  )
    throw new DomainError("SHIPPING_PROFILE_PERIOD_INVALID", 409);

  // The draft version update serializes publications of this profile.
  await claimDraft(tx, scope, id, input.version);
  const { draft, version } = await profile(tx, scope, id);
  const zones = input.enabled
    ? await validatePublication(tx, scope, draft)
    : [];
  if (
    await tx.logisticsShippingProfileRevision.findFirst({
      where: { ...tenant(scope), profileId: id, validFrom },
      select: { id: true },
    })
  )
    throw new DomainError("SHIPPING_PROFILE_PERIOD_CONFLICT", 409);

  const release = await tx.logisticsShippingProfileRevision.create({
    data: {
      ...ids(scope),
      profileId: id,
      version,
      validFrom,
      validUntil,
      name: draft.name,
      basis: draft.basis,
      enabled: input.enabled,
      zones: json(zones),
      createdBy: scope.userId,
    },
  });
  if (input.enabled) {
    for (const rule of draft.rules.filter(({ enabled }) => enabled)) {
      // The catalog's rule code is unique across legacy and profile rules.
      const code =
        "P-" +
        hash({ profileId: id, code: rule.code }).slice(0, 32).toUpperCase();
      let record = await tx.logisticsShippingRule.findFirst({
        where: { ...tenant(scope), code },
      });
      if (!record) {
        record = await tx.logisticsShippingRule.create({
          data: { ...ids(scope), code },
        });
      } else if (
        !(await tx.logisticsShippingRuleRevision.findFirst({
          where: { ...tenant(scope), ruleId: record.id, profileId: id },
          select: { id: true },
        }))
      ) {
        throw new DomainError("SHIPPING_TARIFF_CODE_CONFLICT", 409);
      }
      await tx.logisticsShippingRuleRevision.create({
        data: {
          ...ids(scope),
          profileId: id,
          profileRevisionId: release.id,
          ruleId: record.id,
          code,
          version,
          name: rule.name,
          priority: rule.priority,
          zoneId: rule.zoneId,
          validFrom,
          validUntil,
          conditions: json(rule.conditions),
          effect: json(rule.effect),
          createdBy: scope.userId,
        },
      });
    }
  }
  await audit(tx, scope, "logistics.shipping_profile.published", id, {
    revisionId: release.id,
    version,
    validFrom: validFrom.toISOString(),
    enabled: input.enabled,
  });
  return shippingProfileRevision.strip().parse(revisionDates(release));
}

export async function assignShippingProfile(
  tx: DbTx,
  scope: Scope,
  input: ShippingProfileAssignment,
) {
  const { methodId, channelId, profileId, purpose } = input;
  if (
    !(await tx.logisticsShippingMethod.findFirst({
      where: { ...tenant(scope), id: methodId },
      select: { id: true },
    }))
  )
    throw new DomainError("SHIPPING_METHOD_UNAVAILABLE", 404);
  if (
    channelId &&
    !(await canSetShippingRuleChannel(tx, scope, channelId, Boolean(profileId)))
  )
    throw new DomainError("SHIPPING_TARIFF_CHANNEL_UNAVAILABLE", 404);
  if (profileId) {
    if ((await profile(tx, scope, profileId)).purpose !== purpose)
      throw new DomainError("SHIPPING_PROFILE_PURPOSE_MISMATCH", 409);
    await tx.$executeRaw`
      INSERT INTO "LogisticsShippingProfileBinding"
        (id, "workspaceId", "projectId", "methodId", "channelId", "profileId", purpose)
      VALUES (gen_random_uuid(), ${scope.workspaceId}::uuid, ${scope.projectId}::uuid, ${methodId}::uuid,
        ${channelId}::uuid, ${profileId}::uuid, ${purpose})
      ON CONFLICT ON CONSTRAINT logistics_shipping_profile_binding_key
      DO UPDATE SET "profileId" = EXCLUDED."profileId"
    `;
  } else {
    await tx.logisticsShippingProfileBinding.deleteMany({
      where: { ...tenant(scope), methodId, channelId, purpose },
    });
  }
  await audit(
    tx,
    scope,
    "logistics.shipping_profile.assignment_changed",
    methodId,
    {
      channelId,
      purpose,
      profileId,
    },
  );
  return input;
}

export async function resolveShippingProfile(
  tx: DbTx,
  scope: Scope,
  methodId: string,
  purpose: ShippingProfilePurpose,
  channelId: string | null,
  at: Date,
) {
  const assignments = await tx.logisticsShippingProfileBinding.findMany({
    where: {
      ...tenant(scope),
      methodId,
      purpose,
      OR: [{ channelId: null }, ...(channelId ? [{ channelId }] : [])],
    },
  });
  const binding =
    assignments.find((item) => item.channelId === channelId) ??
    assignments.find((item) => item.channelId === null);
  if (!binding) return null;
  const raw = await tx.logisticsShippingProfileRevision.findFirst({
    where: {
      ...tenant(scope),
      profileId: binding.profileId,
      validFrom: { lte: at },
    },
    orderBy: { validFrom: "desc" },
  });
  const available = raw?.enabled && (!raw.validUntil || at < raw.validUntil);
  if (!raw || !available) return { binding, revision: null } as const;
  const revision = shippingProfileRevision.strip().parse(revisionDates(raw));
  const rows = await tx.logisticsShippingRuleRevision.findMany({
    where: {
      ...tenant(scope),
      profileId: binding.profileId,
      profileRevisionId: revision.id,
    },
    orderBy: [{ priority: "desc" }, { id: "asc" }],
  });
  return {
    binding,
    revision,
    rules: z.array(publishedShippingRule.strip()).parse(rows),
  } as const;
}
