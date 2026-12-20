import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  inventoryLookupKey,
  normalizeInventorySku,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import * as purchaseSchemas from "../../../../../packages/schemas/src/purchasing.ts";
import { DomainError } from "../../shared.ts";
import {
  changePartnerMaster,
  normalizeCounterpartyName,
  partnerIdentityChoices,
  ERP_MASTER_READ as CRM_READ,
  ERP_MASTER_WRITE as CRM_WRITE,
} from "../crm/contract.ts";
import {
  activateNewArticle,
  applyVariants,
  applyVariantsInput,
  createArticle,
  createArticleInput,
  createCategory,
  createCategoryInput,
  createVariantGroup,
  createVariantGroupInput,
  inventoryCode,
  patchArticle,
  patchArticleInput,
  patchCategory,
  patchCategoryInput,
  planCategoryAssignments,
  previewVariants,
  readUnit,
  requireFreeSku,
  requirePurchasableArticle,
  unitCode,
  validatePrimaryGtin,
  INVENTORY_READ,
  INVENTORY_WRITE,
} from "../inventory/contract.ts";
import {
  getArticlePackagingOptions,
  registerArticleSource,
  registerSupplier,
  updateSource,
  updateSupplier,
  READ as PURCHASING_READ,
  ERP_MASTER_WRITE as PURCHASING_WRITE,
} from "../purchasing/contract.ts";
import {
  createCustomer,
  createCustomerGroup,
  customerCreate,
  updateCustomer,
  updateCustomerGroup,
  SALES_READ,
  SALES_WRITE,
} from "../sales/contract.ts";
import type {
  Dataset,
  PreparedRow,
  TransferAdapter,
  TransferRow,
} from "./types.ts";

const exportLimit = 5000;
const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const salesAccess = {
  moduleId: "sales",
  read: SALES_READ,
  write: SALES_WRITE,
} as const;
const crmAccess = {
  moduleId: "crm",
  read: CRM_READ,
  write: CRM_WRITE,
} as const;
const inventoryAccess = {
  moduleId: "inventory",
  read: INVENTORY_READ,
  write: INVENTORY_WRITE,
} as const;
const purchasingAccess = {
  moduleId: "purchasing",
  read: PURCHASING_READ,
  write: PURCHASING_WRITE,
} as const;
const orbitIdField = {
  key: "orbitId",
  label: "Orbit record ID",
  identity: true,
} as const;

const exportRows = <T>(rows: T[]) => {
  if (rows.length > exportLimit)
    throw new DomainError("ERP_TRANSFER_EXPORT_LIMIT", 422);
  return rows;
};
const cell = (value: string | number | boolean | null | undefined) =>
  value == null ? "" : String(value);
const cells = (
  record: Record<string, string | number | boolean | null | undefined>,
): TransferRow =>
  Object.fromEntries(
    Object.entries(record).map(([field, value]) => [field, cell(value)]),
  );
const nullable = (value: string | undefined) =>
  value === undefined ? undefined : value || null;
const booleanCell = (value: string | undefined) =>
  value === undefined
    ? undefined
    : z.enum(["true", "false"]).parse(value.toLowerCase()) === "true";
const integerCell = (value: string | undefined) =>
  value === undefined || value === ""
    ? undefined
    : z
        .string()
        .regex(/^[0-9]+$/)
        .transform(Number)
        .pipe(z.int())
        .parse(value);
const requiredText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]+$/u);
const groupCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const categoryNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,31}$/);
const variantGroupCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,47}$/);
const requireFound = <T>(
  value: T | null | undefined,
  code = "ERP_TRANSFER_REFERENCE_NOT_FOUND",
): T => {
  if (value == null) throw new DomainError(code, 422);
  return value;
};
const changes = (before: TransferRow | null, after: TransferRow) =>
  Object.fromEntries(
    Object.entries(after).filter(([field, value]) => before?.[field] !== value),
  );
const defined = <T extends Record<string, unknown>>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, value]) => value !== undefined),
  ) as T;
const overlay = (
  before: TransferRow | null,
  values: Record<string, string | number | boolean | null | undefined>,
): TransferRow => ({ ...before, ...cells(defined(values)) });
function identity(row: TransferRow, knownIdentity?: string) {
  const explicit = row.orbitId
    ? z.uuid().parse(row.orbitId).toLowerCase()
    : undefined;
  if (knownIdentity && explicit && knownIdentity !== explicit)
    throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
  return knownIdentity ?? explicit;
}
const verifyIdentity = <T>(id: string | undefined, row: T | null) =>
  id ? requireFound(row) : row;
const codeList = (value: string) => [
  ...new Set(
    value
      .split("|")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];

function duplicateCommands<T>(
  rows: readonly PreparedRow[],
  command: z.ZodType<T>,
  lookupKey: (value: T) => string | undefined,
  code: string,
) {
  const keys = new Map<string, string>();
  const issues = new Map<string, string>();
  for (const row of rows) {
    if (row.command === undefined) continue;
    const value = lookupKey(command.parse(row.command));
    if (value === undefined) continue;
    const previous = keys.get(value);
    if (previous !== undefined) {
      issues.set(previous, code);
      issues.set(row.key, code);
    } else keys.set(value, row.key);
  }
  return issues;
}

const groupView = (group: {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
}) =>
  cells({
    orbitId: group.id,
    code: group.code,
    name: group.name,
    description: group.description,
    active: group.active,
  });

const customerGroups: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    orbitIdField,
    { key: "code", label: "Customer group code" },
    { key: "name", label: "Customer group name" },
    { key: "description", label: "Description" },
    { key: "active", label: "Active" },
  ],
  permissions: [salesAccess],
  async list(tx, scope) {
    return exportRows(
      await tx.salesCustomerGroup.findMany({
        where: scopeWhere(scope),
        orderBy: { code: "asc" },
        take: exportLimit + 1,
      }),
    ).map(groupView);
  },
  async prepare(tx, scope, row, knownIdentity) {
    const id = identity(row, knownIdentity);
    const code = row.code === undefined ? undefined : groupCode.parse(row.code);
    const current = verifyIdentity(
      id,
      await tx.salesCustomerGroup.findFirst({
        where: {
          ...scopeWhere(scope),
          ...(id ? { id } : { code: groupCode.parse(code) }),
        },
      }),
    );
    if (current && code !== undefined && code !== current.code)
      throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
    const name =
      row.name === undefined && current
        ? undefined
        : requiredText(100).parse(row.name);
    const description =
      row.description === undefined
        ? undefined
        : z.string().max(300).nullable().parse(nullable(row.description));
    const active = booleanCell(row.active);
    const before = current && groupView(current);
    const after = overlay(before, {
      code,
      name,
      description,
      active: active ?? (current ? undefined : true),
    });
    return {
      key: current?.id ?? groupCode.parse(code),
      recordId: current?.id,
      revision: (current && String(current.version)) || undefined,
      before,
      after,
      apply: async () => {
        if (current) {
          const diff = changes(before, after);
          await updateCustomerGroup(tx, scope, current.id, {
            version: current.version,
            ...(diff.name !== undefined && { name }),
            ...(diff.description !== undefined && { description }),
            ...(diff.active !== undefined && { active }),
          });
          return current.id;
        }
        const result = await createCustomerGroup(tx, scope, {
          code,
          name,
          description,
        });
        if (active === false)
          await updateCustomerGroup(tx, scope, result.id, {
            version: result.version,
            active,
          });
        return result.id;
      },
    };
  },
};

