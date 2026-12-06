import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { freezePartnerNumber } from "../../platform/modules/partner-numbering.ts";
import type { BusinessPartnerExtension } from "../../platform/modules/business-partner-extension.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  createPartnerIdentity,
  partnerIdentityProjection,
  partnerIdentityChoices,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import {
  listOfferPaymentConditionOptions,
  resolvePaymentCondition,
} from "../finance/contract.ts";
import type * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
import type { supplierPaymentTermOptionsQuery } from "../../../../../packages/schemas/src/purchasing-payment-terms.ts";
import { knownCurrency } from "./prices.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const groupFields = {
  id: true,
  code: true,
  name: true,
  active: true,
  version: true,
} as const;

function found<T>(row: T | null | undefined): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

const sorts = {
  name: Prisma.sql`lower(name)`,
  number: Prisma.sql`number`,
  groupName: Prisma.sql`lower("groupName")`,
  active: Prisma.sql`active`,
  ownCustomerNumber: Prisma.sql`lower("ownCustomerNumber")`,
};

function supplierProjection(s: Scope) {
  return Prisma.sql`
    SELECT s.id, s."partnerId", p.name, p.blocked, s.number, s."formattedNumber", s."legacyNumber", s."groupId", g.name AS "groupName",
      s."ownCustomerNumber", s."legalForm", s.website, s."defaultLeadTimeDays",
      s."defaultPurchaseCurrency", s."defaultPaymentTermId", s."defaultPaymentMethodId",
      s.active, s.version
    FROM "PurchasingSupplier" s
    JOIN (${partnerIdentityProjection(s)}) p ON p.id = s."partnerId"
    LEFT JOIN "PurchasingSupplierGroup" g
      ON (g."workspaceId", g."projectId", g.id) = (s."workspaceId", s."projectId", s."groupId")
    WHERE s."workspaceId" = ${s.workspaceId}::uuid AND s."projectId" = ${s.projectId}::uuid
  `;
}

export async function listSuppliers(
  tx: DbTx,
  s: Scope,
  query: z.output<typeof schemas.supplierQuery>,
) {
  const { q, partnerId, groupId, state, sort, direction, page, pageSize } =
    query;
  const order = Prisma.sql`${sorts[sort]} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, id ASC`;
  const [result] = await tx.$queryRaw<
    { items: schemas.Supplier[]; total: number }[]
  >`
    WITH matching AS (
      ${supplierProjection(s)}
      ${partnerId ? Prisma.sql`AND s."partnerId" = ${partnerId}::uuid` : Prisma.empty}
      ${groupId ? Prisma.sql`AND s."groupId" = ${groupId}::uuid` : Prisma.empty}
      ${state ? Prisma.sql`AND s.active = ${state === "active"}` : Prisma.empty}
      ${
        q
          ? Prisma.sql`AND (
        strpos(lower(p.name), lower(${q})) > 0
        OR strpos(s.number::text, ${q}) > 0
        OR s."formattedNumber" = upper(${q})
        OR s."legacyNumber" = upper(${q})
        OR strpos(lower(s."ownCustomerNumber"), lower(${q})) > 0
      )`
          : Prisma.empty
      }
    ),
    paged AS (SELECT * FROM matching ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize})
    SELECT coalesce((SELECT jsonb_agg(to_jsonb(paged) ORDER BY ${order}) FROM paged), '[]'::jsonb) AS items,
      (SELECT count(*)::int FROM matching) AS total
  `;
  return { ...result!, page, pageSize };
}

export async function supplierPartnerChoices(
  tx: DbTx,
  s: Scope,
  query: { q: string; partnerId?: string },
) {
  const choices = await partnerIdentityChoices(tx, s, query);
  const profiles = await tx.purchasingSupplier.findMany({
    where: { ...scopeWhere(s), partnerId: { in: choices.map(({ id }) => id) } },
    select: {
      partnerId: true,
      id: true,
      number: true,
      formattedNumber: true,
      legacyNumber: true,
      active: true,
    },
  });
  const byPartner = new Map(
    profiles.map(({ partnerId, ...profile }) => [partnerId, profile]),
  );
  return {
    items: choices.map((choice) => ({
      ...choice,
      profile: byPartner.get(choice.id) ?? null,
    })),
  };
}

