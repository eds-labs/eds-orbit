import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createPartnerIdentity,
  partnerIdentityProjection,
  requirePartnerIdentity,
} from "../crm/contract.ts";
import { audit, DomainError } from "../../shared.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import { listDirectoryPage } from "./directory.ts";
import type {
  AddressInput,
  BrandCreate,
  BrandPatch,
  BrandQuery,
  BrandRow,
  ContactInput,
  ManufacturerCreate,
  ManufacturerPatch,
  ManufacturerQuery,
  ManufacturerRow,
} from "./manufacturer-schemas.ts";

const scopeFields = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const manufacturerSorts = {
  name: Prisma.sql`lower("name")`,
  partnerName: Prisma.sql`lower("partnerName")`,
  countryCode: Prisma.sql`"countryCode"`,
  email: Prisma.sql`lower("email")`,
  phone: Prisma.sql`"phone"`,
  articleCount: Prisma.sql`"articleCount"`,
  brandCount: Prisma.sql`"brandCount"`,
  active: Prisma.sql`"active"`,
} satisfies Record<ManufacturerQuery["sort"], Prisma.Sql>;
const brandSorts = {
  name: Prisma.sql`lower("name")`,
  ownerName: Prisma.sql`lower("ownerName")`,
  articleCount: Prisma.sql`"articleCount"`,
  manufacturerCount: Prisma.sql`"manufacturerCount"`,
  active: Prisma.sql`"active"`,
} satisfies Record<BrandQuery["sort"], Prisma.Sql>;
const contactsProjection = {
  id: true,
  kind: true,
  name: true,
  department: true,
  jobTitle: true,
  email: true,
  phone: true,
  preferred: true,
} as const;
const addressesProjection = {
  id: true,
  kind: true,
  street: true,
  houseNumber: true,
  extra: true,
  postalCode: true,
  city: true,
  region: true,
  countryCode: true,
} as const;

function manufacturerRows(
  s: Scope,
  filter: Pick<ManufacturerQuery, "q" | "active" | "brandId">,
  id?: string,
) {
  const { workspaceId: workspace, projectId: project } = s;
  return Prisma.sql`
    WITH partner_names AS (${partnerIdentityProjection(s)})
    SELECT m.id, m."partnerId", p.name AS "partnerName",
      coalesce(m."displayName", p.name) AS name,
      m."displayName", m.website, m.description, m.active, m."responsibleUserId",
      m."logoFileId", m.version, m."createdAt", m."updatedAt",
      address."countryCode", contact.email, contact.phone,
      (SELECT count(*)::int FROM "InventoryArticle" a
        WHERE a."workspaceId"=m."workspaceId" AND a."projectId"=m."projectId" AND a."manufacturerId"=m.id) AS "articleCount",
      (SELECT count(*)::int FROM "InventoryManufacturerBrand" link
        WHERE link."workspaceId"=m."workspaceId" AND link."projectId"=m."projectId" AND link."manufacturerId"=m.id) AS "brandCount"
    FROM "InventoryManufacturer" m
    JOIN partner_names p ON p.id=m."partnerId"
    LEFT JOIN LATERAL (
      SELECT a."countryCode" FROM "BusinessPartnerAddress" a
      WHERE a."projectId"=m."projectId" AND a."workspaceId"=m."workspaceId" AND a."partnerId"=m."partnerId" AND a.audience='inventory'
      ORDER BY CASE a.kind WHEN 'business' THEN 0 WHEN 'registered' THEN 1 ELSE 2 END, a.id LIMIT 1
    ) address ON true
    LEFT JOIN LATERAL (
      SELECT c.email, c.phone FROM "BusinessPartnerContact" c
      WHERE c."projectId"=m."projectId" AND c."workspaceId"=m."workspaceId" AND c."partnerId"=m."partnerId" AND c.audience='inventory'
      ORDER BY c.preferred DESC, CASE c.kind WHEN 'general' THEN 0 WHEN 'contact' THEN 1 ELSE 2 END, c.id LIMIT 1
    ) contact ON true
    WHERE m."workspaceId"=${workspace}::uuid AND m."projectId"=${project}::uuid
      ${id ? Prisma.sql`AND m.id=${id}::uuid` : Prisma.empty}
      ${filter.active === undefined ? Prisma.empty : Prisma.sql`AND m.active=${filter.active === "true"}`}
      ${
        filter.brandId === undefined
          ? Prisma.empty
          : Prisma.sql`AND EXISTS (
        SELECT FROM "InventoryManufacturerBrand" link
        WHERE link."workspaceId"=m."workspaceId" AND link."projectId"=m."projectId"
          AND link."manufacturerId"=m.id AND link."brandId"=${filter.brandId}::uuid
      )`
      }
      ${
        filter.q
          ? Prisma.sql`AND (
        strpos(lower(p.name), lower(${filter.q}))>0
        OR strpos(lower(m."displayName"), lower(${filter.q}))>0
        OR EXISTS (SELECT FROM "BusinessPartnerAddress" a WHERE a."projectId"=m."projectId"
          AND a."workspaceId"=m."workspaceId" AND a."partnerId"=m."partnerId" AND a.audience='inventory'
          AND strpos(lower(concat_ws(' ',a.city,a."countryCode")),lower(${filter.q}))>0)
        OR EXISTS (SELECT FROM "BusinessPartnerContact" c WHERE c."projectId"=m."projectId"
          AND c."workspaceId"=m."workspaceId" AND c."partnerId"=m."partnerId" AND c.audience='inventory'
          AND strpos(lower(concat_ws(' ',c.name,c.email,c.phone)),lower(${filter.q}))>0)
      )`
          : Prisma.empty
      }
  `;
}

