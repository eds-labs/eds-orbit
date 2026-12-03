import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

type Person = "owner" | "editor" | "viewer";
type Method = "GET" | "POST" | "PATCH" | "PUT";
type Ref = { id: string; name: string };
type Address = {
  id: string;
  kind: string;
  street: string;
  houseNumber: string | null;
  extra: string | null;
  postalCode: string;
  city: string;
  region: string | null;
  countryCode: string;
};
type Contact = {
  id: string;
  kind: string;
  name: string | null;
  department: string | null;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferred: boolean;
};
type Manufacturer = Ref & {
  partnerId: string;
  partnerName: string;
  displayName: string | null;
  active: boolean;
  version: number;
  addresses: Address[];
  contacts: Contact[];
  brandIds: string[];
  articleCount: number;
  brandCount: number;
  responsibleUserId: string | null;
};
type Brand = Ref & {
  ownerPartnerId: string | null;
  ownerName: string | null;
  manufacturerIds: string[];
  active: boolean;
  version: number;
  articleCount: number;
  manufacturerCount: number;
};
type Article = Ref & {
  sku: string;
  ean: string | null;
  version: number;
  manufacturerId: string | null;
  brandId: string | null;
  manufacturer: (Ref & { active: boolean }) | null;
  brand: (Ref & { active: boolean }) | null;
  manufacturerPartNumber: string | null;
  brandManufacturerMismatch: boolean;
  categoryIds: string[];
  primaryCategoryId: string | null;
};
type ArticlePage = {
  items: (Ref & {
    manufacturerName: string | null;
    brandName: string | null;
    manufacturerPartNumber: string | null;
    primaryCategoryName: string | null;
  })[];
  total: number;
  mpnAmbiguous: boolean;
};