const partnerColumns = [
  orbitIdField,
  { key: "number", label: "Orbit partner number" },
  { key: "partnerId", label: "Orbit shared partner ID" },
  { key: "name", label: "Name" },
  { key: "kind", label: "Partner type (business / person)" },
  { key: "legalForm", label: "Legal form" },
  { key: "website", label: "Website" },
  { key: "active", label: "Active" },
] as const;
const partnerSelect = {
  id: true,
  name: true,
  kind: true,
  version: true,
} as const;
export const referenceNumber = (row: {
  formattedNumber: string | null;
  number: number;
}) => row.formattedNumber ?? String(row.number);
const numberWhere = (value: string) => {
  const numeric = /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : null;
  return {
    OR: [
      { formattedNumber: value.toUpperCase() },
      { legacyNumber: value.toUpperCase() },
      ...(numeric !== null && numeric <= 2_147_483_647
        ? [{ number: numeric }]
        : []),
    ],
  };
};
type Partner = Prisma.FinanceCounterpartyGetPayload<{
  select: typeof partnerSelect;
}>;

async function partnerDirectory(tx: DbTx, scope: Scope, ids: string[]) {
  const rows = await tx.financeCounterparty.findMany({
    where: { ...scopeWhere(scope), id: { in: ids } },
    select: partnerSelect,
  });
  return new Map(rows.map((row) => [row.id, row]));
}

async function preparePartner(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  currentId?: string,
) {
  const partnerId = row.partnerId ? z.uuid().parse(row.partnerId) : undefined;
  if (currentId && partnerId && currentId !== partnerId)
    throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
  const targetId = currentId ?? partnerId;
  const existing = targetId
    ? requireFound(
        (await partnerDirectory(tx, scope, [targetId])).get(targetId),
      )
    : null;
  const name =
    row.name === undefined && existing
      ? undefined
      : requiredText(160).parse(row.name);
  const kind =
    row.kind === undefined || (row.kind === "" && existing?.kind == null)
      ? undefined
      : z.enum(["business", "person"]).parse(row.kind);
  const changedName = name !== undefined && existing?.name !== name;
  if (name !== undefined && !normalizeCounterpartyName(name))
    throw new DomainError("PARTNER_NAME_INVALID", 422);
  if (changedName) {
    const exact = (await partnerIdentityChoices(tx, scope, { q: name })).filter(
      (choice) => choice.exactMatch && choice.id !== targetId,
    );
    if (exact.length) throw new DomainError("PARTNER_NAME_CONFLICT", 409);
  }
  return {
    existing,
    name,
    kind,
    ref: existing
      ? { partnerId: existing.id }
      : { partnerName: name, partnerKind: kind },
    async update() {
      if (
        !existing ||
        !(changedName || (kind !== undefined && kind !== existing.kind))
      )
        return;
      await changePartnerMaster(tx, scope, existing.id, {
        operation: "update_identity",
        version: existing.version,
        name: changedName ? name : undefined,
        kind,
      });
    },
  };
}

function partnerFields(
  record: {
    id: string;
    formattedNumber: string | null;
    number: number;
    legalForm: string | null;
    website: string | null;
    active: boolean;
  },
  partner: Partner,
) {
  return {
    orbitId: record.id,
    number: referenceNumber(record),
    partnerId: partner.id,
    name: partner.name,
    kind: partner.kind,
    legalForm: record.legalForm,
    website: record.website,
    active: record.active,
  };
}

type Customer = Prisma.SalesCustomerProfileGetPayload<object>;
type Supplier = Prisma.PurchasingSupplierGetPayload<object>;
const customerView = (
  record: Customer,
  partner: Partner,
  group: string | null,
) =>
  cells({
    ...partnerFields(record, partner),
    groupCode: group,
    industry: record.industry,
    defaultCurrency: record.defaultCurrency,
    customerSince: record.customerSince?.toISOString().slice(0, 10),
    registryNumber: record.registryNumber,
    registryCountry: record.registryCountry,
    registryAuthority: record.registryAuthority,
  });
const supplierView = (record: Supplier, partner: Partner) =>
  cells({
    ...partnerFields(record, partner),
    ownCustomerNumber: record.ownCustomerNumber,
    defaultLeadTimeDays: record.defaultLeadTimeDays,
    defaultPurchaseCurrency: record.defaultPurchaseCurrency,
  });

async function readProfile(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  knownIdentity: string | undefined,
  kind: "customer",
): Promise<Customer | null>;
async function readProfile(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  knownIdentity: string | undefined,
  kind: "supplier",
): Promise<Supplier | null>;
async function readProfile(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  knownIdentity: string | undefined,
  kind: "customer" | "supplier",
): Promise<Customer | Supplier | null> {
  const id = identity(row, knownIdentity);
  const number = row.number?.trim();
  // A number is an explicit match against an existing Orbit record. Foreign keys
  // are carried in sourceId, rather than assigned to Orbit's number sequence.
  if (!id && !number && !row.partnerId) return null;
  const where = {
    ...scopeWhere(scope),
    ...(id
      ? { id }
      : number
        ? numberWhere(number)
        : { partnerId: z.uuid().parse(row.partnerId) }),
  };
  const existing =
    kind === "customer"
      ? await tx.salesCustomerProfile.findMany({ where, take: 2 })
      : await tx.purchasingSupplier.findMany({ where, take: 2 });
  if (existing.length > 1)
    throw new DomainError("ERP_TRANSFER_AMBIGUOUS_MATCH", 409);
  const match = id || number ? requireFound(existing[0]) : existing[0];
  if (
    match &&
    number &&
    number.toUpperCase() !== referenceNumber(match).toUpperCase() &&
    number.toUpperCase() !== match.legacyNumber?.toUpperCase() &&
    number !== String(match.number)
  )
    throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
  return match ?? null;
}

const partnerCommand = z.object({ proposedName: z.string() });
const validatePartnerBatch = async (
  _tx: DbTx,
  _scope: Scope,
  rows: readonly PreparedRow[],
) =>
  duplicateCommands(
    rows,
    partnerCommand,
    ({ proposedName }) => proposedName,
    "PARTNER_NAME_CONFLICT",
  );