function brandRows(
  s: Scope,
  filter: Pick<BrandQuery, "q" | "active" | "manufacturerId">,
  id?: string,
) {
  const { workspaceId: workspace, projectId: project } = s;
  return Prisma.sql`
    WITH partner_names AS (${partnerIdentityProjection(s)})
    SELECT b.id, b.name, b."ownerPartnerId", p.name AS "ownerName", b."logoFileId",
      b.website, b.description, b.active, b.version, b."createdAt", b."updatedAt",
      (SELECT count(*)::int FROM "InventoryArticle" a
        WHERE a."workspaceId"=b."workspaceId" AND a."projectId"=b."projectId" AND a."brandId"=b.id) AS "articleCount",
      (SELECT count(*)::int FROM "InventoryManufacturerBrand" link
        WHERE link."workspaceId"=b."workspaceId" AND link."projectId"=b."projectId" AND link."brandId"=b.id) AS "manufacturerCount"
    FROM "InventoryBrand" b
    LEFT JOIN partner_names p ON p.id=b."ownerPartnerId"
    WHERE b."workspaceId"=${workspace}::uuid AND b."projectId"=${project}::uuid
      ${id ? Prisma.sql`AND b.id=${id}::uuid` : Prisma.empty}
      ${filter.active === undefined ? Prisma.empty : Prisma.sql`AND b.active=${filter.active === "true"}`}
      ${
        filter.manufacturerId === undefined
          ? Prisma.empty
          : Prisma.sql`AND EXISTS (
        SELECT FROM "InventoryManufacturerBrand" link
        WHERE link."workspaceId"=b."workspaceId" AND link."projectId"=b."projectId"
          AND link."brandId"=b.id AND link."manufacturerId"=${filter.manufacturerId}::uuid
      )`
      }
      ${
        filter.q
          ? Prisma.sql`AND (strpos(lower(b.name), lower(${filter.q}))>0
        OR strpos(lower(p.name), lower(${filter.q}))>0)`
          : Prisma.empty
      }
  `;
}

export const listManufacturers = (
  tx: DbTx,
  s: Scope,
  query: ManufacturerQuery,
) =>
  listDirectoryPage<ManufacturerRow>(
    tx,
    manufacturerRows(s, query),
    manufacturerSorts[query.sort],
    query,
  );
export const listBrands = (tx: DbTx, s: Scope, query: BrandQuery) =>
  listDirectoryPage<BrandRow>(
    tx,
    brandRows(s, query),
    brandSorts[query.sort],
    query,
  );

export async function manufacturerDetails(tx: DbTx, s: Scope, id: string) {
  const [manufacturer] = await tx.$queryRaw<ManufacturerRow[]>(
    manufacturerRows(s, { q: "" }, id),
  );
  if (!manufacturer) throw new DomainError("NOT_FOUND", 404);
  const scoped = scopeFields(s);
  const partner = {
    ...scoped,
    partnerId: manufacturer.partnerId,
    audience: "inventory",
  };
  const [addresses, contacts, brands] = await Promise.all([
    tx.businessPartnerAddress.findMany({
      where: partner,
      select: addressesProjection,
      orderBy: [{ kind: "asc" }, { id: "asc" }],
    }),
    tx.businessPartnerContact.findMany({
      where: partner,
      select: contactsProjection,
      orderBy: [{ preferred: "desc" }, { kind: "asc" }, { id: "asc" }],
    }),
    tx.inventoryManufacturerBrand.findMany({
      where: { ...scoped, manufacturerId: id },
      select: { brandId: true },
      orderBy: { brandId: "asc" },
    }),
  ]);
  return {
    ...manufacturer,
    addresses,
    contacts,
    brandIds: brands.map(({ brandId }) => brandId),
  };
}

