import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  createPartnerIdentity,
  partnerIdentityProjection,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import {
  currency,
  selectOfferPaymentConditions,
} from "./customer-conditions.ts";

const version = z.number().int().positive();
const optionalText = (limit: number) =>
  z.string().trim().min(1).max(limit).nullable().optional();
const scopeFields = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const groupFields = {
  id: true,
  code: true,
  name: true,
  description: true,
  active: true,
  version: true,
} as const;

const profileFields = {
  customerSince: z.iso
    .date()
    .transform((value) => new Date(value + "T00:00:00.000Z"))
    .nullable()
    .optional(),
  legalForm: optionalText(80),
  industry: optionalText(100),
  website: z
    .url({ protocol: /^https?$/ })
    .max(400)
    .nullable()
    .optional(),
  registryNumber: optionalText(100),
  groupId: z.uuid().nullable().optional(),
  defaultCurrency: currency.nullable().optional(),
  defaultPaymentMethodId: z.uuid().nullable().optional(),
  defaultPaymentTermId: z.uuid().nullable().optional(),
};
const addProfile = z.union([
  z.strictObject({ ...profileFields, partnerId: z.uuid() }),
  z.strictObject({
    ...profileFields,
    partnerName: z.string().trim().min(1).max(160),
    confirmDistinct: z.boolean().optional(),
  }),
]);
const patchProfile = z.strictObject({
  ...profileFields,
  version,
  active: z.boolean().optional(),
});
const addGroup = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/),
  name: z.string().trim().min(1).max(100),
  description: optionalText(300),
});
const patchGroup = addGroup
  .omit({ code: true })
  .partial()
  .extend({ version, active: z.boolean().optional() });
const pageQuery = z.strictObject({
  q: z.string().trim().max(160).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  groupId: z.uuid().optional(),
  active: z.enum(["true", "false"]).optional(),
  sort: z.enum(["name", "number", "active"]).default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});

function customerRows(
  s: Scope,
  query: Pick<z.infer<typeof pageQuery>, "q" | "active" | "groupId">,
  id?: string,
) {
  return Prisma.sql`
    WITH identities AS (${partnerIdentityProjection(s)})
    SELECT c.id, c."partnerId", p.name, c.number, c."customerSince",
      c."legalForm", c.industry, c.website, c."registryNumber", c."groupId",
      g.name AS "groupName", c.active, c.version, c."defaultCurrency",
      c."defaultPaymentMethodId", c."defaultPaymentTermId"
    FROM "SalesCustomerProfile" c
    JOIN identities p ON p.id = c."partnerId"
    LEFT JOIN "SalesCustomerGroup" g ON g.id = c."groupId"
      AND g."workspaceId" = c."workspaceId" AND g."projectId" = c."projectId"
    WHERE c."workspaceId" = ${s.workspaceId}::uuid AND c."projectId" = ${s.projectId}::uuid
    ${id ? Prisma.sql`AND c.id = ${id}::uuid` : Prisma.empty}
    ${query.groupId ? Prisma.sql`AND c."groupId" = ${query.groupId}::uuid` : Prisma.empty}
    ${query.active === undefined ? Prisma.empty : Prisma.sql`AND c.active = ${query.active === "true"}`}
    ${query.q ? Prisma.sql`AND (strpos(lower(p.name), lower(${query.q})) > 0 OR c.number::text = ${query.q})` : Prisma.empty}
  `;
}