const customers: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    ...partnerColumns,
    { key: "groupCode", label: "Customer group code" },
    { key: "industry", label: "Industry" },
    { key: "defaultCurrency", label: "Currency" },
    { key: "customerSince", label: "Customer since (YYYY-MM-DD)" },
    { key: "registryNumber", label: "Registry number" },
    { key: "registryCountry", label: "Registry country" },
    { key: "registryAuthority", label: "Registry authority" },
  ],
  permissions: [salesAccess, crmAccess],
  validateBatch: validatePartnerBatch,
  async list(tx, scope) {
    const rows = exportRows(
      await tx.salesCustomerProfile.findMany({
        where: scopeWhere(scope),
        orderBy: { number: "asc" },
        take: exportLimit + 1,
      }),
    );
    const [partners, groups] = await Promise.all([
      partnerDirectory(
        tx,
        scope,
        rows.map(({ partnerId }) => partnerId),
      ),
      tx.salesCustomerGroup.findMany({
        where: {
          ...scopeWhere(scope),
          id: { in: rows.flatMap(({ groupId }) => groupId ?? []) },
        },
        select: { id: true, code: true },
      }),
    ]);
    const codes = new Map(groups.map(({ id, code }) => [id, code]));
    return rows.map((row) =>
      customerView(
        row,
        requireFound(partners.get(row.partnerId)),
        codes.get(row.groupId ?? "") ?? null,
      ),
    );
  },
  async prepare(tx, scope, row, knownIdentity) {
    const current = await readProfile(
      tx,
      scope,
      row,
      knownIdentity,
      "customer",
    );
    const partner = await preparePartner(tx, scope, row, current?.partnerId);
    const code = row.groupCode?.trim().toUpperCase();
    const [group, oldGroup] = await Promise.all([
      code
        ? tx.salesCustomerGroup.findFirst({
            where: { ...scopeWhere(scope), code },
          })
        : null,
      current?.groupId
        ? tx.salesCustomerGroup.findFirst({
            where: { ...scopeWhere(scope), id: current.groupId },
          })
        : null,
    ]);
    if (code && (!group || (!group.active && group.id !== current?.groupId)))
      throw new DomainError("ERP_TRANSFER_CUSTOMER_GROUP_UNAVAILABLE", 422);
    const crmFields = defined({
      legalForm: nullable(row.legalForm),
      website: nullable(row.website),
      industry: nullable(row.industry),
      defaultCurrency: nullable(row.defaultCurrency?.toUpperCase()),
      customerSince: nullable(row.customerSince),
      registryNumber: nullable(row.registryNumber),
      registryCountry: nullable(row.registryCountry?.toUpperCase()),
      registryAuthority: nullable(row.registryAuthority),
    });
    const data = defined({
      ...crmFields,
      groupId: code === undefined ? undefined : (group?.id ?? null),
    });
    customerCreate.parse({ ...data, ...partner.ref });
    const active = booleanCell(row.active);
    const before =
      current &&
      customerView(
        current,
        requireFound(partner.existing),
        oldGroup?.code ?? null,
      );
    const after = overlay(before, {
      ...crmFields,
      name: partner.name ?? partner.existing?.name,
      kind: partner.kind ?? partner.existing?.kind,
      groupCode: code,
      active: active ?? (current ? undefined : true),
    });
    return {
      key:
        current?.id ??
        partner.existing?.id ??
        normalizeCounterpartyName(requireFound(partner.name)),
      recordId: current?.id,
      command:
        partner.name && partner.name !== partner.existing?.name
          ? { proposedName: normalizeCounterpartyName(partner.name) }
          : undefined,
      revision: current
        ? `${current.version}:${partner.existing?.version}`
        : undefined,
      before,
      after,
      apply: async () => {
        await partner.update();
        if (current) {
          const diff = changes(before, after);
          const patch = defined({
            ...Object.fromEntries(
              Object.entries(data).filter(
                ([field]) =>
                  diff[field === "groupId" ? "groupCode" : field] !== undefined,
              ),
            ),
            active: diff.active !== undefined ? active : undefined,
          });
          if (Object.keys(patch).length)
            await updateCustomer(tx, scope, current.id, {
              version: current.version,
              ...patch,
            });
          return current.id;
        }
        // createCustomer parses its raw input itself, including date coercion.
        const result = await createCustomer(tx, scope, {
          ...data,
          ...partner.ref,
        });
        if (active === false)
          await updateCustomer(tx, scope, result.id, {
            version: result.version,
            active,
          });
        return result.id;
      },
    };
  },
};

const suppliers: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    ...partnerColumns,
    { key: "ownCustomerNumber", label: "Our customer number at supplier" },
    { key: "defaultLeadTimeDays", label: "Lead time in days" },
    { key: "defaultPurchaseCurrency", label: "Purchase currency" },
  ],
  permissions: [purchasingAccess, crmAccess],
  validateBatch: validatePartnerBatch,
  async list(tx, scope) {
    const rows = exportRows(
      await tx.purchasingSupplier.findMany({
        where: scopeWhere(scope),
        orderBy: { number: "asc" },
        take: exportLimit + 1,
      }),
    );
    const partners = await partnerDirectory(
      tx,
      scope,
      rows.map(({ partnerId }) => partnerId),
    );
    return rows.map((row) =>
      supplierView(row, requireFound(partners.get(row.partnerId))),
    );
  },
  async prepare(tx, scope, row, knownIdentity) {
    const current = await readProfile(
      tx,
      scope,
      row,
      knownIdentity,
      "supplier",
    );
    const partner = await preparePartner(tx, scope, row, current?.partnerId);
    const data = defined({
      legalForm: nullable(row.legalForm),
      website: nullable(row.website),
      ownCustomerNumber: nullable(row.ownCustomerNumber),
      defaultLeadTimeDays:
        row.defaultLeadTimeDays === ""
          ? null
          : integerCell(row.defaultLeadTimeDays),
      defaultPurchaseCurrency: nullable(
        row.defaultPurchaseCurrency?.toUpperCase(),
      ),
    });
    const active = booleanCell(row.active);
    const input = purchaseSchemas.createSupplier.parse({
      ...data,
      ...partner.ref,
    });
    const before =
      current && supplierView(current, requireFound(partner.existing));
    const after = overlay(before, {
      ...data,
      name: partner.name ?? partner.existing?.name,
      kind: partner.kind ?? partner.existing?.kind,
      active: active ?? (current ? undefined : true),
    });
    return {
      key:
        current?.id ??
        partner.existing?.id ??
        normalizeCounterpartyName(requireFound(partner.name)),
      recordId: current?.id,
      command:
        partner.name && partner.name !== partner.existing?.name
          ? { proposedName: normalizeCounterpartyName(partner.name) }
          : undefined,
      revision: current
        ? `${current.version}:${partner.existing?.version}`
        : undefined,
      before,
      after,
      apply: async () => {
        await partner.update();
        if (current) {
          const diff = changes(before, after);
          const patch = defined({
            ...Object.fromEntries(
              Object.entries(data).filter(
                ([field]) => diff[field] !== undefined,
              ),
            ),
            active: diff.active !== undefined ? active : undefined,
          });
          if (Object.keys(patch).length)
            await updateSupplier(
              tx,
              scope,
              current.id,
              purchaseSchemas.patchSupplier.parse({
                version: current.version,
                ...patch,
              }),
            );
          return current.id;
        }
        const result = await registerSupplier(tx, scope, input);
        if (active === false)
          await updateSupplier(
            tx,
            scope,
            result.id,
            purchaseSchemas.patchSupplier.parse({
              version: result.version,
              active,
            }),
          );
        return result.id;
      },
    };
  },
};

type Category = Prisma.InventoryCategoryGetPayload<object>;
const categoryView = (row: Category, parent: string | null) =>
  cells({
    orbitId: row.id,
    categoryNumber: row.categoryNumber,
    name: row.name,
    parentNumber: parent,
    sortOrder: row.sortOrder,
    active: row.active,
  });

async function lookupCategory(tx: DbTx, scope: Scope, number: string) {
  return requireFound(
    await tx.inventoryCategory.findFirst({
      where: {
        ...scopeWhere(scope),
        categoryNumber: categoryNumber.parse(number),
      },
    }),
    "ERP_TRANSFER_CATEGORY_NOT_FOUND",
  );
}