export async function brandDetails(tx: DbTx, s: Scope, id: string) {
  const [brand] = await tx.$queryRaw<BrandRow[]>(brandRows(s, { q: "" }, id));
  if (!brand) throw new DomainError("NOT_FOUND", 404);
  const manufacturers = await tx.inventoryManufacturerBrand.findMany({
    where: { ...scopeFields(s), brandId: id },
    select: { manufacturerId: true },
    orderBy: { manufacturerId: "asc" },
  });
  return {
    ...brand,
    manufacturerIds: manufacturers.map(({ manufacturerId }) => manufacturerId),
  };
}

/** Only members who can use the Inventory record can become responsible. */
export async function manufacturerMembers(s: Scope) {
  const members = await moduleMembers(s, "inventory");
  return members
    .filter(({ role }) => role === "owner" || role === "editor")
    .map(({ userId, name }) => ({ userId, name }));
}
async function checkResponsible(s: Scope, id?: string | null) {
  if (id && !(await manufacturerMembers(s)).some(({ userId }) => userId === id))
    throw new DomainError("MODULE_MEMBER_INVALID", 422);
}

function suppliedIds(
  rows: { id?: string }[],
  existing: { id: string }[],
  code: string,
) {
  const current = new Set(existing.map(({ id }) => id));
  const submitted = rows.flatMap(({ id }) => (id === undefined ? [] : [id]));
  if (submitted.some((id) => !current.has(id)))
    throw new DomainError(code, 422);
  return submitted;
}

async function replaceAddresses(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  rows: AddressInput[],
) {
  const where = { ...scopeFields(s), partnerId, audience: "inventory" };
  const prior = await tx.businessPartnerAddress.findMany({
    where,
    select: { id: true },
  });
  const keep = suppliedIds(rows, prior, "PARTNER_ADDRESS_INVALID");
  const removed = prior
    .filter(({ id }) => !keep.includes(id))
    .map(({ id }) => id);
  if (
    removed.length &&
    (await tx.inventoryProductSafety.findFirst({
      where: { ...scopeFields(s), partnerId, addressId: { in: removed } },
      select: { articleId: true },
    }))
  )
    throw new DomainError("SAFETY_PARTNER_REFERENCE_IN_USE", 409);

  await tx.businessPartnerAddress.deleteMany({
    where: { ...where, id: { notIn: keep } },
  });
  for (const { id, houseNumber, extra, region, ...address } of rows) {
    const data = {
      ...address,
      houseNumber: houseNumber ?? null,
      extra: extra ?? null,
      region: region ?? null,
    };
    if (id)
      await tx.businessPartnerAddress.updateMany({
        where: { ...where, id },
        data,
      });
    else
      await tx.businessPartnerAddress.create({
        data: { ...ids(s), partnerId, ...data },
      });
  }
}

async function replaceContacts(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  rows: ContactInput[],
) {
  const where = { ...scopeFields(s), partnerId, audience: "inventory" };
  const prior = await tx.businessPartnerContact.findMany({
    where,
    select: { id: true, preferred: true },
  });
  const keep = suppliedIds(rows, prior, "PARTNER_CONTACT_INVALID");
  const removed = prior
    .filter(({ id }) => !keep.includes(id))
    .map(({ id }) => id);
  if (
    removed.length &&
    (await tx.inventoryProductSafety.findFirst({
      where: { ...scopeFields(s), partnerId, contactId: { in: removed } },
      select: { articleId: true },
    }))
  )
    throw new DomainError("SAFETY_PARTNER_REFERENCE_IN_USE", 409);

  await tx.businessPartnerContact.deleteMany({
    where: { ...where, id: { notIn: keep } },
  });
  const previous = prior.find(({ preferred }) => preferred);
  const next = rows.find(({ preferred }) => preferred);
  if (previous && keep.includes(previous.id) && previous.id !== next?.id)
    await tx.businessPartnerContact.updateMany({
      where: { ...where, id: previous.id },
      data: { preferred: false },
    });
  for (const {
    id,
    name,
    department,
    jobTitle,
    email,
    phone,
    kind,
    preferred,
  } of rows) {
    const data = {
      kind,
      preferred,
      name: name ?? null,
      department: department ?? null,
      jobTitle: jobTitle ?? null,
      email: email ?? null,
      phone: phone ?? null,
    };
    if (id)
      await tx.businessPartnerContact.updateMany({
        where: { ...where, id },
        data,
      });
    else
      await tx.businessPartnerContact.create({
        data: { ...ids(s), partnerId, ...data },
      });
  }
}

