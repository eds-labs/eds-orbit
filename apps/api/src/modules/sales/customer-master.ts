import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { partnerIdentityKind } from "../../../../../packages/schemas/src/partner-profile-picker.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  customerEmployeeUserId,
  type CustomerEmployee,
} from "../../../../../packages/schemas/src/sales-customer-assignee.ts";
import { salesBusinessType } from "../../../../../packages/schemas/src/sales-customer-conditions.ts";
import { salesDeliveryDetails } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { audit, DomainError } from "../../shared.ts";
import { freezePartnerNumber } from "../../platform/modules/partner-numbering.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import {
  createPartnerIdentity,
  partnerIdentityProjection,
  partnerIdentityChoices,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import {
  currency,
  selectOfferPaymentConditions,
} from "./customer-conditions.ts";
import { SETTINGS, WRITE } from "./permissions.ts";
import { assertActiveTerritory } from "./customer-territories.ts";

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
  ...salesDeliveryDetails.partial().shape,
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
  registryCountry: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isErpCountryCode)
    .nullable()
    .optional(),
  registryAuthority: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\x00-\x1f\x7f]+$/u)
    .nullable()
    .optional(),
  groupId: z.uuid().nullable().optional(),
  territoryId: z.uuid().nullable().optional(),
  defaultCurrency: currency.nullable().optional(),
  defaultBusinessType: salesBusinessType.nullable().optional(),
  assignedEmployeeUserId: customerEmployeeUserId.nullable().optional(),
  defaultPaymentMethodId: z.uuid().nullable().optional(),
  defaultPaymentTermId: z.uuid().nullable().optional(),
};
export const customerCreate = z.union([
  z.strictObject({ ...profileFields, partnerId: z.uuid() }),
  z.strictObject({
    ...profileFields,
    partnerName: z.string().trim().min(1).max(160),
    partnerKind: partnerIdentityKind.optional(),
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
export const customerColumn = z.enum([
  "name",
  "number",
  "active",
  "groupName",
  "territoryName",
]);
export const customerPageQuery = z.strictObject({
  q: z.string().trim().max(160).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  groupId: z.uuid().optional(),
  active: z.enum(["true", "false"]).optional(),
  partnerId: z.uuid().optional(),
  sort: customerColumn.default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});

function customerRows(
  s: Scope,
  query: Pick<
    z.infer<typeof customerPageQuery>,
    "q" | "active" | "groupId" | "partnerId"
  >,
  id?: string,
) {
  return Prisma.sql`
    WITH identities AS (${partnerIdentityProjection(s)})
    SELECT c.id, c."partnerId", p.name, p.blocked, c.number, c."formattedNumber", c."legacyNumber", c."customerSince",
      c."legalForm", c.industry, c.website, c."registryNumber", c."registryCountry",
      c."registryAuthority", c."groupId",
      g.name AS "groupName", c."territoryId", t.name AS "territoryName", t.active AS "territoryActive", c.active, c.version, c."defaultCurrency", c."defaultBusinessType",
      c."defaultPaymentMethodId", c."defaultPaymentTermId", c."assignedEmployeeUserId"
    FROM "SalesCustomerProfile" c
    JOIN identities p ON p.id = c."partnerId"
    LEFT JOIN "SalesCustomerGroup" g ON g.id = c."groupId"
      AND g."workspaceId" = c."workspaceId" AND g."projectId" = c."projectId"
    LEFT JOIN "SalesTerritory" t ON t.id = c."territoryId"
      AND t."workspaceId" = c."workspaceId" AND t."projectId" = c."projectId"
    WHERE c."workspaceId" = ${s.workspaceId}::uuid AND c."projectId" = ${s.projectId}::uuid
    ${id ? Prisma.sql`AND c.id = ${id}::uuid` : Prisma.empty}
    ${query.partnerId ? Prisma.sql`AND c."partnerId" = ${query.partnerId}::uuid` : Prisma.empty}
    ${query.groupId ? Prisma.sql`AND c."groupId" = ${query.groupId}::uuid` : Prisma.empty}
    ${query.active === undefined ? Prisma.empty : Prisma.sql`AND c.active = ${query.active === "true"}`}
    ${query.q ? Prisma.sql`AND (strpos(lower(p.name), lower(${query.q})) > 0 OR c.number::text = ${query.q} OR c."formattedNumber" = upper(${query.q}) OR c."legacyNumber" = upper(${query.q}))` : Prisma.empty}
  `;
}

type CustomerProfileRow = {
  id: string;
  partnerId: string;
  name: string;
  blocked: boolean;
  number: number;
  formattedNumber: string | null;
  legacyNumber: string | null;
  customerSince: Date | null;
  legalForm: string | null;
  industry: string | null;
  website: string | null;
  registryNumber: string | null;
  registryCountry: string | null;
  registryAuthority: string | null;
  groupId: string | null;
  groupName: string | null;
  territoryId: string | null;
  territoryName: string | null;
  territoryActive: boolean | null;
  active: boolean;
  version: number;
  defaultCurrency: string | null;
  defaultBusinessType: z.infer<typeof salesBusinessType> | null;
  defaultPaymentMethodId: string | null;
  defaultPaymentTermId: string | null;
  assignedEmployeeUserId: string | null;
};

export async function customerEmployeeChoices(s: Scope) {
  const members = await moduleMembers(s, "sales");
  return members
    .filter(({ role }) => can({ role }, WRITE))
    .map(({ userId, name }) => ({ userId, name }));
}

async function validateEmployee(s: Scope, userId?: string | null) {
  if (userId === undefined) return;
  authorize(s, SETTINGS);
  if (!userId) return;
  const member = await actorScope(s.workspaceId, s.projectId, userId);
  const role = member ? effectiveRole(member, "sales") : "none";
  if (role === "none" || !can({ role }, WRITE))
    throw new DomainError("CUSTOMER_EMPLOYEE_NOT_AVAILABLE", 422);
}

async function projectAssignedEmployees(s: Scope, rows: CustomerProfileRow[]) {
  const choices = rows.some((row) => row.assignedEmployeeUserId)
    ? await customerEmployeeChoices(s)
    : [];
  const byId = new Map(choices.map((item) => [item.userId, item]));
  return rows.map(({ assignedEmployeeUserId, ...row }) => {
    const assignedEmployee: CustomerEmployee = assignedEmployeeUserId
      ? (byId.get(assignedEmployeeUserId) ?? { unavailable: true })
      : null;
    return { ...row, assignedEmployee };
  });
}

const sortSql = {
  name: Prisma.sql`lower(name)`,
  number: Prisma.sql`number`,
  active: Prisma.sql`active`,
  groupName: Prisma.sql`lower("groupName")`,
  territoryName: Prisma.sql`lower("territoryName")`,
};
export async function listCustomers(tx: DbTx, s: Scope, raw: unknown) {
  const query = customerPageQuery.parse(raw);
  const rows = customerRows(s, query);
  const direction =
    query.direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const rowsOnPage = await tx.$queryRaw<CustomerProfileRow[]>`
    SELECT * FROM (${rows}) customers ORDER BY ${sortSql[query.sort]} ${direction} NULLS LAST, id
      OFFSET ${(query.page - 1) * query.pageSize} LIMIT ${query.pageSize}
  `;
  const [count] = await tx.$queryRaw<
    { total: number }[]
  >`SELECT count(*)::int AS total FROM (${rows}) customers`;
  return {
    items: await projectAssignedEmployees(s, rowsOnPage),
    total: count?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function customerPartnerChoices(
  tx: DbTx,
  s: Scope,
  query: { q: string; partnerId?: string },
) {
  const choices = await partnerIdentityChoices(tx, s, query);
  const profiles = await tx.salesCustomerProfile.findMany({
    where: {
      ...scopeFields(s),
      partnerId: { in: choices.map(({ id }) => id) },
    },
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

export async function customerDetail(tx: DbTx, s: Scope, id: string) {
  const rows = await tx.$queryRaw<CustomerProfileRow[]>(
    customerRows(s, { q: "" }, id),
  );
  if (!rows.length) throw new DomainError("NOT_FOUND", 404);
  const [row] = await projectAssignedEmployees(s, rows);
  return row!;
}

export const customerGroupPageQuery = customerPageQuery.pick({
  page: true,
  pageSize: true,
  q: true,
  active: true,
});

export async function listCustomerGroups(tx: DbTx, s: Scope, raw: unknown) {
  const { page, pageSize, q, active } = customerGroupPageQuery.parse(raw);
  const match = { contains: q, mode: "insensitive" } as const;
  const where = {
    ...scopeFields(s),
    ...(q ? { OR: [{ code: match }, { name: match }] } : {}),
    ...(active === undefined ? {} : { active: active === "true" }),
  };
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
  const input = customerCreate.parse(raw);
  const {
    customerSince,
    legalForm,
    industry,
    website,
    registryNumber,
    registryCountry,
    registryAuthority,
    groupId,
    territoryId,
    defaultCurrency,
    defaultBusinessType,
    assignedEmployeeUserId,
    defaultPaymentMethodId,
    defaultPaymentTermId,
    deliveryTerms,
    dispatchInstructions,
  } = input;
  const data = {
    customerSince,
    legalForm,
    industry,
    website,
    registryNumber,
    registryCountry,
    registryAuthority,
    groupId,
    territoryId,
    defaultCurrency,
    defaultBusinessType,
    assignedEmployeeUserId,
    defaultPaymentMethodId,
    defaultPaymentTermId,
    deliveryTerms,
    dispatchInstructions,
  };
  await validateEmployee(s, assignedEmployeeUserId);
  if (defaultPaymentMethodId || defaultPaymentTermId)
    await selectOfferPaymentConditions(tx, s, {
      methodId: defaultPaymentMethodId ?? undefined,
      termId: defaultPaymentTermId ?? undefined,
    });
  await validateGroup(tx, s, input.groupId);
  await assertActiveTerritory(tx, s, input.territoryId);
  const partner =
    "partnerId" in input
      ? await requirePartnerIdentity(tx, s, input.partnerId)
      : await createPartnerIdentity(
          tx,
          s,
          input.partnerName,
          input.confirmDistinct === true,
          input.partnerKind,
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
    select: { lastNumber: true, formatPrefix: true, formatWidth: true },
  });
  const result = await tx.salesCustomerProfile.create({
    data: {
      ...ids(s),
      ...data,
      partnerId: partner.id,
      number: counter.lastNumber,
      formattedNumber: freezePartnerNumber(counter.lastNumber, counter),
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
      territoryId: true,
      defaultPaymentMethodId: true,
      defaultPaymentTermId: true,
    },
  });
  if (!existing) throw new DomainError("NOT_FOUND", 404);
  if (existing.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  await validateEmployee(s, data.assignedEmployeeUserId);
  if (data.groupId !== existing.groupId)
    await validateGroup(tx, s, data.groupId);
  if (
    data.territoryId !== undefined &&
    data.territoryId !== existing.territoryId
  ) {
    await assertActiveTerritory(tx, s, data.territoryId);
  }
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
