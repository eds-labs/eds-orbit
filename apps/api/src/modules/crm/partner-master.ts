import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { normalizeCounterpartyName } from "./counterparties.ts";
import { createPartnerIdentity } from "./contract.ts";

const version = z.number().int().positive();
const optionalText = (limit: number) =>
  z.string().trim().min(1).max(limit).nullable().optional();
const name = z.string().trim().min(1).max(160);
const partnerKind = z.enum(["business", "person"]);
const audience = "crm";

const addressFields = z.strictObject({
  kind: z.enum([
    "main",
    "business",
    "billing",
    "shipping",
    "postal",
    "registered",
    "ordering",
    "returns",
  ]),
  label: optionalText(80),
  street: z.string().trim().min(1).max(160),
  houseNumber: optionalText(32),
  extra: optionalText(160),
  postalCode: z.string().trim().max(40),
  city: z.string().trim().min(1).max(120),
  region: optionalText(120),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  isDefault: z.boolean(),
});

const contactFields = z.strictObject({
  kind: z.enum([
    "general",
    "contact",
    "sales",
    "purchasing",
    "accounting",
    "inside_sales",
    "support",
  ]),
  name: optionalText(160),
  salutation: optionalText(40),
  title: optionalText(60),
  firstName: optionalText(80),
  lastName: optionalText(100),
  department: optionalText(100),
  jobTitle: optionalText(100),
  email: z.email().max(254).nullable().optional(),
  phone: optionalText(50),
  mobile: optionalText(50),
  preferred: z.boolean(),
  preferredChannel: z.enum(["email", "phone", "mobile"]).nullable().optional(),
});

const contactValue = contactFields
  .refine(
    (value) =>
      Boolean(
        value.name ||
        value.firstName ||
        value.lastName ||
        value.email ||
        value.phone ||
        value.mobile,
      ),
    "Contact identity required",
  )
  .refine(
    (value) =>
      !value.preferredChannel || Boolean(value[value.preferredChannel]),
    "Preferred channel requires matching contact data",
  );

const masterChange = z.discriminatedUnion("operation", [
  z
    .strictObject({
      version,
      operation: z.literal("update_identity"),
      name: name.optional(),
      kind: partnerKind.optional(),
      blocked: z.boolean().optional(),
      confirmDistinct: z.boolean().optional(),
    })
    .refine(
      (value) =>
        value.name !== undefined ||
        value.kind !== undefined ||
        value.blocked !== undefined,
      "No identity changes",
    ),
  z.strictObject({
    version,
    operation: z.literal("save_address"),
    id: z.uuid().optional(),
    address: addressFields,
  }),
  z.strictObject({
    version,
    operation: z.literal("remove_address"),
    id: z.uuid(),
  }),
  z.strictObject({
    version,
    operation: z.literal("save_contact"),
    id: z.uuid().optional(),
    contact: contactFields,
  }),
  z.strictObject({
    version,
    operation: z.literal("remove_contact"),
    id: z.uuid(),
  }),
]);