async function replaceManufacturerBrands(
  tx: DbTx,
  s: Scope,
  manufacturerId: string,
  active: boolean,
  requested: string[],
) {
  const where = { ...scopeFields(s), manufacturerId };
  const existing = new Set(
    (
      await tx.inventoryManufacturerBrand.findMany({
        where,
        select: { brandId: true },
      })
    ).map(({ brandId }) => brandId),
  );
  const add = requested.filter((brandId) => !existing.has(brandId));
  if (add.length) {
    const brands = await tx.inventoryBrand.findMany({
      where: { ...scopeFields(s), id: { in: add } },
      select: { active: true },
    });
    if (brands.length !== add.length)
      throw new DomainError("INVENTORY_BRAND_INVALID", 422);
    if (!active || brands.some((brand) => !brand.active))
      throw new DomainError("INVENTORY_IDENTITY_INACTIVE", 409);
    await tx.inventoryManufacturerBrand.createMany({
      data: add.map((brandId) => ({ ...where, brandId })),
    });
  }
  await tx.inventoryManufacturerBrand.deleteMany({
    where: { ...where, brandId: { notIn: requested } },
  });
  const changed = [
    ...add,
    ...[...existing].filter((brandId) => !requested.includes(brandId)),
  ];
  if (changed.length)
    await tx.inventoryBrand.updateMany({
      where: { ...scopeFields(s), id: { in: changed } },
      data: { version: { increment: 1 } },
    });
}

async function replaceBrandManufacturers(
  tx: DbTx,
  s: Scope,
  brandId: string,
  active: boolean,
  requested: string[],
) {
  const where = { ...scopeFields(s), brandId };
  const existing = new Set(
    (
      await tx.inventoryManufacturerBrand.findMany({
        where,
        select: { manufacturerId: true },
      })
    ).map(({ manufacturerId }) => manufacturerId),
  );
  const add = requested.filter(
    (manufacturerId) => !existing.has(manufacturerId),
  );
  if (add.length) {
    const manufacturers = await tx.inventoryManufacturer.findMany({
      where: { ...scopeFields(s), id: { in: add } },
      select: { active: true },
    });
    if (manufacturers.length !== add.length)
      throw new DomainError("INVENTORY_MANUFACTURER_INVALID", 422);
    if (!active || manufacturers.some((manufacturer) => !manufacturer.active))
      throw new DomainError("INVENTORY_IDENTITY_INACTIVE", 409);
    await tx.inventoryManufacturerBrand.createMany({
      data: add.map((manufacturerId) => ({ ...where, manufacturerId })),
    });
  }
  await tx.inventoryManufacturerBrand.deleteMany({
    where: { ...where, manufacturerId: { notIn: requested } },
  });
  const changed = [
    ...add,
    ...[...existing].filter(
      (manufacturerId) => !requested.includes(manufacturerId),
    ),
  ];
  if (changed.length)
    await tx.inventoryManufacturer.updateMany({
      where: { ...scopeFields(s), id: { in: changed } },
      data: { version: { increment: 1 } },
    });
}