const categoryParentCommand = z.object({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
});
async function validateCategoryBatch(
  tx: DbTx,
  scope: Scope,
  rows: readonly PreparedRow[],
) {
  const commands = rows.flatMap((row) =>
    row.command === undefined
      ? []
      : [{ key: row.key, ...categoryParentCommand.parse(row.command) }],
  );
  const destinations = [
    ...new Set(commands.flatMap(({ parentId }) => parentId ?? [])),
  ];
  const ancestors =
    destinations.length > 0
      ? await tx.$queryRaw<{ id: string; parentId: string | null }[]>`
      WITH RECURSIVE tree AS (
        SELECT id, "parentId" FROM "InventoryCategory"
        WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
          AND id IN (${Prisma.join(destinations.map((id) => Prisma.sql`${id}::uuid`))})
        UNION
        SELECT p.id, p."parentId" FROM "InventoryCategory" p JOIN tree ON p.id = tree."parentId"
        WHERE p."workspaceId" = ${scope.workspaceId}::uuid AND p."projectId" = ${scope.projectId}::uuid
      )
      SELECT id, "parentId" FROM tree
    `
      : [];
  const parents = new Map(ancestors.map(({ id, parentId }) => [id, parentId]));
  for (const { id, parentId } of commands) parents.set(id, parentId);
  const errors = new Map<string, string>();
  for (const { id, key } of commands) {
    const visited = new Set([id]);
    for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
      if (visited.has(parent)) {
        errors.set(key, "CATEGORY_CYCLE");
        break;
      }
      visited.add(parent);
    }
  }
  return errors;
}

const categories: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    orbitIdField,
    { key: "categoryNumber", label: "Category number" },
    { key: "name", label: "Category name" },
    { key: "parentNumber", label: "Parent category number" },
    { key: "sortOrder", label: "Sort order" },
    { key: "active", label: "Active" },
  ],
  permissions: [inventoryAccess],
  validateBatch: validateCategoryBatch,
  async list(tx, scope) {
    const rows = exportRows(
      await tx.inventoryCategory.findMany({
        where: scopeWhere(scope),
        orderBy: { categoryNumber: "asc" },
        take: exportLimit + 1,
      }),
    );
    const byId = new Map(
      rows.map((category) => [category.id, category.categoryNumber]),
    );
    return rows.map((row) =>
      categoryView(row, byId.get(row.parentId ?? "") ?? null),
    );
  },
  async prepare(tx, scope, row, knownIdentity) {
    const id = identity(row, knownIdentity);
    const number =
      row.categoryNumber === undefined
        ? undefined
        : categoryNumber.parse(row.categoryNumber);
    const where = scopeWhere(scope);
    const current = verifyIdentity(
      id,
      number || id
        ? await tx.inventoryCategory.findFirst({
            where: { ...where, ...(id ? { id } : { categoryNumber: number }) },
          })
        : null,
    );
    const parentNumber = row.parentNumber?.trim().toUpperCase();
    const [parent, oldParent] = await Promise.all([
      parentNumber ? lookupCategory(tx, scope, parentNumber) : null,
      current?.parentId
        ? tx.inventoryCategory.findFirst({
            where: { ...where, id: current.parentId },
          })
        : null,
    ]);
    if (parent && current) {
      const [result] = await tx.$queryRaw<{ cyclic: boolean }[]>`
        WITH RECURSIVE tree AS (
          SELECT id, "parentId" FROM "InventoryCategory"
          WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
            AND id = ${parent.id}::uuid
          UNION
          SELECT p.id, p."parentId" FROM "InventoryCategory" p JOIN tree ON p.id = tree."parentId"
          WHERE p."workspaceId" = ${scope.workspaceId}::uuid AND p."projectId" = ${scope.projectId}::uuid
        )
        SELECT EXISTS(SELECT 1 FROM tree WHERE id = ${current.id}::uuid) AS cyclic
      `;
      if (result?.cyclic) throw new DomainError("CATEGORY_CYCLE", 409);
    }
    const name =
      row.name === undefined && current
        ? undefined
        : requiredText(500).parse(row.name);
    const sortOrder = integerCell(row.sortOrder);
    const active = booleanCell(row.active);
    const before =
      current && categoryView(current, oldParent?.categoryNumber ?? null);
    const after = overlay(before, {
      categoryNumber: number,
      name,
      parentNumber,
      sortOrder: sortOrder ?? (current ? undefined : 0),
      active: active ?? (current ? undefined : true),
    });
    const data = defined({
      categoryNumber: number,
      name,
      sortOrder,
      active,
      parentId: parentNumber === undefined ? undefined : (parent?.id ?? null),
    });
    const diff = changes(before, after);
    const patch = defined({
      ...Object.fromEntries(
        Object.entries(data).filter(
          ([field]) =>
            diff[field === "parentId" ? "parentNumber" : field] !== undefined,
        ),
      ),
    });
    const update =
      current && Object.keys(patch).length
        ? patchCategoryInput.parse({ version: current.version, ...patch })
        : null;
    const create = current
      ? null
      : createCategoryInput.parse({
          ...data,
          sortOrder: sortOrder ?? 0,
          parentId: parent?.id ?? null,
          categoryNumber: categoryNumber.parse(number),
        });
    if (number && current && current.categoryNumber !== number)
      await rejectCategoryConflict(tx, where, number);
    return {
      key: current?.id ?? categoryNumber.parse(number),
      recordId: current?.id,
      command:
        current && parentNumber !== undefined
          ? { id: current.id, parentId: parent?.id ?? null }
          : undefined,
      revision: current ? `${current.version}:${parent?.id ?? ""}` : undefined,
      before,
      after,
      apply: async () => {
        if (current) {
          if (update) await patchCategory(tx, scope, current.id, update);
          return current.id;
        }
        const result = await createCategory(tx, scope, requireFound(create));
        return result.id;
      },
    };
  },
};

async function rejectCategoryConflict(
  tx: DbTx,
  where: ReturnType<typeof scopeWhere>,
  number: string,
) {
  if (
    await tx.inventoryCategory.findFirst({
      where: { ...where, categoryNumber: number },
      select: { id: true },
    })
  )
    throw new DomainError("CATEGORY_NUMBER_CONFLICT", 409);
}

type Article = Prisma.InventoryArticleGetPayload<object>;
const articleFields = [
  orbitIdField,
  { key: "sku", label: "Article SKU" },
  { key: "name", label: "Article name" },
  { key: "ean", label: "GTIN / EAN" },
  { key: "active", label: "Activate article" },
] as const;