export async function supplierDetails(tx: DbTx, s: Scope, id: string) {
  const [row] = await tx.$queryRaw<
    schemas.Supplier[]
  >`${supplierProjection(s)} AND s.id = ${id}::uuid`;
  return found(row);
}

export async function supplierPaymentTermOptions(
  tx: DbTx,
  s: Scope,
  id: string,
  { q, currentId, on }: z.output<typeof supplierPaymentTermOptionsQuery>,
) {
  const { defaultPaymentTermId } = await supplierDetails(tx, s, id);
  return {
    defaultPaymentTermId,
    payment: await listOfferPaymentConditionOptions(tx, s, {
      kind: "term",
      q,
      currentId: currentId ?? defaultPaymentTermId ?? undefined,
      on,
    }),
  };
}

export async function supplierPaymentMethodOptions(
  tx: DbTx,
  s: Scope,
  id: string,
  { q, currentId, on }: z.output<typeof supplierPaymentTermOptionsQuery>,
) {
  const { defaultPaymentMethodId } = await supplierDetails(tx, s, id);
  return {
    defaultPaymentMethodId,
    payment: await listOfferPaymentConditionOptions(tx, s, {
      kind: "method",
      q,
      currentId: currentId ?? defaultPaymentMethodId ?? undefined,
      on,
    }),
  };
}

async function assertAssignablePaymentCondition(
  tx: DbTx,
  s: Scope,
  id: string,
  kind: "term" | "method",
) {
  await resolvePaymentCondition(tx, s, {
    id,
    kind,
    on: new Date().toISOString().slice(0, 10),
  });
}

async function assertAssignableGroup(
  tx: DbTx,
  s: Scope,
  groupId?: string | null,
) {
  if (!groupId) return;
  const current = found(
    await tx.purchasingSupplierGroup.findFirst({
      where: { ...scopeWhere(s), id: groupId },
      select: { active: true },
    }),
  );
  if (!current.active) throw new DomainError("SUPPLIER_GROUP_ARCHIVED", 409);
}

export async function registerSupplier(
  tx: DbTx,
  s: Scope,
  input: z.output<typeof schemas.createSupplier>,
) {
  const {
    groupId,
    ownCustomerNumber,
    legalForm,
    website,
    defaultLeadTimeDays,
    defaultPurchaseCurrency,
    defaultPaymentTermId,
    defaultPaymentMethodId,
  } = input;
  if (defaultPurchaseCurrency) knownCurrency(defaultPurchaseCurrency);
  if (defaultPaymentTermId)
    await assertAssignablePaymentCondition(tx, s, defaultPaymentTermId, "term");
  if (defaultPaymentMethodId)
    await assertAssignablePaymentCondition(
      tx,
      s,
      defaultPaymentMethodId,
      "method",
    );
  const { id: partnerId } =
    "partnerId" in input
      ? await requirePartnerIdentity(tx, s, input.partnerId)
      : await createPartnerIdentity(
          tx,
          s,
          input.partnerName,
          input.confirmDistinct ?? false,
          input.partnerKind,
        );
  if (
    await tx.purchasingSupplier.findFirst({
      where: { ...scopeWhere(s), partnerId },
      select: { id: true },
    })
  )
    throw new DomainError("SUPPLIER_ALREADY_REGISTERED", 409);
  await assertAssignableGroup(tx, s, groupId);
  const scope = scopeWhere(s);
  const counter = await tx.purchasingSupplierNumber.upsert({
    where: { projectId: scope.projectId },
    create: { ...scope, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true, formatPrefix: true, formatWidth: true },
  });
  const id = randomUUID();
  await tx.purchasingSupplier.create({
    data: {
      id,
      ...scope,
      partnerId,
      number: counter.lastNumber,
      formattedNumber: freezePartnerNumber(counter.lastNumber, counter),
      groupId,
      ownCustomerNumber,
      legalForm,
      website,
      defaultLeadTimeDays,
      defaultPurchaseCurrency,
      defaultPaymentTermId,
      defaultPaymentMethodId,
    },
  });
  await audit(tx, s, "purchasing.supplier.created", id, { partnerId });
  return supplierDetails(tx, s, id);
}