export async function addManufacturer(
  tx: DbTx,
  s: Scope,
  input: ManufacturerCreate,
) {
  const {
    partnerId,
    partnerName,
    confirmDistinctPartner,
    addresses,
    contacts,
    brandIds,
    ...data
  } = input;
  const partner =
    partnerId === undefined
      ? await createPartnerIdentity(
          tx,
          s,
          partnerName!,
          confirmDistinctPartner === true,
        )
      : await requirePartnerIdentity(tx, s, partnerId);
  if (
    await tx.inventoryManufacturer.findFirst({
      where: { ...scopeFields(s), partnerId: partner.id },
      select: { id: true },
    })
  )
    throw new DomainError("INVENTORY_MANUFACTURER_EXISTS", 409);
  await checkResponsible(s, data.responsibleUserId);
  const manufacturer = await tx.inventoryManufacturer.create({
    data: { ...ids(s), ...data, partnerId: partner.id },
    select: { id: true, active: true },
  });
  if (addresses !== undefined)
    await replaceAddresses(tx, s, partner.id, addresses);
  if (contacts !== undefined)
    await replaceContacts(tx, s, partner.id, contacts);
  if (brandIds !== undefined)
    await replaceManufacturerBrands(
      tx,
      s,
      manufacturer.id,
      manufacturer.active,
      brandIds,
    );
  await audit(tx, s, "inventory.manufacturer.created", manufacturer.id, {
    partnerId: partner.id,
  });
  return manufacturerDetails(tx, s, manufacturer.id);
}

export async function updateManufacturer(
  tx: DbTx,
  s: Scope,
  id: string,
  input: ManufacturerPatch,
) {
  const { version, addresses, contacts, brandIds, ...data } = input;
  const where = { ...scopeFields(s), id };
  const current = await tx.inventoryManufacturer.findFirst({
    where,
    select: {
      partnerId: true,
      active: true,
      responsibleUserId: true,
      version: true,
    },
  });
  if (!current) throw new DomainError("NOT_FOUND", 404);
  if (current.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (data.responsibleUserId !== current.responsibleUserId)
    await checkResponsible(s, data.responsibleUserId);
  const updated = await tx.inventoryManufacturer.updateMany({
    where: { ...where, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  if (addresses !== undefined)
    await replaceAddresses(tx, s, current.partnerId, addresses);
  if (contacts !== undefined)
    await replaceContacts(tx, s, current.partnerId, contacts);
  if (brandIds !== undefined)
    await replaceManufacturerBrands(
      tx,
      s,
      id,
      data.active ?? current.active,
      brandIds,
    );
  await audit(tx, s, "inventory.manufacturer.updated", id, {
    fields: Object.keys(input).filter((key) => key !== "version"),
  });
  return manufacturerDetails(tx, s, id);
}

async function checkBrandName(
  tx: DbTx,
  s: Scope,
  name: string,
  exclude?: string,
) {
  const [found] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "InventoryBrand"
    WHERE "workspaceId"=${s.workspaceId}::uuid AND "projectId"=${s.projectId}::uuid
      AND lower(btrim(name))=lower(btrim(${name}))
      ${exclude ? Prisma.sql`AND id<>${exclude}::uuid` : Prisma.empty}
    LIMIT 1
  `;
  if (found) throw new DomainError("INVENTORY_BRAND_NAME_CONFLICT", 409);
}

export async function addBrand(tx: DbTx, s: Scope, input: BrandCreate) {
  const { manufacturerIds, ...data } = input;
  await checkBrandName(tx, s, data.name);
  if (data.ownerPartnerId)
    await requirePartnerIdentity(tx, s, data.ownerPartnerId);
  const brand = await tx.inventoryBrand.create({
    data: { ...ids(s), ...data },
    select: { id: true, active: true },
  });
  if (manufacturerIds !== undefined)
    await replaceBrandManufacturers(
      tx,
      s,
      brand.id,
      brand.active,
      manufacturerIds,
    );
  await audit(tx, s, "inventory.brand.created", brand.id);
  return brandDetails(tx, s, brand.id);
}

export async function updateBrand(
  tx: DbTx,
  s: Scope,
  id: string,
  input: BrandPatch,
) {
  const { version, manufacturerIds, ...data } = input;
  const where = { ...scopeFields(s), id };
  const current = await tx.inventoryBrand.findFirst({
    where,
    select: { active: true, version: true },
  });
  if (!current) throw new DomainError("NOT_FOUND", 404);
  if (current.version !== version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (data.name !== undefined) await checkBrandName(tx, s, data.name, id);
  if (data.ownerPartnerId)
    await requirePartnerIdentity(tx, s, data.ownerPartnerId);
  const updated = await tx.inventoryBrand.updateMany({
    where: { ...where, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  if (manufacturerIds !== undefined)
    await replaceBrandManufacturers(
      tx,
      s,
      id,
      data.active ?? current.active,
      manufacturerIds,
    );
  await audit(tx, s, "inventory.brand.updated", id, {
    fields: Object.keys(input).filter((key) => key !== "version"),
  });
  return brandDetails(tx, s, id);
}