const sortSql = {
  name: Prisma.sql`lower(name)`,
  number: Prisma.sql`number`,
  active: Prisma.sql`active`,
};
export async function listCustomers(tx: DbTx, s: Scope, raw: unknown) {
  const query = pageQuery.parse(raw);
  const rows = customerRows(s, query);
  const direction =
    query.direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const items = await tx.$queryRaw`
    SELECT * FROM (${rows}) customers ORDER BY ${sortSql[query.sort]} ${direction}, id
      OFFSET ${(query.page - 1) * query.pageSize} LIMIT ${query.pageSize}
  `;
  const [count] = await tx.$queryRaw<
    { total: number }[]
  >`SELECT count(*)::int AS total FROM (${rows}) customers`;
  return {
    items,
    total: count?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function customerDetail(tx: DbTx, s: Scope, id: string) {
  const [row] = await tx.$queryRaw<unknown[]>(customerRows(s, { q: "" }, id));
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function listCustomerGroups(tx: DbTx, s: Scope, raw: unknown) {
  const { page, pageSize } = pageQuery
    .pick({ page: true, pageSize: true })
    .parse(raw);
  const where = scopeFields(s);
  const [items, total] = await Promise.all([
    tx.salesCustomerGroup.findMany({
      where,
      select: groupFields,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.salesCustomerGroup.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

async function validateGroup(tx: DbTx, s: Scope, id?: string | null) {
  if (
    id &&
    !(await tx.salesCustomerGroup.findFirst({
      where: { ...scopeFields(s), id, active: true },
      select: { id: true },
    }))
  )
    throw new DomainError("CUSTOMER_GROUP_NOT_AVAILABLE", 422);
}

export async function createCustomer(tx: DbTx, s: Scope, raw: unknown) {
  const input = addProfile.parse(raw);
  const {
    customerSince,
    legalForm,
    industry,
    website,
    registryNumber,
    groupId,
    defaultCurrency,
    defaultPaymentMethodId,
    defaultPaymentTermId,
  } = input;
  const data = {
    customerSince,
    legalForm,
    industry,
    website,
    registryNumber,
    groupId,
    defaultCurrency,
    defaultPaymentMethodId,
    defaultPaymentTermId,
  };
  if (defaultPaymentMethodId || defaultPaymentTermId)
    await selectOfferPaymentConditions(tx, s, {
      methodId: defaultPaymentMethodId ?? undefined,
      termId: defaultPaymentTermId ?? undefined,
    });
  await validateGroup(tx, s, input.groupId);
  const partner =
    "partnerId" in input
      ? await requirePartnerIdentity(tx, s, input.partnerId)
      : await createPartnerIdentity(
          tx,
          s,
          input.partnerName,
          input.confirmDistinct === true,
        );
  if (
    await tx.salesCustomerProfile.findFirst({
      where: { ...scopeFields(s), partnerId: partner.id },
      select: { id: true },
    })
  )
    throw new DomainError("CUSTOMER_PROFILE_EXISTS", 409);
  const counter = await tx.salesCustomerNumber.upsert({
    where: { projectId: s.projectId },
    create: { ...scopeFields(s), lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  const result = await tx.salesCustomerProfile.create({
    data: {
      ...ids(s),
      ...data,
      partnerId: partner.id,
      number: counter.lastNumber,
    },
    select: { id: true },
  });
  await audit(tx, s, "sales.customer_profile.created", result.id, {
    partnerId: partner.id,
  });
  return customerDetail(tx, s, result.id);
}

export async function updateCustomer(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { version, ...data } = patchProfile.parse(raw);
  const where = { ...scopeFields(s), id };
  const existing = await tx.salesCustomerProfile.findFirst({
    where,
    select: {
      version: true,
      groupId: true,
      defaultPaymentMethodId: true,
      defaultPaymentTermId: true,
    },
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (existing.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (data.groupId !== existing.groupId)
    await validateGroup(tx, s, data.groupId);
  const methodId =
    data.defaultPaymentMethodId !== existing.defaultPaymentMethodId
      ? (data.defaultPaymentMethodId ?? undefined)
      : undefined;
  const termId =
    data.defaultPaymentTermId !== existing.defaultPaymentTermId
      ? (data.defaultPaymentTermId ?? undefined)
      : undefined;
  if (methodId || termId)
    await selectOfferPaymentConditions(tx, s, { methodId, termId });
  const updated = await tx.salesCustomerProfile.updateMany({
    where: { ...where, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, s, "sales.customer_profile.updated", id, {
    fields: Object.keys(data),
  });
  return customerDetail(tx, s, id);
}

export async function createCustomerGroup(tx: DbTx, s: Scope, raw: unknown) {
  const data = addGroup.parse(raw);
  if (
    await tx.salesCustomerGroup.findFirst({
      where: { ...scopeFields(s), code: data.code },
      select: { id: true },
    })
  )
    throw new DomainError("CUSTOMER_GROUP_CODE_CONFLICT", 409);
  const row = await tx.salesCustomerGroup.create({
    data: { ...ids(s), ...data },
    select: groupFields,
  });
  await audit(tx, s, "sales.customer_group.created", row.id, {});
  return row;
}

export async function updateCustomerGroup(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { version, ...data } = patchGroup.parse(raw);
  const where = { ...scopeFields(s), id };
  if (!(await tx.salesCustomerGroup.findFirst({ where, select: { id: true } })))
    throw new DomainError("NOT_FOUND", 404);
  const updated = await tx.salesCustomerGroup.updateMany({
    where: { ...where, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, s, "sales.customer_group.updated", id, {
    fields: Object.keys(data),
  });
  return tx.salesCustomerGroup.findFirstOrThrow({ where, select: groupFields });
}

export const salesCustomerPartnerExtension = {
  async assertUnreferenced(tx: DbTx, s: Scope, partnerId: string) {
    if (
      await tx.salesCustomerProfile.findFirst({
        where: { ...scopeFields(s), partnerId },
        select: { id: true },
      })
    )
      throw new DomainError("PARTNER_MASTER_IN_USE", 409);
  },
};