async function articleForSku(tx: DbTx, scope: Scope, sku: string) {
  const match = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "InventoryArticle"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND lower("sku" COLLATE "C") = ${normalizeInventorySku(sku)}
    LIMIT 2
  `;
  if (match.length > 1)
    throw new DomainError("ERP_TRANSFER_AMBIGUOUS_MATCH", 409);
  return match[0]?.id;
}

async function currentArticle(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  knownIdentity?: string,
) {
  const id = identity(row, knownIdentity);
  const sku = row.sku === undefined ? undefined : inventoryCode.parse(row.sku);
  const articleId =
    id ?? (await articleForSku(tx, scope, inventoryCode.parse(sku)));
  const current = articleId
    ? await tx.inventoryArticle.findFirst({
        where: { ...scopeWhere(scope), id: articleId },
      })
    : null;
  verifyIdentity(id, current);
  if (
    current &&
    sku !== undefined &&
    normalizeInventorySku(sku) !== normalizeInventorySku(current.sku)
  )
    throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
  return { current, sku: current?.sku ?? requireFound(sku) };
}

async function assignments(tx: DbTx, scope: Scope, articleIds: string[]) {
  const where = scopeWhere(scope);
  const links = await tx.inventoryArticleCategory.findMany({
    where: { ...where, articleId: { in: articleIds } },
    orderBy: { categoryId: "asc" },
  });
  const selected = await tx.inventoryCategory.findMany({
    where: {
      ...where,
      id: { in: [...new Set(links.map((link) => link.categoryId))] },
    },
    select: { id: true, categoryNumber: true },
  });
  const numberById = new Map(
    selected.map(({ id, categoryNumber }) => [id, categoryNumber]),
  );
  const mapped = new Map<
    string,
    { numbers: string[]; primary: string | null }
  >();
  for (const link of links) {
    const number = requireFound(numberById.get(link.categoryId));
    const set = mapped.get(link.articleId) ?? { numbers: [], primary: null };
    set.numbers.push(number);
    if (link.isPrimary) set.primary = number;
    mapped.set(link.articleId, set);
  }
  return mapped;
}

type CategoryLinks = { numbers: string[]; primary: string | null };
const articleCategoryFields = [
  { key: "categoryNumbers", label: "Category numbers (| separated)" },
  { key: "primaryCategoryNumber", label: "Primary category number" },
] as const;
const categoryCells = (links?: CategoryLinks) => ({
  categoryNumbers: links?.numbers.toSorted().join("|"),
  primaryCategoryNumber: links?.primary,
});

async function prepareArticleCategories(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  currentId?: string,
) {
  const prior = currentId
    ? (await assignments(tx, scope, [currentId])).get(currentId)
    : undefined;
  const numbers =
    row.categoryNumbers === undefined
      ? undefined
      : [
          ...new Set(
            codeList(row.categoryNumbers).map((part) =>
              categoryNumber.parse(part),
            ),
          ),
        ].sort();
  const primaryNumber = row.primaryCategoryNumber?.trim().toUpperCase();
  const [selected, primary] = await Promise.all([
    numbers
      ? Promise.all(numbers.map((number) => lookupCategory(tx, scope, number)))
      : undefined,
    primaryNumber ? lookupCategory(tx, scope, primaryNumber) : null,
  ]);
  const links = defined({
    categoryIds: selected?.map(({ id }) => id),
    primaryCategoryId:
      primaryNumber === undefined ? undefined : (primary?.id ?? null),
  });
  await planCategoryAssignments(
    tx,
    scope,
    currentId ?? "00000000-0000-0000-0000-000000000000",
    links,
  );
  const implicitPrimary =
    numbers && prior?.primary && !numbers.includes(prior.primary)
      ? ""
      : undefined;
  const proposed = {
    categoryNumbers: numbers?.join("|"),
    primaryCategoryNumber: primaryNumber ?? implicitPrimary,
  };
  return {
    prior,
    links,
    proposed,
    revision: JSON.stringify([
      links,
      selected?.map(({ version }) => version),
      primary?.version,
    ]),
    update(diff: TransferRow) {
      return {
        categoryIds:
          diff.categoryNumbers !== undefined ? links.categoryIds : undefined,
        primaryCategoryId:
          primaryNumber !== undefined &&
          diff.primaryCategoryNumber !== undefined
            ? links.primaryCategoryId
            : undefined,
      };
    },
  };
}

const articleView = (article: Article, categories?: CategoryLinks) =>
  cells({
    orbitId: article.id,
    sku: article.sku,
    name: article.name,
    ean: article.ean,
    active: article.lifecycle === "active",
    baseUnitCode: article.baseUnitCode ?? article.unit,
    ...categoryCells(categories),
  });

function supportedActivation(
  current: Article | null,
  active: boolean | undefined,
) {
  if (
    current &&
    active !== undefined &&
    active !== (current.lifecycle === "active")
  )
    throw new DomainError(
      "ERP_TRANSFER_ARTICLE_LIFECYCLE_CHANGE_UNSUPPORTED",
      422,
    );
}

const articleIdentifierCommand = z.object({
  sku: z.string(),
  ean: z.string().optional(),
});
async function validateArticleBatch(
  _tx: DbTx,
  _scope: Scope,
  rows: readonly PreparedRow[],
) {
  return duplicateCommands(
    rows,
    articleIdentifierCommand,
    ({ ean }) => ean,
    "ERP_TRANSFER_GTIN_CONFLICT",
  );
}
const articles: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    ...articleFields,
    { key: "baseUnitCode", label: "Base unit code" },
    ...articleCategoryFields,
  ],
  permissions: [inventoryAccess],
  validateBatch: validateArticleBatch,
  async list(tx, scope) {
    const ids = exportRows(
      await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM "InventoryArticle" a
      WHERE a."workspaceId" = ${scope.workspaceId}::uuid AND a."projectId" = ${scope.projectId}::uuid
        AND NOT EXISTS (SELECT 1 FROM "InventoryVariant" v WHERE v."articleId" = a.id
          AND v."workspaceId" = a."workspaceId" AND v."projectId" = a."projectId")
      ORDER BY a.sku, a.id LIMIT ${exportLimit + 1}
    `,
    ).map(({ id }) => id);
    const [records, links] = await Promise.all([
      tx.inventoryArticle.findMany({
        where: { ...scopeWhere(scope), id: { in: ids } },
        orderBy: [{ sku: "asc" }, { id: "asc" }],
      }),
      assignments(tx, scope, ids),
    ]);
    return records.map((article) =>
      articleView(article, links.get(article.id)),
    );
  },
  async prepare(tx, scope, row, knownIdentity) {
    const { current, sku } = await currentArticle(
      tx,
      scope,
      row,
      knownIdentity,
    );
    const where = scopeWhere(scope);
    if (
      current &&
      (await tx.inventoryVariant.findFirst({
        where: { ...where, articleId: current.id },
      }))
    )
      throw new DomainError("ERP_TRANSFER_USE_VARIANT_DATASET", 422);
    if (!current) await requireFreeSku(tx, scope, sku);
    const name =
      row.name === undefined && current
        ? undefined
        : requiredText(500).parse(row.name);
    const unit =
      row.baseUnitCode === undefined && current
        ? undefined
        : unitCode.parse(row.baseUnitCode);
    if (
      current &&
      unit !== undefined &&
      unit !== (current.baseUnitCode ?? current.unit)
    )
      throw new DomainError("ERP_TRANSFER_ARTICLE_UNIT_IMMUTABLE", 422);
    if (!current && unit) await readUnit(tx, scope, unit);
    const active = booleanCell(row.active);
    supportedActivation(current, active);
    const ean = nullable(row.ean);
    if (ean !== undefined && current?.ean !== ean)
      await validatePrimaryGtin(tx, scope, ean, current?.id);
    const categories = await prepareArticleCategories(
      tx,
      scope,
      row,
      current?.id,
    );
    const before = current && articleView(current, categories.prior);
    const after = overlay(before, {
      sku,
      name,
      ean,
      baseUnitCode: unit,
      active: active ?? (current ? undefined : false),
      ...categories.proposed,
    });
    const diff = changes(before, after);
    const patch = defined({
      name: diff.name !== undefined ? name : undefined,
      ean: diff.ean !== undefined ? ean : undefined,
      ...categories.update(diff),
    });
    const update =
      current && Object.keys(patch).length
        ? patchArticleInput.parse({ version: current.version, ...patch })
        : null;
    const create = current
      ? null
      : createArticleInput.parse({
          sku,
          name,
          ean,
          baseUnitCode: unit,
          activate: active,
          ...categories.links,
        });
    return {
      key: current?.id ?? normalizeInventorySku(sku),
      recordId: current?.id,
      command:
        ean && current?.ean !== ean
          ? { sku: normalizeInventorySku(sku), ean: inventoryLookupKey(ean) }
          : undefined,
      revision: JSON.stringify([current?.version, categories.revision]),
      before,
      after,
      apply: async () => {
        if (current) {
          if (update) await patchArticle(tx, scope, current.id, update);
          return current.id;
        }
        const result = await createArticle(tx, scope, requireFound(create));
        return result.id;
      },
    };
  },
};