export const partnerSort = z.enum([
  "name",
  "kind",
  "roles",
  "blockedAt",
  "updatedAt",
]);
const listQuery = z.strictObject({
  q: z.string().trim().max(160).default(""),
  role: z.enum(["customer", "supplier", "multiple"]).optional(),
  status: z.enum(["active", "blocked"]).optional(),
  sort: partnerSort.default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const scopeFields = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const partnerFields = {
  id: true,
  name: true,
  kind: true,
  roles: true,
  blockedAt: true,
  version: true,
  updatedAt: true,
} as const;
const addressSelect = {
  id: true,
  kind: true,
  label: true,
  street: true,
  houseNumber: true,
  extra: true,
  postalCode: true,
  city: true,
  region: true,
  countryCode: true,
  isDefault: true,
} as const;
const contactSelect = {
  id: true,
  kind: true,
  name: true,
  salutation: true,
  title: true,
  firstName: true,
  lastName: true,
  department: true,
  jobTitle: true,
  email: true,
  phone: true,
  mobile: true,
  preferred: true,
  preferredChannel: true,
} as const;

export async function listPartnerMaster(tx: DbTx, scope: Scope, raw: unknown) {
  const { q, role, status, sort, direction, page, pageSize } =
    listQuery.parse(raw);
  const normalized = normalizeCounterpartyName(q);
  const where: Prisma.FinanceCounterpartyWhereInput = {
    ...scopeFields(scope),
    ...(status
      ? { blockedAt: status === "active" ? null : { not: null } }
      : {}),
    ...(role
      ? {
          roles:
            role === "multiple"
              ? { hasEvery: ["customer", "supplier"] }
              : { has: role },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            ...(normalized
              ? [{ normalizedName: { contains: normalized } }]
              : []),
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    tx.financeCounterparty.findMany({
      where,
      select: partnerFields,
      orderBy: [{ [sort]: direction }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.financeCounterparty.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function partnerMasterDetail(tx: DbTx, scope: Scope, id: string) {
  const where = { ...scopeFields(scope), id };
  const partner = await tx.financeCounterparty.findFirst({
    where,
    select: partnerFields,
  });
  if (!partner) throw new DomainError("NOT_FOUND", 404);
  const records = { ...scopeFields(scope), partnerId: id, audience };
  const [addresses, contacts] = await Promise.all([
    tx.businessPartnerAddress.findMany({
      where: records,
      select: addressSelect,
      orderBy: [{ kind: "asc" }, { id: "asc" }],
    }),
    tx.businessPartnerContact.findMany({
      where: records,
      select: contactSelect,
      orderBy: [{ preferred: "desc" }, { id: "asc" }],
    }),
  ]);
  return { ...partner, addresses, contacts };
}

function requireAffected(count: number, error: string, status = 404) {
  if (count !== 1) throw new DomainError(error, status);
}

export async function changePartnerMaster(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const change = masterChange.parse(raw);
  const where = { ...scopeFields(scope), id };
  const current = await tx.financeCounterparty.findFirst({
    where,
    select: { version: true, blockedAt: true },
  });
  if (!current) throw new DomainError("NOT_FOUND", 404);
  if (current.version !== change.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  const identity: Prisma.FinanceCounterpartyUpdateManyMutationInput = {};
  if (change.operation === "update_identity") {
    if (change.name !== undefined) {
      const normalizedName = normalizeCounterpartyName(change.name);
      if (!normalizedName) throw new DomainError("PARTNER_NAME_INVALID", 422);
      if (
        !change.confirmDistinct &&
        (await tx.financeCounterparty.findFirst({
          where: { ...scopeFields(scope), normalizedName, id: { not: id } },
          select: { id: true },
        }))
      )
        throw new DomainError("PARTNER_NAME_CONFLICT", 409);
      identity.name = change.name;
      identity.normalizedName = normalizedName;
    }
    identity.kind = change.kind;
    if (change.blocked !== undefined)
      identity.blockedAt = change.blocked
        ? (current.blockedAt ?? new Date())
        : null;
  }

  requireAffected(
    (
      await tx.financeCounterparty.updateMany({
        where: { ...where, version: change.version },
        data: { ...identity, version: { increment: 1 } },
      })
    ).count,
    "VERSION_CONFLICT",
    409,
  );

  const records = { ...scopeFields(scope), partnerId: id, audience };
  let recordId: string | undefined;
  switch (change.operation) {
    case "save_address": {
      const { address } = change;
      if (address.isDefault) {
        await tx.businessPartnerAddress.updateMany({
          where: { ...records, kind: address.kind, isDefault: true },
          data: { isDefault: false },
        });
      }
      if (change.id) {
        requireAffected(
          (
            await tx.businessPartnerAddress.updateMany({
              where: { ...records, id: change.id },
              data: address,
            })
          ).count,
          "PARTNER_ADDRESS_NOT_FOUND",
        );
        recordId = change.id;
      } else {
        recordId = (
          await tx.businessPartnerAddress.create({
            data: { ...ids(scope), ...records, ...address },
            select: { id: true },
          })
        ).id;
      }
      break;
    }
    case "save_contact": {
      const { contact } = change;
      const existing = change.id
        ? await tx.businessPartnerContact.findFirst({
            where: { ...records, id: change.id },
            select: contactSelect,
          })
        : null;
      if (change.id && !existing)
        throw new DomainError("PARTNER_CONTACT_NOT_FOUND", 404);
      const { id: _contactId, ...existingFields } = existing ?? {
        id: undefined,
      };
      contactValue.parse({ ...existingFields, ...contact });
      if (contact.preferred) {
        await tx.businessPartnerContact.updateMany({
          where: { ...records, preferred: true },
          data: { preferred: false },
        });
      }
      if (change.id) {
        requireAffected(
          (
            await tx.businessPartnerContact.updateMany({
              where: { ...records, id: change.id },
              data: contact,
            })
          ).count,
          "PARTNER_CONTACT_NOT_FOUND",
        );
        recordId = change.id;
      } else {
        recordId = (
          await tx.businessPartnerContact.create({
            data: { ...ids(scope), ...records, ...contact },
            select: { id: true },
          })
        ).id;
      }
      break;
    }
    case "remove_address":
      requireAffected(
        (
          await tx.businessPartnerAddress.deleteMany({
            where: { ...records, id: change.id },
          })
        ).count,
        "PARTNER_ADDRESS_NOT_FOUND",
      );
      recordId = change.id;
      break;
    case "remove_contact":
      requireAffected(
        (
          await tx.businessPartnerContact.deleteMany({
            where: { ...records, id: change.id },
          })
        ).count,
        "PARTNER_CONTACT_NOT_FOUND",
      );
      recordId = change.id;
      break;
  }
  await audit(tx, scope, `crm.partner.${change.operation}`, id, {
    ...(recordId ? { recordId } : {}),
    fields: Object.keys(raw as object).filter((key) => key !== "version"),
  });
  return partnerMasterDetail(tx, scope, id);
}

const createInput = z.strictObject({
  name,
  kind: partnerKind,
  confirmDistinct: z.boolean().optional(),
});

export async function createPartnerMaster(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  const input = createInput.parse(raw);
  const partner = await createPartnerIdentity(
    tx,
    scope,
    input.name,
    input.confirmDistinct === true,
  );
  return changePartnerMaster(tx, scope, partner.id, {
    version: 1,
    operation: "update_identity",
    kind: input.kind,
  });
}