const address = {
  kind: "registered",
  street: "Synthetic way",
  houseNumber: "42a",
  extra: "Receiving",
  postalCode: "00101",
  city: "Fixture town",
  region: "Nord",
  countryCode: "DE",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory manufacturer directory and shared article HTTP contract",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let sibling: string;
    let disabled: string;
    let foreign: string;
    const users = new Map<
      Person,
      { id: string; cookie: string; email: string }
    >();
    const orgs: string[] = [];

    function request(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${route}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(data ? { payload: data } : {}),
      });
    }
    function inventory(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return request(method, `/inventory${route}`, data, who, project);
    }
    async function success<T>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function failure(
      response: ReturnType<typeof request>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }
    const addManufacturer = (data: object, project = projectId) =>
      success<Manufacturer>(
        inventory("POST", "/manufacturers", data, "owner", project),
      );
    const addBrand = (data: object, project = projectId) =>
      success<Brand>(inventory("POST", "/brands", data, "owner", project));
    const readManufacturer = (id: string) =>
      success<Manufacturer>(inventory("GET", `/manufacturers/${id}`));
    const updateManufacturer = (maker: Manufacturer, data: object) =>
      success<Manufacturer>(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: maker.version,
          ...data,
        }),
      );
    const readBrand = (id: string) =>
      success<Brand>(inventory("GET", `/brands/${id}`));
    const addArticle = (sku: string, fields: object = {}) =>
      success<Article>(
        inventory("POST", "/articles", {
          sku,
          name: sku,
          baseUnitCode: "piece",
          ...fields,
        }),
      );
    const readArticle = (id: string) =>
      success<Article>(inventory("GET", `/articles/${id}`));
    const articlePage = (filters: Record<string, string>) =>
      success<ArticlePage>(
        inventory("GET", `/articles?${new URLSearchParams(filters)}`),
      );

    function seedPartner(
      name: string,
      normalizedName: string,
      roles: string[],
      project = projectId,
    ) {
      return scoped(workspaceId, project, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            roles,
            name,
            normalizedName,
            taxId: "PRIVATE-TAX-FIXTURE",
            emailDomains: ["private-accounting.invalid"],
            defaultAllocation: { fixture: "private-finance-allocation" },
          },
        }),
      );
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-directory-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic directory ${person}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.97.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          email,
          cookie: (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic directory organization",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      orgs.push(workspaceId);
      async function createProject(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: users.get(role)!.id,
                role,
              })),
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled,
            },
          }),
        );
        return id;
      }
      projectId = await createProject("Directory pilot", true);
      sibling = await createProject("Independent directory", true);
      disabled = await createProject("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: {
          name: "Foreign directory organization",
          projects: { create: { name: "Foreign directory" } },
        },
        include: { projects: true },
      });
      orgs.push(outsider.id);
      foreign = outsider.projects[0]!.id;
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: orgs } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("reuses customer and supplier identities while exposing only the shared partner projection", async () => {
      const customer = await seedPartner("Rotor Grid GmbH", "rotorgrid", [
        "customer",
      ]);
      const supplier = await seedPartner(
        "Bronze Machine GmbH",
        "bronzemachine",
        ["supplier"],
      );
      await scoped(workspaceId, projectId, async (tx) => {
        const company = await tx.crmCompany.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            counterpartyId: customer.id,
            name: "Private CRM company",
            externalKey: "private-customer",
          },
        });
        await tx.crmContact.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            companyId: company.id,
            name: "Private CRM contact",
            email: "private-crm@example.invalid",
          },
        });
      });
      for (const partner of [customer, supplier]) {
        const search = await success<{ items: Ref[] }>(
          inventory(
            "GET",
            `/manufacturer-partners?q=${encodeURIComponent(partner.normalizedName)}`,
          ),
        );
        expect(search).toEqual({
          items: [{ id: partner.id, name: partner.name }],
        });
        const maker = await addManufacturer({ partnerId: partner.id });
        expect(maker).toMatchObject({
          partnerId: partner.id,
          partnerName: partner.name,
          name: partner.name,
          contacts: [],
        });
        expect(JSON.stringify(maker)).not.toMatch(
          /PRIVATE-TAX-FIXTURE|private-accounting|private-finance|private-crm/,
        );
        await failure(
          inventory("POST", "/manufacturers", { partnerId: partner.id }),
          409,
          "INVENTORY_MANUFACTURER_EXISTS",
        );
      }
      await failure(
        inventory("POST", "/manufacturers", { partnerName: "Rotor Grid LLC" }),
        409,
        "PARTNER_NAME_CONFLICT",
      );
      const newMaker = await addManufacturer({
        partnerName: "New factory GmbH",
        displayName: "New factory",
      });
      expect(newMaker).toMatchObject({
        partnerName: "New factory GmbH",
        name: "New factory",
      });
      const duplicateName = await addManufacturer({
        partnerName: "Rotor Grid LLC",
        confirmDistinctPartner: true,
      });
      expect(duplicateName.partnerId).not.toBe(customer.id);
      await scoped(workspaceId, projectId, async (tx) => {
        expect(
          (
            await tx.financeCounterparty.findUniqueOrThrow({
              where: { id: customer.id },
            })
          ).roles,
        ).toEqual(["customer"]);
        expect(
          (
            await tx.financeCounterparty.findUniqueOrThrow({
              where: { id: supplier.id },
            })
          ).roles,
        ).toEqual(["supplier"]);
        expect(
          (
            await tx.financeCounterparty.findUniqueOrThrow({
              where: { id: newMaker.partnerId },
            })
          ).roles,
        ).toEqual([]);
        expect(
          await tx.financeCounterparty.count({
            where: { normalizedName: "rotorgrid" },
          }),
        ).toBe(2);
        expect(
          await tx.projectModule.findMany({
            select: { moduleId: true, enabled: true },
          }),
        ).toEqual([{ moduleId: "inventory", enabled: true }]);
      });
      await failure(
        request("GET", "/crm/counterparties"),
        404,
        "MODULE_DISABLED",
      );
    });

    it("updates typed addresses and contacts, limits responsible members, and detects stale writes", async () => {
      const members = await success<{
        items: { userId: string; name: string }[];
      }>(inventory("GET", "/manufacturer-members"));
      const eligible = [users.get("owner")!.id, users.get("editor")!.id];
      expect(members.items.map(({ userId }) => userId)).toEqual(
        expect.arrayContaining(eligible),
      );
      expect(members.items.map(({ userId }) => userId)).not.toContain(
        users.get("viewer")!.id,
      );
      for (const member of members.items)
        expect(Object.keys(member).sort()).toEqual(["name", "userId"]);
      expect(JSON.stringify(members)).not.toContain("@example.invalid");

      const general = {
        kind: "general",
        name: "Factory desk",
        department: "Operations",
        jobTitle: "Coordinator",
        email: "synthetic-main@example.invalid",
        phone: "+49 0123",
        preferred: true,
      };
      const support = {
        kind: "support",
        name: "Repair desk",
        email: "synthetic-repair@example.invalid",
        preferred: false,
      };
      const maker = await addManufacturer({
        partnerName: "Address fixture GmbH",
        responsibleUserId: users.get("editor")!.id,
        addresses: [address],
        contacts: [general, support],
        website: "https://factory.example.invalid",
        description: "Synthetic inventory profile",
      });
      expect(maker).toMatchObject({
        responsibleUserId: users.get("editor")!.id,
        addresses: [address],
        website: "https://factory.example.invalid",
        description: "Synthetic inventory profile",
        contacts: expect.arrayContaining(
          [general, support].map((row) => expect.objectContaining(row)),
        ),
      });
      const main = maker.contacts.find(({ kind }) => kind === "general")!;
      const repairs = maker.contacts.find(({ kind }) => kind === "support")!;
      const saved = await updateManufacturer(maker, {
        displayName: "Factory service",
        addresses: [
          { ...address, id: maker.addresses[0]!.id, city: "Updated city" },
        ],
        // Sending the new preferred contact first must not violate uniqueness.
        contacts: [
          { ...repairs, preferred: true },
          { ...main, preferred: false },
        ],
      });
      expect(saved).toMatchObject({
        id: maker.id,
        partnerId: maker.partnerId,
        name: "Factory service",
        website: "https://factory.example.invalid",
        description: "Synthetic inventory profile",
        addresses: [{ id: maker.addresses[0]!.id, city: "Updated city" }],
      });
      expect(
        saved.contacts.filter(({ preferred }) => preferred).map(({ id }) => id),
      ).toEqual([repairs.id]);
      await failure(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: maker.version,
          description: "stale",
        }),
        409,
        "VERSION_CONFLICT",
      );
      await failure(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: saved.version,
          responsibleUserId: users.get("viewer")!.id,
        }),
        422,
        "MODULE_MEMBER_INVALID",
      );
      await failure(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: saved.version,
          contacts: [
            { ...main, preferred: true },
            { ...repairs, preferred: true },
          ],
        }),
        400,
      );
      await failure(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: saved.version,
          addresses: [{ ...address, id: randomUUID() }],
        }),
        422,
        "PARTNER_ADDRESS_INVALID",
      );
      await failure(
        inventory("PATCH", `/manufacturers/${maker.id}`, {
          version: saved.version,
          website: "ftp://factory.example.invalid",
        }),
        400,
      );
      expect(await readManufacturer(maker.id)).toEqual(saved);
    });

    it("keeps a brand owner separate and protects the many-to-many links from stale edits", async () => {
      const ownerParty = await seedPartner("Trademarkes GmbH", "trademarkes", [
        "supplier",
      ]);
      const first = await addManufacturer({ partnerName: "Link factory A" });
      const second = await addManufacturer({ partnerName: "Link factory B" });
      const flagship = await addBrand({
        name: "Separate trademark",
        ownerPartnerId: ownerParty.id,
        manufacturerIds: [first.id, second.id],
      });
      const secondBrand = await addBrand({
        name: "Second trademark",
        manufacturerIds: [first.id],
      });
      expect(flagship).toMatchObject({
        ownerPartnerId: ownerParty.id,
        ownerName: ownerParty.name,
        manufacturerIds: expect.arrayContaining([first.id, second.id]),
        manufacturerCount: 2,
      });
      expect(flagship.manufacturerIds).not.toContain(ownerParty.id);
      expect((await readManufacturer(first.id)).brandIds).toEqual(
        expect.arrayContaining([flagship.id, secondBrand.id]),
      );
      expect((await readManufacturer(second.id)).brandIds).toEqual([
        flagship.id,
      ]);
      await failure(
        inventory("PATCH", `/manufacturers/${first.id}`, {
          version: first.version,
          brandIds: [],
        }),
        409,
        "VERSION_CONFLICT",
      );
      await failure(
        inventory("POST", "/brands", { name: "  separate TRADEMARK  " }),
        409,
        "INVENTORY_BRAND_NAME_CONFLICT",
      );
      expect(
        (await addBrand({ name: "Separate trademark" }, sibling)).id,
      ).not.toBe(flagship.id);
      const byManufacturer = await success<{ items: Brand[]; total: number }>(
        inventory("GET", `/brands?manufacturerId=${first.id}&sort=name`),
      );
      expect(byManufacturer.items.map(({ id }) => id)).toEqual([
        secondBrand.id,
        flagship.id,
      ]);
      expect(byManufacturer.total).toBe(2);
    });

    it("stores repeated textual MPNs, scopes exact filters, and preserves the primary category", async () => {
      const maker = await addManufacturer({
        partnerName: "MPN generator",
        displayName: "Generator fixture",
      });
      const another = await addManufacturer({
        partnerName: "Unrelated assembly works",
      });
      const brand = await addBrand({
        name: "Generator trademark",
        manufacturerIds: [maker.id],
      });
      const category = await success<Ref>(
        inventory("POST", "/categories", {
          name: "AP01.2 retained",
          parentId: null,
          sortOrder: 1,
        }),
      );
      const part = "00/AX+9-α";
      const first = await addArticle("MAKER-TEST-A", {
        manufacturerId: maker.id,
        brandId: brand.id,
        ean: "4006381333931",
      });
      const categorized = await success<Article>(
        inventory("PATCH", `/articles/${first.id}`, {
          version: first.version,
          categoryIds: [category.id],
          primaryCategoryId: category.id,
        }),
      );
      const saved = await success<Article>(
        inventory("PATCH", `/articles/${first.id}`, {
          version: categorized.version,
          manufacturerPartNumber: part,
        }),
      );
      expect(saved).toMatchObject({
        ean: "4006381333931",
        manufacturerPartNumber: part,
        manufacturer: { id: maker.id, name: maker.name, active: true },
        brand: { id: brand.id, name: brand.name, active: true },
        primaryCategoryId: category.id,
        categoryIds: [category.id],
        brandManufacturerMismatch: false,
      });
      const second = await addArticle("MAKER-TEST-B", {
        manufacturerId: maker.id,
        brandId: brand.id,
        manufacturerPartNumber: part,
      });
      const mismatch = await addArticle("MAKER-TEST-C", {
        manufacturerId: another.id,
        brandId: brand.id,
        manufacturerPartNumber: part,
      });
      expect(mismatch).toMatchObject({
        manufacturerId: another.id,
        brandId: brand.id,
        brandManufacturerMismatch: true,
      });
      const ownBrand = await addArticle("MAKER-TEST-D", { brandId: brand.id });
      expect(ownBrand).toMatchObject({
        manufacturerId: null,
        brandId: brand.id,
        brandManufacturerMismatch: false,
      });
      const filtered = await articlePage({
        manufacturerId: maker.id,
        brandId: brand.id,
        mpn: part,
        pageSize: "1",
      });
      expect(filtered).toMatchObject({
        total: 2,
        mpnAmbiguous: true,
        items: [
          {
            id: first.id,
            manufacturerPartNumber: part,
            primaryCategoryName: category.name,
          },
        ],
      });
      const otherResults = await articlePage({
        manufacturerId: another.id,
        mpn: part.toLowerCase(),
      });
      expect(otherResults).toMatchObject({
        total: 1,
        mpnAmbiguous: false,
        items: [{ id: mismatch.id }],
      });
      const search = await articlePage({ q: part });
      expect(search.total).toBe(3);
      expect(new Set(search.items.map(({ id }) => id))).toEqual(
        new Set([first.id, second.id, mismatch.id]),
      );
      expect((await articlePage({ q: maker.name })).total).toBe(2);
      expect((await articlePage({ q: maker.partnerName })).total).toBe(2);
      expect((await articlePage({ q: brand.name })).total).toBe(4);
      expect((await readManufacturer(maker.id)).articleCount).toBe(2);
      expect((await readBrand(brand.id)).articleCount).toBe(4);
      // The MPN is not registered as a SKU, GTIN or scanner alias.
      await failure(
        inventory("GET", `/articles/lookup?code=${encodeURIComponent(part)}`),
        404,
      );
    });

    it("archives master data without losing articles or independent roles and rejects new inactive links", async () => {
      const party = await seedPartner("Archive supplier", "archivesupplier", [
        "customer",
        "supplier",
      ]);
      const maker = await addManufacturer({ partnerId: party.id });
      const brand = await addBrand({
        name: "Archive trademark",
        manufacturerIds: [maker.id],
      });
      const item = await addArticle("ARCHIVE-MAKER-A", {
        manufacturerId: maker.id,
        brandId: brand.id,
      });
      const current = await readManufacturer(maker.id);
      await updateManufacturer(current, { active: false });
      await success<Brand>(
        inventory("PATCH", `/brands/${brand.id}`, {
          version: brand.version,
          active: false,
        }),
      );
      const retained = await readArticle(item.id);
      expect(retained).toMatchObject({
        version: item.version,
        manufacturerId: maker.id,
        brandId: brand.id,
        manufacturer: { active: false },
        brand: { active: false },
      });
      expect((await readManufacturer(maker.id)).brandIds).toEqual([brand.id]);
      expect((await readBrand(brand.id)).articleCount).toBe(1);
      expect(
        (await articlePage({ manufacturerId: maker.id, brandId: brand.id }))
          .total,
      ).toBe(1);
      await failure(
        inventory("POST", "/articles", {
          sku: "INACTIVE-MAKER-FAIL",
          name: "Rejected",
          baseUnitCode: "piece",
          manufacturerId: maker.id,
        }),
        409,
        "ARTICLE_MANUFACTURER_INACTIVE",
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "INACTIVE-BRAND-FAIL",
          name: "Rejected",
          baseUnitCode: "piece",
          brandId: brand.id,
        }),
        409,
        "ARTICLE_BRAND_INACTIVE",
      );
      const changed = await success<Article>(
        inventory("PATCH", `/articles/${item.id}`, {
          version: item.version,
          name: "Updated historic record",
          manufacturerId: maker.id,
          brandId: brand.id,
        }),
      );
      expect(changed).toMatchObject({
        manufacturerId: maker.id,
        brandId: brand.id,
        name: "Updated historic record",
      });
      await failure(
        inventory("PATCH", `/articles/${item.id}`, {
          version: item.version,
          manufacturerId: null,
        }),
        409,
        "ARTICLE_VERSION_CONFLICT",
      );
      expect(
        (
          await scoped(workspaceId, projectId, (tx) =>
            tx.financeCounterparty.findUniqueOrThrow({
              where: { id: party.id },
            }),
          )
        ).roles,
      ).toEqual(["customer", "supplier"]);
    });

    it("applies project scope, official permissions, individual preferences and Inventory entitlement", async () => {
      const other = await addManufacturer(
        { partnerName: "Sibling plant" },
        sibling,
      );
      const otherBrand = await addBrand({ name: "Sibling brand" }, sibling);
      await failure(
        inventory("GET", `/manufacturers/${other.id}`),
        404,
        "NOT_FOUND",
      );
      await failure(
        inventory("POST", "/manufacturers", { partnerId: other.partnerId }),
        404,
        "PARTNER_NOT_FOUND",
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "CROSS-MAKER",
          name: "Rejected",
          baseUnitCode: "piece",
          manufacturerId: other.id,
        }),
        404,
        "ARTICLE_MANUFACTURER_INVALID",
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "CROSS-BRAND",
          name: "Rejected",
          baseUnitCode: "piece",
          brandId: otherBrand.id,
        }),
        404,
        "ARTICLE_BRAND_INVALID",
      );
      await failure(
        inventory("GET", "/manufacturers", undefined, "owner", foreign),
        404,
        "NOT_FOUND",
      );
      await failure(
        inventory(
          "POST",
          "/manufacturers",
          { partnerName: "Disabled plant" },
          "owner",
          disabled,
        ),
        404,
        "MODULE_DISABLED",
      );
      await failure(
        inventory("POST", "/brands", { name: "Unauthorized brand" }, "viewer"),
        403,
      );
      await success<Brand>(
        inventory("POST", "/brands", { name: "Editor brand" }, "editor"),
      );

      const preference = {
        columns: [{ id: "partnerName", visible: true, width: 180 }],
        sort: { id: "name", direction: "desc" },
      };
      expect(
        await success(
          inventory("PUT", "/manufacturer-list-preference", { preference }),
        ),
      ).toEqual({ preference });
      expect(
        await success(inventory("GET", "/manufacturer-list-preference")),
      ).toEqual({ preference });
      expect(
        await success(
          inventory(
            "GET",
            "/manufacturer-list-preference",
            undefined,
            "editor",
          ),
        ),
      ).toEqual({ preference: null });
      expect(await success(inventory("GET", "/brand-list-preference"))).toEqual(
        { preference: null },
      );

      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId,
          moduleId: "inventory",
          userId: users.get("editor")!.id,
          role: "none",
          changedBy: users.get("owner")!.id,
        },
      });
      await failure(
        inventory("GET", "/manufacturer-partners", undefined, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["inventory"]),
      }));
      try {
        expect(
          (await addManufacturer({ partnerName: "Licensed Inventory only" }))
            .name,
        ).toBe("Licensed Inventory only");
      } finally {
        setEntitlementsResolver();
      }

      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["knowledge"]),
      }));
      try {
        await failure(
          inventory("GET", "/manufacturers"),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
        await failure(
          inventory("POST", "/manufacturers", {
            partnerName: "Unlicensed new factory",
          }),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        setEntitlementsResolver();
      }
    });

    it("keeps CRM addresses and contacts out of manufacturer reads and replacement writes", async () => {
      await scoped(workspaceId, projectId, (tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId,
              moduleId: "crm",
            },
          },
          create: {
            workspaceId,
            projectId,
            moduleId: "crm",
            moduleVersion: "2.0.0",
            enabled: true,
          },
          update: { enabled: true },
        }),
      );
      const maker = await addManufacturer({
        partnerName: "Shared AP02 fixture",
        addresses: [address],
        contacts: [
          { name: "Manufacturer contact", kind: "contact", preferred: true },
        ],
      });
      const base = `/crm/partners/${maker.partnerId}`;
      type Master = {
        version: number;
        addresses: Address[];
        contacts: Contact[];
        name: string;
      };
      const initial = await success<Master>(request("GET", base));
      expect(initial.addresses).toEqual([]);
      expect(initial.contacts).toEqual([]);
      const billing = {
        ...address,
        kind: "billing",
        countryCode: "IE",
        postalCode: "",
        street: "Private billing fixture",
        isDefault: true,
      };
      const changed = await success<Master>(
        request("PATCH", base, {
          version: initial.version,
          operation: "save_address",
          address: billing,
        }),
      );
      const contact = {
        kind: "accounting",
        firstName: "Synthetic",
        mobile: "+35300001",
        preferredChannel: "mobile",
        preferred: true,
      };
      const latest = await success<Master>(
        request("PATCH", base, {
          version: changed.version,
          operation: "save_contact",
          contact,
        }),
      );
      await failure(
        request("PATCH", base, {
          version: changed.version,
          operation: "save_contact",
          contact,
        }),
        409,
        "VERSION_CONFLICT",
      );
      await failure(
        request("PATCH", base, {
          version: latest.version,
          operation: "remove_address",
          id: maker.addresses[0]!.id,
        }),
        404,
        "PARTNER_ADDRESS_NOT_FOUND",
      );
      await failure(request("GET", base, undefined, "viewer"), 403);
      await failure(
        request("GET", base, undefined, "owner", sibling),
        404,
        "MODULE_DISABLED",
      );
      const preference = {
        columns: [{ id: "name", visible: true, width: 240 }],
        sort: { id: "name", direction: "desc" },
      };
      await success(
        request("PUT", "/crm/partners/list-preference", { preference }),
      );
      expect(
        await success(request("GET", "/crm/partners/list-preference")),
      ).toEqual({ preference });
      expect(
        await success(
          request("GET", "/crm/partners/list-preference", undefined, "editor"),
        ),
      ).toEqual({ preference: null });
      const refreshed = await readManufacturer(maker.id);
      expect(refreshed.addresses).toEqual(maker.addresses);
      expect(refreshed.contacts).toEqual(maker.contacts);
      const cleared = await updateManufacturer(refreshed, {
        addresses: [],
        contacts: [],
      });
      expect(cleared.addresses).toEqual([]);
      expect(cleared.contacts).toEqual([]);
      const crm = await success<Master>(request("GET", base));
      expect(crm.version).toBe(latest.version);
      expect(crm.addresses).toEqual([
        expect.objectContaining({
          street: billing.street,
          kind: "billing",
          postalCode: "",
        }),
      ]);
      expect(crm.contacts).toEqual([expect.objectContaining(contact)]);
      expect(
        (await inventory("GET", "/manufacturers?q=Private%20billing")).json()
          .total,
      ).toBe(0);
    });
  },
);