type VariantGroup = Prisma.InventoryVariantGroupGetPayload<object>;
const optionExport = (
  axes: readonly string[],
  options: readonly string[],
  axisCodes: Map<string, string>,
  optionCodes: Map<string, string>,
) =>
  axes
    .map((id, index) =>
      [
        requireFound(axisCodes.get(id)),
        requireFound(optionCodes.get(options[index] ?? "")),
      ].join("="),
    )
    .sort()
    .join("|");

async function describeOptions(
  tx: DbTx,
  scope: Scope,
  group: VariantGroup,
  optionIds: readonly string[],
) {
  const where = scopeWhere(scope);
  const [definitions, options] = await Promise.all([
    tx.inventoryAttributeDefinition.findMany({
      where: { ...where, id: { in: group.axisIds } },
      select: { id: true, code: true },
    }),
    tx.inventoryAttributeOption.findMany({
      where: { ...where, id: { in: [...optionIds] } },
      select: { id: true, code: true },
    }),
  ]);
  return optionExport(
    group.axisIds,
    optionIds,
    new Map(definitions.map(({ id, code }) => [id, code])),
    new Map(options.map(({ id, code }) => [id, code])),
  );
}

async function resolveOptions(tx: DbTx, scope: Scope, columns: string) {
  const entries = codeList(columns).map((part) => {
    const [axis, option] = z
      .tuple([variantGroupCode, variantGroupCode])
      .parse(part.split("="));
    return { axis, option };
  });
  const distinct = new Set(entries.map(({ axis }) => axis));
  if (
    entries.length === 0 ||
    entries.length > 5 ||
    distinct.size !== entries.length
  )
    throw new DomainError("ERP_TRANSFER_VARIANT_OPTIONS_INVALID", 422);
  const scoped = scopeWhere(scope);
  const definitions = await tx.inventoryAttributeDefinition.findMany({
    where: {
      ...scoped,
      code: { in: [...distinct] },
      active: true,
      variantAxis: true,
      kind: "single",
    },
    select: { id: true, code: true },
  });
  const byCode = new Map(definitions.map(({ id, code }) => [code, id]));
  const selection = await Promise.all(
    entries.map(async ({ axis, option }) => {
      const definitionId = requireFound(
        byCode.get(axis),
        "ERP_TRANSFER_VARIANT_AXIS_UNAVAILABLE",
      );
      const optionRow = requireFound(
        await tx.inventoryAttributeOption.findFirst({
          where: { ...scoped, definitionId, code: option, active: true },
          select: { id: true },
        }),
        "ERP_TRANSFER_VARIANT_OPTION_UNAVAILABLE",
      );
      return { definitionId, optionId: optionRow.id };
    }),
  );
  selection.sort((a, b) => a.definitionId.localeCompare(b.definitionId));
  return {
    selection,
    axisIds: selection.map(({ definitionId }) => definitionId),
    optionIds: selection.map(({ optionId }) => optionId),
    options: entries
      .map(({ axis, option }) => axis + "=" + option)
      .sort()
      .join("|"),
  };
}

const matchingAxes = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const variantView = (
  article: Article,
  group: VariantGroup,
  options: string,
  links?: CategoryLinks,
) =>
  cells({
    orbitId: article.id,
    sku: article.sku,
    name: article.name,
    ean: article.ean,
    active: article.lifecycle === "active",
    groupCode: group.code,
    groupName: group.name,
    baseUnitCode: group.baseUnitCode,
    options,
    ...categoryCells(links),
  });

const variantCommand = articleIdentifierCommand.extend({
  group: z.string(),
  config: z.string().optional(),
  newArticle: z.boolean(),
});

async function validateVariantBatch(
  _tx: DbTx,
  _scope: Scope,
  rows: readonly PreparedRow[],
) {
  const errors = duplicateCommands(
    rows,
    variantCommand,
    ({ sku, newArticle }) => (newArticle ? sku : undefined),
    "ERP_TRANSFER_SKU_CONFLICT",
  );
  for (const [key, error] of duplicateCommands(
    rows,
    variantCommand,
    ({ ean }) => ean,
    "ERP_TRANSFER_GTIN_CONFLICT",
  ))
    errors.set(key, error);
  const groups = new Map<
    string,
    { first: string; keys: string[]; conflicting: boolean }
  >();
  for (const row of rows) {
    const { group, config } = variantCommand.parse(row.command);
    if (!config) continue;
    const entry = groups.get(group) ?? {
      first: config,
      keys: [],
      conflicting: false,
    };
    entry.keys.push(row.key);
    entry.conflicting ||= entry.first !== config;
    groups.set(group, entry);
  }
  for (const entry of groups.values()) {
    if (entry.conflicting)
      for (const key of entry.keys)
        errors.set(key, "ERP_TRANSFER_VARIANT_GROUP_CONFLICT");
  }
  return errors;
}