export async function updateSupplier(
  tx: DbTx,
  s: Scope,
  id: string,
  input: z.output<typeof schemas.patchSupplier>,
) {
  const current = await supplierDetails(tx, s, id);
  const { version, ...changes } = input;
  if (current.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (changes.defaultPurchaseCurrency)
    knownCurrency(changes.defaultPurchaseCurrency);
  if (
    changes.defaultPaymentTermId &&
    changes.defaultPaymentTermId !== current.defaultPaymentTermId
  )
    await assertAssignablePaymentCondition(
      tx,
      s,
      changes.defaultPaymentTermId,
      "term",
    );
  if (
    changes.defaultPaymentMethodId &&
    changes.defaultPaymentMethodId !== current.defaultPaymentMethodId
  )
    await assertAssignablePaymentCondition(
      tx,
      s,
      changes.defaultPaymentMethodId,
      "method",
    );
  if (changes.groupId !== current.groupId)
    await assertAssignableGroup(tx, s, changes.groupId);
  const result = await tx.purchasingSupplier.updateMany({
    where: { ...scopeWhere(s), id, version },
    data: { ...changes, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  if (changes.active === false && current.active) {
    await tx.purchasingSupplierSource.updateMany({
      where: { ...scopeWhere(s), supplierId: id, preferred: true },
      data: { preferred: false, version: { increment: 1 } },
    });
  }
  await audit(tx, s, "purchasing.supplier.updated", id, {
    fields: Object.keys(changes),
  });
  return supplierDetails(tx, s, id);
}

export async function listGroups(
  tx: DbTx,
  s: Scope,
  query: z.output<typeof schemas.groupQuery>,
) {
  const { page, pageSize } = query;
  const where = scopeWhere(s);
  const items = await tx.purchasingSupplierGroup.findMany({
    where,
    select: groupFields,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return {
    items,
    total: await tx.purchasingSupplierGroup.count({ where }),
    page,
    pageSize,
  };
}

export async function registerGroup(
  tx: DbTx,
  s: Scope,
  input: z.output<typeof schemas.createGroup>,
) {
  const scope = scopeWhere(s);
  if (
    await tx.purchasingSupplierGroup.findFirst({
      where: { ...scope, code: input.code },
      select: { id: true },
    })
  )
    throw new DomainError("SUPPLIER_GROUP_CODE_CONFLICT", 409);
  const result = await tx.purchasingSupplierGroup.create({
    data: { ...scope, ...input, id: randomUUID() },
    select: groupFields,
  });
  await audit(tx, s, "purchasing.supplier_group.created", result.id, {});
  return result;
}

export async function updateGroup(
  tx: DbTx,
  s: Scope,
  id: string,
  input: z.output<typeof schemas.patchGroup>,
) {
  const where = { ...scopeWhere(s), id };
  found(
    await tx.purchasingSupplierGroup.findFirst({ where, select: { id: true } }),
  );
  const { version, ...changes } = input;
  const result = await tx.purchasingSupplierGroup.updateMany({
    where: { ...where, version },
    data: { ...changes, version: { increment: 1 } },
  });
  if (result.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, s, "purchasing.supplier_group.updated", id, {
    fields: Object.keys(changes),
  });
  return found(
    await tx.purchasingSupplierGroup.findFirst({ where, select: groupFields }),
  );
}

export const purchasingPartnerExtension: BusinessPartnerExtension = {
  async assertUnreferenced(tx, scope, id) {
    if (
      await tx.purchasingSupplier.findFirst({
        where: { ...scopeWhere(scope), partnerId: id },
        select: { id: true },
      })
    )
      throw new DomainError("PARTNER_IN_USE", 409);
  },
};