const variants: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    ...articleFields,
    { key: "groupCode", label: "Variant group code" },
    { key: "groupName", label: "Name for a new variant group" },
    { key: "baseUnitCode", label: "Base unit for a new variant group" },
    { key: "options", label: "Variant options (axis=option, | separated)" },
    ...articleCategoryFields,
  ],
  permissions: [inventoryAccess],
  validateBatch: validateVariantBatch,
  async list(tx, scope) {
    const where = scopeWhere(scope);
    const variants = exportRows(
      await tx.inventoryVariant.findMany({
        where,
        orderBy: [{ groupId: "asc" }, { articleId: "asc" }],
        take: exportLimit + 1,
      }),
    );
    const [groups, records, options, links] = await Promise.all([
      tx.inventoryVariantGroup.findMany({
        where: {
          ...where,
          id: { in: [...new Set(variants.map(({ groupId }) => groupId))] },
        },
      }),
      tx.inventoryArticle.findMany({
        where: {
          ...where,
          id: { in: variants.map(({ articleId }) => articleId) },
        },
      }),
      tx.inventoryAttributeOption.findMany({
        where: {
          ...where,
          id: {
            in: [...new Set(variants.flatMap(({ optionIds }) => optionIds))],
          },
        },
        select: { id: true, code: true },
      }),
      assignments(
        tx,
        scope,
        variants.map(({ articleId }) => articleId),
      ),
    ]);
    const axes = await tx.inventoryAttributeDefinition.findMany({
      where: {
        ...where,
        id: { in: [...new Set(groups.flatMap(({ axisIds }) => axisIds))] },
      },
      select: { id: true, code: true },
    });
    const axisCodes = new Map(axes.map(({ id, code }) => [id, code]));
    const optionCodes = new Map(options.map(({ id, code }) => [id, code]));
    const byId = new Map(groups.map((group) => [group.id, group]));
    const articles = new Map(records.map((row) => [row.id, row]));
    return variants.map(({ articleId, groupId, optionIds }) => {
      const group = requireFound(byId.get(groupId));
      return variantView(
        requireFound(articles.get(articleId)),
        group,
        optionExport(group.axisIds, optionIds, axisCodes, optionCodes),
        links.get(articleId),
      );
    });
  },
  async prepare(tx, scope, row, knownIdentity) {
    const { current, sku } = await currentArticle(
      tx,
      scope,
      row,
      knownIdentity,
    );
    const where = scopeWhere(scope);
    const membership = current
      ? requireFound(
          await tx.inventoryVariant.findFirst({
            where: { ...where, articleId: current.id },
          }),
          "ERP_TRANSFER_VARIANT_ARTICLE_REQUIRED",
        )
      : null;
    const groupCode =
      row.groupCode === undefined && membership
        ? undefined
        : variantGroupCode.parse(row.groupCode);
    const group = await tx.inventoryVariantGroup.findFirst({
      where: {
        ...where,
        ...(membership ? { id: membership.groupId } : { code: groupCode }),
      },
    });
    if (membership && (!group || (groupCode && group.code !== groupCode)))
      throw new DomainError("ERP_TRANSFER_VARIANT_GROUP_IMMUTABLE", 409);
    const oldOptions =
      group && membership
        ? await describeOptions(tx, scope, group, membership.optionIds)
        : undefined;
    const options =
      (row.options === undefined && membership) || row.options === oldOptions
        ? null
        : await resolveOptions(tx, scope, requireFound(row.options));
    const expectedOptions = options?.options ?? oldOptions;
    if (membership && expectedOptions !== oldOptions)
      throw new DomainError("ERP_TRANSFER_VARIANT_OPTIONS_IMMUTABLE", 409);
    if (options && group && !matchingAxes(options.axisIds, group.axisIds))
      throw new DomainError("ERP_TRANSFER_VARIANT_OPTIONS_INVALID", 422);
    const baseUnit =
      row.baseUnitCode === undefined && group
        ? undefined
        : unitCode.parse(row.baseUnitCode);
    const groupName =
      row.groupName === undefined && group
        ? undefined
        : requiredText(160).parse(row.groupName);
    if (
      group &&
      ((baseUnit !== undefined && group.baseUnitCode !== baseUnit) ||
        (groupName !== undefined && group.name !== groupName))
    )
      throw new DomainError("ERP_TRANSFER_VARIANT_GROUP_IMMUTABLE", 409);
    const groupInput = group
      ? null
      : createVariantGroupInput.parse({
          code: groupCode,
          name: groupName,
          baseUnitCode: baseUnit,
          axisIds: requireFound(options).axisIds,
        });
    if (groupInput) await readUnit(tx, scope, groupInput.baseUnitCode);
    const name =
      row.name === undefined && current
        ? undefined
        : requiredText(500).parse(row.name);
    const ean = nullable(row.ean);
    const active = booleanCell(row.active);
    supportedActivation(current, active);
    if (!current) await requireFreeSku(tx, scope, sku);
    if (ean !== undefined && current?.ean !== ean)
      await validatePrimaryGtin(tx, scope, ean, current?.id);
    if (!current && group && options) {
      const preview = await previewVariants(tx, scope, group.id, {
        selections: options.selection.map(({ definitionId, optionId }) => ({
          definitionId,
          optionIds: [optionId],
        })),
      });
      if (preview.candidates[0]?.existingArticleId)
        throw new DomainError("INVENTORY_VARIANT_COMBINATION_CONFLICT", 409);
    }
    const categories = await prepareArticleCategories(
      tx,
      scope,
      row,
      current?.id,
    );
    const before =
      current &&
      variantView(
        current,
        requireFound(group),
        requireFound(oldOptions),
        categories.prior,
      );
    const after = overlay(before, {
      sku,
      name,
      ean,
      groupCode: group?.code ?? groupCode,
      groupName: group?.name ?? groupName,
      baseUnitCode: group?.baseUnitCode ?? baseUnit,
      options: expectedOptions,
      active: active ?? (current ? undefined : false),
      ...categories.proposed,
    });
    const diff = changes(before, after);
    const patch = defined({
      name: diff.name !== undefined ? name : undefined,
      ean: diff.ean !== undefined ? ean : undefined,
      ...categories.update(diff),
    });
    const update =
      current && Object.keys(patch).length
        ? patchArticleInput.parse({ version: current.version, ...patch })
        : null;
    return {
      key:
        current?.id ??
        JSON.stringify([group?.code ?? groupCode, expectedOptions]),
      recordId: current?.id,
      command: {
        sku: normalizeInventorySku(sku),
        ean: ean && current?.ean !== ean ? inventoryLookupKey(ean) : undefined,
        group: group?.code ?? requireFound(groupCode),
        config: groupInput ? JSON.stringify(groupInput) : undefined,
        newArticle: !current,
      },
      revision: JSON.stringify([
        current?.version,
        group?.id,
        group?.version,
        categories.revision,
      ]),
      before,
      after,
      apply: async () => {
        if (current) {
          if (update) await patchArticle(tx, scope, current.id, update);
          return current.id;
        }
        let target = group;
        if (!target && groupInput) {
          target = await tx.inventoryVariantGroup.findFirst({
            where: { ...where, code: groupInput.code },
          });
          if (
            target &&
            (target.name !== groupInput.name ||
              target.baseUnitCode !== groupInput.baseUnitCode ||
              !matchingAxes(target.axisIds, groupInput.axisIds))
          )
            throw new DomainError("ERP_TRANSFER_VARIANT_GROUP_IMMUTABLE", 409);
          if (!target) {
            const created = await createVariantGroup(tx, scope, groupInput);
            target = requireFound(
              await tx.inventoryVariantGroup.findFirst({
                where: { ...where, id: created.group.id },
              }),
            );
          }
        }
        const targetGroup = requireFound(target);
        const assignCategories = Object.keys(categories.links).length > 0;
        const result = await applyVariants(
          tx,
          scope,
          targetGroup.id,
          applyVariantsInput.parse({
            version: targetGroup.version,
            activate: active && !assignCategories,
            variants: [
              { sku, name, ean, optionIds: requireFound(options).optionIds },
            ],
          }),
        );
        const variant = requireFound(result.variants[0]);
        if (assignCategories && variant.created) {
          const article = requireFound(
            await tx.inventoryArticle.findFirst({
              where: { ...where, id: variant.articleId },
              select: { version: true },
            }),
          );
          await patchArticle(
            tx,
            scope,
            variant.articleId,
            patchArticleInput.parse({
              version: article.version,
              ...categories.links,
            }),
          );
          if (active) await activateNewArticle(tx, scope, variant.articleId);
        }
        return variant.articleId;
      },
    };
  },
};

type Source = Prisma.PurchasingSupplierSourceGetPayload<object>;
const sourceView = (record: Source, number: string, sku: string) =>
  cells({
    orbitId: record.id,
    supplierNumber: number,
    articleSku: sku,
    supplierSku: record.supplierSku,
    supplierLabel: record.supplierLabel,
    leadTimeDays: record.leadTimeDays,
    productUrl: record.productUrl,
    packagingUnitCode: record.packagingUnitCode,
    active: record.active,
  });

export async function sourceSupplierReference(
  tx: DbTx,
  scope: Scope,
  row: TransferRow,
  existingId?: string,
) {
  const sourceId = row.supplierSourceId?.trim();
  const sourceSystem = row.supplierSourceSystem?.trim();
  if (Boolean(sourceId) !== Boolean(sourceSystem))
    throw new DomainError("ERP_TRANSFER_SUPPLIER_SOURCE_ID_REQUIRED", 422);
  const external =
    sourceId && sourceSystem
      ? requireFound(
          await tx.erpTransferIdentity.findFirst({
            where: {
              ...scopeWhere(scope),
              dataset: "suppliers",
              sourceSystem,
              sourceId,
            },
            select: { recordId: true },
          }),
          "ERP_TRANSFER_SUPPLIER_REFERENCE_NOT_FOUND",
        ).recordId
      : undefined;
  const explicit = row.supplierOrbitId || undefined;
  const id = identity({ orbitId: explicit ?? "" }, external);
  if (!row.supplierNumber && !id && !existingId)
    throw new DomainError("ERP_TRANSFER_SUPPLIER_REFERENCE_REQUIRED", 422);
  return requireFound(
    await readProfile(
      tx,
      scope,
      { orbitId: id ?? existingId ?? "", number: row.supplierNumber ?? "" },
      undefined,
      "supplier",
    ),
    "ERP_TRANSFER_SUPPLIER_REFERENCE_NOT_FOUND",
  );
}

const supplierArticles: TransferAdapter = {
  identityField: "orbitId",
  fields: [
    orbitIdField,
    { key: "supplierNumber", label: "Orbit supplier number" },
    { key: "supplierOrbitId", label: "Orbit supplier ID" },
    { key: "supplierSourceSystem", label: "Supplier source system" },
    { key: "supplierSourceId", label: "Supplier external record ID" },
    { key: "articleSku", label: "Article or variant SKU" },
    { key: "supplierSku", label: "Supplier article number" },
    { key: "supplierLabel", label: "Supplier article name" },
    { key: "leadTimeDays", label: "Lead time in days" },
    { key: "productUrl", label: "Product URL" },
    { key: "packagingUnitCode", label: "Packaging unit code" },
    { key: "active", label: "Active" },
  ],
  permissions: [
    purchasingAccess,
    { ...inventoryAccess, write: INVENTORY_READ },
  ],
  async validateBatch(_tx, _scope, rows) {
    return duplicateCommands(
      rows,
      z.object({ scopedSku: z.string() }),
      ({ scopedSku }) => scopedSku,
      "SUPPLIER_SKU_CONFLICT",
    );
  },
  async list(tx, scope) {
    const where = scopeWhere(scope);
    const rows = exportRows(
      await tx.purchasingSupplierSource.findMany({
        where,
        orderBy: [
          { supplierId: "asc" },
          { supplierSkuNormalized: "asc" },
          { id: "asc" },
        ],
        take: exportLimit + 1,
      }),
    );
    const [sources, articles] = await Promise.all([
      tx.purchasingSupplier.findMany({
        where: {
          ...where,
          id: { in: [...new Set(rows.map(({ supplierId }) => supplierId))] },
        },
      }),
      tx.inventoryArticle.findMany({
        where: {
          ...where,
          id: { in: [...new Set(rows.map(({ articleId }) => articleId))] },
        },
        select: { id: true, sku: true },
      }),
    ]);
    const supplierById = new Map(
      sources.map((source) => [source.id, referenceNumber(source)]),
    );
    const skuById = new Map(articles.map(({ id, sku }) => [id, sku]));
    return rows.map((row) =>
      sourceView(
        row,
        requireFound(supplierById.get(row.supplierId)),
        requireFound(skuById.get(row.articleId)),
      ),
    );
  },
  async prepare(tx, scope, row, knownIdentity) {
    const where = scopeWhere(scope);
    const id = identity(row, knownIdentity);
    const keyed = id
      ? requireFound(
          await tx.purchasingSupplierSource.findFirst({
            where: { ...where, id },
          }),
        )
      : null;
    const supplier = await sourceSupplierReference(
      tx,
      scope,
      row,
      keyed?.supplierId,
    );
    const articleId =
      row.articleSku || !keyed
        ? requireFound(
            await articleForSku(tx, scope, inventoryCode.parse(row.articleSku)),
          )
        : keyed.articleId;
    if (
      keyed &&
      (keyed.supplierId !== supplier.id || keyed.articleId !== articleId)
    )
      throw new DomainError("ERP_TRANSFER_IDENTITY_IMMUTABLE", 409);
    const article = requireFound(
      await tx.inventoryArticle.findFirst({
        where: { ...where, id: articleId },
        select: { sku: true, version: true },
      }),
    );
    const current =
      keyed ??
      (await tx.purchasingSupplierSource.findFirst({
        where: { ...where, supplierId: supplier.id, articleId },
      }));
    const data = defined({
      supplierSku:
        row.supplierSku === undefined && current
          ? undefined
          : requiredText(160).parse(row.supplierSku),
      supplierLabel: nullable(row.supplierLabel),
      leadTimeDays:
        row.leadTimeDays === "" ? null : integerCell(row.leadTimeDays),
      productUrl: nullable(row.productUrl),
      packagingUnitCode: nullable(row.packagingUnitCode),
    });
    const active = booleanCell(row.active);
    const before =
      current && sourceView(current, referenceNumber(supplier), article.sku);
    const after = overlay(before, {
      supplierNumber: referenceNumber(supplier),
      articleSku: article.sku,
      ...data,
      active: active ?? (current ? undefined : true),
    });
    const diff = changes(before, after);
    const patch = defined({
      ...Object.fromEntries(
        Object.entries(data).filter(([field]) => diff[field] !== undefined),
      ),
      active: diff.active !== undefined ? active : undefined,
    });
    const update =
      current && Object.keys(patch).length
        ? purchaseSchemas.patchSource.parse({
            version: current.version,
            ...patch,
          })
        : null;
    const create = current
      ? null
      : purchaseSchemas.createArticleSupplierSource.parse({
          articleId,
          ...data,
        });
    if (
      !current ||
      (active && !current.active) ||
      (diff.packagingUnitCode && data.packagingUnitCode)
    ) {
      if (!supplier.active)
        throw new DomainError("ERP_TRANSFER_SUPPLIER_INACTIVE", 409);
      await requirePurchasableArticle(tx, scope, articleId);
    }
    if (diff.packagingUnitCode && data.packagingUnitCode) {
      if (current && !(active ?? current.active))
        throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
      const { items } = await getArticlePackagingOptions(tx, scope, articleId);
      if (!items.some(({ unitCode }) => unitCode === data.packagingUnitCode))
        throw new DomainError("SUPPLIER_PACKAGING_UNIT_UNAVAILABLE", 422);
    }
    if (diff.supplierSku && data.supplierSku) {
      const normalized = data.supplierSku.normalize("NFC").toLowerCase();
      if (normalized.length > 200)
        throw new DomainError("SUPPLIER_SKU_INVALID", 422);
      if (
        await tx.purchasingSupplierSource.findFirst({
          where: {
            ...where,
            supplierId: supplier.id,
            supplierSkuNormalized: normalized,
            ...(current && { id: { not: current.id } }),
          },
          select: { id: true },
        })
      )
        throw new DomainError("SUPPLIER_SKU_CONFLICT", 409);
    }
    return {
      key: current?.id ?? JSON.stringify([supplier.id, articleId]),
      recordId: current?.id,
      command:
        diff.supplierSku && data.supplierSku
          ? {
              scopedSku: JSON.stringify([
                supplier.id,
                data.supplierSku.normalize("NFC").toLowerCase(),
              ]),
            }
          : undefined,
      revision: `${current?.version ?? ""}:${supplier.version}:${article.version}`,
      before,
      after,
      apply: async () => {
        if (current) {
          if (update)
            await updateSource(tx, scope, supplier.id, current.id, update);
          return current.id;
        }
        const result = await registerArticleSource(
          tx,
          scope,
          supplier.id,
          requireFound(create),
        );
        if (active === false)
          await updateSource(tx, scope, supplier.id, result.id, {
            version: result.version,
            active,
          });
        return result.id;
      },
    };
  },
};

export const masterAdapters: Partial<Record<Dataset, TransferAdapter>> = {
  customerGroups,
  customers,
  suppliers,
  categories,
  articles,
  variants,
  supplierArticles,
};
