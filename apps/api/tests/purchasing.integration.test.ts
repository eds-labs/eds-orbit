import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  SourcePrice,
  Supplier,
  SupplierGroup,
  SupplierSource,
} from "../../../packages/schemas/src/purchasing.ts";
import type { PartnerProfileChoice } from "../../../packages/schemas/src/partner-profile-picker.ts";
import type { PartnerLegacyResult } from "../../../packages/schemas/src/partner-numbering.ts";
import type { PriceComparisonView } from "../../../packages/schemas/src/purchasing-comparison.ts";
import type { PriceListEdition } from "../../../packages/schemas/src/purchasing-price-lists.ts";
import type {
  SupplierImportApplication,
  SupplierImportBatch,
} from "../../../packages/schemas/src/supplier-import-batches.ts";
import type {
  SupplierFeedProfile,
  SupplierFeedRun,
} from "../../../packages/schemas/src/supplier-feed-profiles.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { normalizeCounterpartyName } from "../src/modules/crm/contract.ts";
import { moduleRegistry } from "../src/modules/registry.ts";
import { installLicenseEvidence } from "../src/platform/entitlements/management.ts";
import { setOrganizationModuleEnabled } from "../src/platform/modules/activation.ts";
import { storeFile } from "../src/platform/files/files.ts";

const installationId = "synthetic-purchasing-installation";
const licenseKey = generateKeyPairSync("ed25519");

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing supplier HTTP contract",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let missingActivation: string;
    let siblingId: string;
    const accounts = new Map<string, { id: string; cookie: string }>();
    let scenario = 0;
    beforeEach(() => {
      scenario += 1;
    });

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      route: string,
      input?: object,
      who = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        remoteAddress: `198.18.93.${scenario + 20}`,
        url: `/api/projects/${project}${route}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(who)!.cookie,
        },
        ...(input ? { payload: input } : {}),
      });
    }

    function purchasing(
      method: "GET" | "POST" | "PATCH" | "PUT",
      route: string,
      input?: object,
      who?: string,
      project?: string,
    ) {
      return request(method, `/purchasing${route}`, input, who, project);
    }

    async function success<T>(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }

    async function failure(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    function partner(name: string, project = projectId) {
      return scoped(workspaceId, project, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            roles: ["customer"],
            name,
            normalizedName: normalizeCounterpartyName(name),
            taxId: "SENSITIVE-FIXTURE",
            emailDomains: ["private.example.invalid"],
          },
        }),
      );
    }

    async function installGrant(revision: number, modules: string[]) {
      const now = Date.now();
      const issuedAt = new Date(now - 1000).toISOString();
      const payload = JSON.stringify({
        version: 1,
        workspaceId,
        installationId,
        revision,
        source: "self_hosted",
        issuedAt,
        offlineUntil: new Date(now + 86_400_000).toISOString(),
        grants: modules.map((module) => ({
          module,
          kind: "perpetual",
          notBefore: issuedAt,
          expiresAt: null,
        })),
      });
      const actor = { workspaceId, userId: accounts.get("owner")!.id };
      await installLicenseEvidence(actor, {
        keyId: "synthetic",
        payload,
        signature: sign(
          null,
          Buffer.from(payload),
          licenseKey.privateKey,
        ).toString("base64"),
      });
      return actor;
    }

    async function preparePriceImportFixture(name: string) {
      if (process.env.ORBIT_INVENTORY !== "true") {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        const actor = await installGrant(2, ["purchasing", "inventory"]);
        await setOrganizationModuleEnabled(
          actor,
          moduleRegistry(),
          "inventory",
          true,
        );
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      const supplier = await success<Supplier>(
        purchasing("POST", "/suppliers", {
          partnerId: (await partner(name)).id,
        }),
      );
      const imports = `/suppliers/${supplier.id}/import-batches`;
      const sources = `/suppliers/${supplier.id}/sources`;
      async function source(sku: string) {
        const article = await success<{ id: string }>(
          request("POST", "/inventory/articles", {
            sku: `IMPORT-${randomUUID()}`,
            name: `Import fixture ${sku}`,
            baseUnitCode: "piece",
            activate: true,
          }),
        );
        const link = await success<SupplierSource>(
          purchasing("POST", sources, {
            articleId: article.id,
            supplierSku: sku,
          }),
        );
        return { article, link, prices: `${sources}/${link.id}/prices` };
      }
      function payload(rows: string, requestId = randomUUID()) {
        return {
          requestId,
          base64: Buffer.from(
            `\uFEFFSupplier item;Price;Currency;Unit;Valid from\r\n${rows}`,
          ).toString("base64"),
          delimiter: ";",
          columns: {
            supplierSku: "Supplier item",
            net: "Price",
            currency: "Currency",
            unitCode: "Unit",
            validFrom: "Valid from",
          },
        };
      }
      return { supplier, imports, source, payload };
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "licensed",
        ORBIT_INSTALLATION_ID: installationId,
        ORBIT_LICENSE_PUBLIC_KEYS: JSON.stringify({
          synthetic: licenseKey.publicKey
            .export({ type: "spki", format: "pem" })
            .toString(),
        }),
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_SALES: "false",
        ORBIT_INVENTORY: "false",
        ORBIT_LOGISTICS: "false",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);

      app = await buildServer();
      for (const [index, role] of ["owner", "editor", "viewer"].entries()) {
        const email = `purchasing-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Purchasing fixture ${role}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((v) => v!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic purchasing organization",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role: role === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function createProject(name: string, activate: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: ["viewer", "editor"].map((role) => ({
                userId: accounts.get(role)!.id,
                role,
              })),
            },
          },
        });
        if (activate)
          await scoped(workspaceId, id, (tx) =>
            tx.projectModule.create({
              data: {
                workspaceId,
                projectId: id,
                moduleId: "purchasing",
                moduleVersion: "1.0.0",
                enabled: true,
              },
            }),
          );
        return id;
      }
      projectId = await createProject("Active purchasing", true);
      siblingId = await createProject("Independent purchasing", true);
      missingActivation = await createProject(
        "Default-disabled purchasing",
        false,
      );
      await failure(
        purchasing("GET", "/suppliers"),
        403,
        "MODULE_ENTITLEMENT_REQUIRED",
      );
      const actor = await installGrant(1, ["purchasing"]);
      await failure(
        purchasing("GET", "/suppliers"),
        404,
        "ORGANIZATION_MODULE_DISABLED",
      );
      await setOrganizationModuleEnabled(
        actor,
        moduleRegistry(),
        "purchasing",
        true,
      );
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    it("applies independent activation, scoped party projection and member roles", async () => {
      const canonical = await partner("Local A");
      const sibling = await partner("Foreign B", siblingId);
      await failure(
        purchasing("GET", "/suppliers", undefined, "owner", missingActivation),
        404,
        "MODULE_DISABLED",
      );
      await failure(
        purchasing("POST", "/suppliers", { partnerId: canonical.id }, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("GET", "/partners", undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", "/suppliers", { partnerId: sibling.id }),
        404,
        "PARTNER_NOT_FOUND",
      );
      const picker = await success<{ items: { id: string; name: string }[] }>(
        purchasing("GET", "/partners?q=Local", undefined, "editor"),
      );
      expect(picker.items).toEqual([
        { id: canonical.id, name: canonical.name },
      ]);
      const created = await success<Supplier>(
        purchasing(
          "POST",
          "/suppliers",
          { partnerId: canonical.id, ownCustomerNumber: "00017" },
          "editor",
        ),
      );
      expect(created).toMatchObject({
        partnerId: canonical.id,
        name: canonical.name,
        ownCustomerNumber: "00017",
      });
      expect(created).not.toHaveProperty("taxId");
      expect(created).not.toHaveProperty("roles");
      const choices = await success<{ items: PartnerProfileChoice[] }>(
        purchasing("GET", "/partner-choices?q=Local%20A", undefined, "editor"),
      );
      expect(choices.items).toEqual([
        {
          id: canonical.id,
          name: canonical.name,
          kind: null,
          blocked: false,
          exactMatch: true,
          profile: {
            id: created.id,
            number: created.number,
            formattedNumber: created.formattedNumber,
            legacyNumber: null,
            active: true,
          },
        },
      ]);
      await failure(
        purchasing(
          "GET",
          `/partner-choices?partnerId=${canonical.id}`,
          undefined,
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      expect(
        await success(
          purchasing(
            "GET",
            `/partner-choices?partnerId=${sibling.id}`,
            undefined,
            "editor",
          ),
        ),
      ).toEqual({ items: [] });
      expect(
        await success(
          purchasing(
            "GET",
            `/suppliers?partnerId=${canonical.id}&pageSize=1`,
            undefined,
            "viewer",
          ),
        ),
      ).toMatchObject({ items: [{ id: created.id }], total: 1 });
      await failure(
        purchasing("POST", "/suppliers", { partnerId: canonical.id }),
        409,
        "SUPPLIER_ALREADY_REGISTERED",
      );
      await failure(
        purchasing(
          "POST",
          "/suppliers",
          { partnerName: "Local A GmbH" },
          "editor",
        ),
        409,
        "PARTNER_NAME_CONFLICT",
      );
      const freshPartner = await success<Supplier>(
        purchasing(
          "POST",
          "/suppliers",
          {
            partnerName: "Independent supplier identity",
            partnerKind: "person",
          },
          "editor",
        ),
      );
      expect(freshPartner).toMatchObject({
        name: "Independent supplier identity",
        active: true,
      });
      expect(freshPartner.partnerId).not.toBe(canonical.id);
      expect(
        await success(
          purchasing(
            "GET",
            `/partner-choices?partnerId=${freshPartner.partnerId}`,
            undefined,
            "editor",
          ),
        ),
      ).toMatchObject({
        items: [{ kind: "person", profile: { id: freshPartner.id } }],
      });
      await failure(
        purchasing(
          "GET",
          `/suppliers/${created.id}`,
          undefined,
          "owner",
          siblingId,
        ),
        404,
        "NOT_FOUND",
      );
      const siblingSearch = await success<{ items: Supplier[]; total: number }>(
        purchasing("GET", "/suppliers?q=00017", undefined, "owner", siblingId),
      );
      expect(siblingSearch).toMatchObject({ items: [], total: 0 });
      const row = await success<Supplier>(
        purchasing("GET", `/suppliers/${created.id}`, undefined, "viewer"),
      );
      expect(row.version).toBe(1);

      await success(request("PUT", "/modules/purchasing", { enabled: false }));
      await failure(
        purchasing("GET", `/suppliers/${created.id}`),
        404,
        "MODULE_DISABLED",
      );
      await success(request("PUT", "/modules/purchasing", { enabled: true }));
      expect(
        await success<Supplier>(purchasing("GET", `/suppliers/${created.id}`)),
      ).toEqual(row);
      vi.stubEnv("ORBIT_PURCHASING", "false");
      await failure(
        purchasing("GET", "/suppliers"),
        404,
        "PURCHASING_DISABLED",
      );
      vi.stubEnv("ORBIT_PURCHASING", "true");
    });

    it("keeps supplier legal form and website versioned, scoped and out of shared partner projections", async () => {
      const identity = await partner("Synthetic supplier profile details");
      const website = "https://supplier-profile.example.invalid/terms";
      const missing = await success<Supplier>(
        purchasing("POST", "/suppliers", { partnerId: identity.id }),
      );
      expect(missing).toMatchObject({ legalForm: null, website: null });

      const path = `/suppliers/${missing.id}`;
      const changes = {
        version: missing.version,
        legalForm: "  GmbH  ",
        website: `  ${website}  `,
      };
      await failure(
        purchasing("PATCH", path, changes, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("PATCH", path, changes, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      for (const invalid of [
        "ftp://supplier-profile.example.invalid",
        "https://username:password@supplier-profile.example.invalid",
        "https://",
      ]) {
        await failure(
          purchasing("PATCH", path, {
            version: missing.version,
            website: invalid,
          }),
          400,
          "VALIDATION_FAILED",
        );
      }
      await failure(
        purchasing("PATCH", path, {
          version: missing.version,
          legalForm: "GmbH\tCo",
        }),
        400,
        "VALIDATION_FAILED",
      );

      const updated = await success<Supplier>(
        purchasing("PATCH", path, changes, "editor"),
      );
      expect(updated).toMatchObject({
        legalForm: "GmbH",
        website,
        version: missing.version + 1,
      });
      expect(
        await success<Supplier>(purchasing("GET", path, undefined, "viewer")),
      ).toEqual(updated);
      const list = await success<{ items: Supplier[] }>(
        purchasing(
          "GET",
          "/suppliers?q=Synthetic%20supplier%20profile%20details",
          undefined,
          "viewer",
        ),
      );
      expect(list.items).toEqual([updated]);
      const picker = await success<{
        items: Array<{ id: string; name: string }>;
      }>(
        purchasing(
          "GET",
          "/partners?q=Synthetic%20supplier%20profile%20details",
        ),
      );
      expect(picker.items).toEqual([{ id: identity.id, name: identity.name }]);
      await failure(
        purchasing("PATCH", path, changes),
        409,
        "VERSION_CONFLICT",
      );

      const customer = await success<Supplier>(
        purchasing("PATCH", path, {
          version: updated.version,
          ownCustomerNumber: "00714",
        }),
      );
      expect(customer).toMatchObject({
        ownCustomerNumber: "00714",
        legalForm: "GmbH",
        website,
      });
      const cleared = await success<Supplier>(
        purchasing("PATCH", path, { version: customer.version, website: null }),
      );
      expect(cleared).toMatchObject({
        legalForm: "GmbH",
        ownCustomerNumber: "00714",
        website: null,
      });

      const auditEvents = await scoped(workspaceId, projectId, (tx) =>
        tx.auditEvent.findMany({
          where: {
            workspaceId,
            projectId,
            resourceId: missing.id,
            action: "purchasing.supplier.updated",
          },
          select: { metadata: true },
        }),
      );
      expect(auditEvents).toHaveLength(3);
      expect(auditEvents).toEqual(
        expect.arrayContaining([
          { metadata: { fields: ["legalForm", "website"] } },
          { metadata: { fields: ["ownCustomerNumber"] } },
          { metadata: { fields: ["website"] } },
        ]),
      );

      const registered = await success<Supplier>(
        purchasing(
          "POST",
          "/suppliers",
          {
            partnerName: "Synthetic supplier initial legal details",
            legalForm: "Limited",
            website,
          },
          "editor",
        ),
      );
      expect(registered).toMatchObject({
        legalForm: "Limited",
        website,
        version: 1,
      });
    });

    it("preserves zero as a supplier lead time and keeps an unset value distinct", async () => {
      const current = await success<Supplier>(
        purchasing(
          "POST",
          "/suppliers",
          {
            partnerName: "Synthetic supplier lead-time condition",
            defaultLeadTimeDays: 0,
          },
          "editor",
        ),
      );
      expect(current.defaultLeadTimeDays).toBe(0);
      const path = `/suppliers/${current.id}`;
      expect(
        await success<Supplier>(purchasing("GET", path, undefined, "viewer")),
      ).toMatchObject({ defaultLeadTimeDays: 0 });
      await failure(
        purchasing(
          "PATCH",
          path,
          { version: current.version, defaultLeadTimeDays: 2 },
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      for (const invalid of [-1, 0.5, 2_147_483_648]) {
        await failure(
          purchasing("PATCH", path, {
            version: current.version,
            defaultLeadTimeDays: invalid,
          }),
          400,
          "VALIDATION_FAILED",
        );
      }
      const updated = await success<Supplier>(
        purchasing(
          "PATCH",
          path,
          { version: current.version, defaultLeadTimeDays: 14 },
          "editor",
        ),
      );
      expect(updated).toMatchObject({
        defaultLeadTimeDays: 14,
        version: current.version + 1,
      });
      const cleared = await success<Supplier>(
        purchasing(
          "PATCH",
          path,
          { version: updated.version, defaultLeadTimeDays: null },
          "editor",
        ),
      );
      expect(cleared.defaultLeadTimeDays).toBeNull();
      expect(
        await success<Supplier>(purchasing("GET", path, undefined, "viewer")),
      ).toMatchObject({ defaultLeadTimeDays: null });
    });

    it("allocates project-local numbers concurrently and preserves archived groups and optimistic locking", async () => {
      const group = await success<SupplierGroup>(
        purchasing("POST", "/supplier-groups", {
          code: "raw",
          name: "Raw materials",
        }),
      );
      expect(group.code).toBe("RAW");
      await failure(
        purchasing("POST", "/supplier-groups", {
          code: "raw",
          name: "Other group",
        }),
        409,
        "SUPPLIER_GROUP_CODE_CONFLICT",
      );
      await failure(
        purchasing(
          "POST",
          "/supplier-groups",
          { code: "editor", name: "Editor group" },
          "editor",
        ),
        403,
        "FORBIDDEN",
      );
      const left = await partner("Synthetic left");
      const right = await partner("Synthetic right");
      const [a, b] = await Promise.all([
        success<Supplier>(
          purchasing("POST", "/suppliers", {
            partnerId: left.id,
            groupId: group.id,
          }),
        ),
        success<Supplier>(
          purchasing("POST", "/suppliers", { partnerId: right.id }),
        ),
      ]);
      expect(Math.abs(a.number - b.number)).toBe(1);
      const archived = await success<SupplierGroup>(
        purchasing("PATCH", `/supplier-groups/${group.id}`, {
          version: group.version,
          active: false,
        }),
      );
      expect(archived.active).toBe(false);
      await failure(
        purchasing("PATCH", `/suppliers/${b.id}`, {
          version: b.version,
          groupId: group.id,
        }),
        409,
        "SUPPLIER_GROUP_ARCHIVED",
      );
      const updated = await success<Supplier>(
        purchasing("PATCH", `/suppliers/${a.id}`, {
          version: a.version,
          groupId: group.id,
          active: false,
        }),
      );
      expect(updated).toMatchObject({
        active: false,
        groupId: group.id,
        number: a.number,
        version: 2,
      });
      await failure(
        purchasing("PATCH", `/suppliers/${a.id}`, {
          version: a.version,
          active: true,
        }),
        409,
        "VERSION_CONFLICT",
      );
      const query = new URLSearchParams({
        groupId: group.id,
        state: "archived",
        sort: "number",
        pageSize: "1",
      });
      const page = await success<{ items: Supplier[]; total: number }>(
        purchasing("GET", `/suppliers?${query}`),
      );
      expect(page).toMatchObject({ items: [updated], total: 1 });
    });

    it("keeps list view preferences separate for each member", async () => {
      const preference = {
        columns: [{ id: "number", visible: true, width: 140 }],
        sort: { id: "number", direction: "desc" },
      };
      expect(
        await success(
          purchasing(
            "PUT",
            "/supplier-list-preference",
            { preference },
            "viewer",
          ),
        ),
      ).toEqual({ preference });
      expect(
        await success(
          purchasing("GET", "/supplier-list-preference", undefined, "editor"),
        ),
      ).toEqual({ preference: null });
      expect(
        await success(
          purchasing("GET", "/supplier-list-preference", undefined, "viewer"),
        ),
      ).toEqual({ preference });
    });
    it("uses authorized concrete articles and atomically switches the preferred supplier source", async () => {
      const left = await partner("Sourcing left");
      const right = await partner("Sourcing right");
      const [a, b] = await Promise.all([
        success<Supplier>(
          purchasing("POST", "/suppliers", { partnerId: left.id }),
        ),
        success<Supplier>(
          purchasing("POST", "/suppliers", { partnerId: right.id }),
        ),
      ]);
      const article = (
        project: string,
        suffix: string,
        purchasingEnabled = true,
      ) =>
        scoped(workspaceId, project, (tx) =>
          tx.inventoryArticle.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId: project,
              sku: `AP02-${suffix}`,
              name: `AP02 ${suffix}`,
              unit: "piece",
              lifecycle: "active",
              purchasingEnabled,
            },
          }),
        );
      const local = await article(projectId, "source");
      const unrelated = await article(projectId, "unrelated");
      const blocked = await article(projectId, "blocked", false);
      const foreign = await article(siblingId, "foreign");
      const aPath = `/suppliers/${a.id}/sources`;
      const bPath = `/suppliers/${b.id}/sources`;
      const articlePath = `/articles/${local.id}/sources`;

      await failure(purchasing("GET", aPath), 404, "INVENTORY_DISABLED");
      vi.stubEnv("ORBIT_INVENTORY", "true");
      const actor = await installGrant(2, ["purchasing", "inventory"]);
      await setOrganizationModuleEnabled(
        actor,
        moduleRegistry(),
        "inventory",
        true,
      );
      await success(request("PUT", "/modules/inventory", { enabled: true }));
      await failure(
        purchasing("GET", aPath, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", aPath, {
          articleId: foreign.id,
          supplierSku: "foreign",
        }),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("POST", aPath, {
          articleId: blocked.id,
          supplierSku: "blocked",
        }),
        409,
        "ARTICLE_PURCHASE_DISABLED",
      );
      for (const fields of [
        { leadTimeDays: -1 },
        { leadTimeDays: 2.5 },
        { productUrl: "file:///etc/hosts" },
        { productUrl: "https://synthetic:credential@example.invalid/item" },
      ]) {
        const response = await purchasing("POST", aPath, {
          articleId: local.id,
          supplierSku: "000-A/01",
          ...fields,
        });
        expect(response.statusCode).toBe(400);
      }
      const productUrl = "https://example.invalid/item/000-A%2F01";
      const sourceA = await success<SupplierSource>(
        purchasing("POST", aPath, {
          articleId: local.id,
          supplierSku: "000-A/01",
          supplierLabel: "First source",
          leadTimeDays: 0,
          productUrl,
        }),
      );
      expect(sourceA).toMatchObject({
        supplierId: a.id,
        article: { id: local.id },
        supplierSku: "000-A/01",
        leadTimeDays: 0,
        productUrl,
        preferred: false,
      });
      await failure(
        purchasing("POST", aPath, {
          articleId: unrelated.id,
          supplierSku: "000-a/01",
        }),
        409,
        "SUPPLIER_SKU_CONFLICT",
      );
      const sourceB = await success<SupplierSource>(
        purchasing("POST", bPath, {
          articleId: local.id,
          supplierSku: "other-ref",
        }),
      );

      expect(sourceB).toMatchObject({ leadTimeDays: null, productUrl: null });
      const sourceAUpdate = await success<SupplierSource>(
        purchasing("PATCH", `${aPath}/${sourceA.id}`, {
          version: sourceA.version,
          leadTimeDays: 3,
          productUrl: null,
        }),
      );
      expect(sourceAUpdate).toMatchObject({
        leadTimeDays: 3,
        productUrl: null,
      });
      const firstPage = await success<{
        items: (SupplierSource & {
          supplierName: string;
          supplierActive: boolean;
        })[];
        total: number;
      }>(purchasing("GET", `${articlePath}?pageSize=1`));
      expect(firstPage).toMatchObject({
        total: 2,
        items: [
          { ...sourceAUpdate, supplierName: left.name, supplierActive: true },
        ],
      });
      const secondPage = await success<typeof firstPage>(
        purchasing("GET", `${articlePath}?pageSize=1&page=2`),
      );
      expect(secondPage.items).toMatchObject([
        { ...sourceB, supplierName: right.name },
      ]);
      expect(firstPage.items[0]).not.toHaveProperty("price");

      const setPreferred = (path: string, source: SupplierSource) =>
        purchasing("PATCH", `${path}/${source.id}`, {
          version: source.version,
          preference: { preferred: true, expectedPreferredId: null },
        });
      const attempts = await Promise.all([
        setPreferred(aPath, sourceAUpdate),
        setPreferred(bPath, sourceB),
      ]);
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        attempts.find(({ statusCode }) => statusCode === 409)?.json(),
      ).toMatchObject({ error: { code: "SOURCE_PREFERENCE_CONFLICT" } });
      const page = await success<{
        items: SupplierSource[];
        preferredSourceId: string;
        total: number;
      }>(purchasing("GET", articlePath));
      expect(page.total).toBe(2);
      expect(
        page.items.filter(({ preferred }) => preferred).map(({ id }) => id),
      ).toEqual([page.preferredSourceId]);
      const old = page.items.find(({ id }) => id === page.preferredSourceId)!;
      const winner = old.supplierId === a.id ? a : b;
      await success<Supplier>(
        purchasing("PATCH", `/suppliers/${winner.id}`, {
          version: winner.version,
          active: false,
        }),
      );
      const afterwards = await success<typeof page>(
        purchasing("GET", articlePath),
      );
      expect(afterwards.preferredSourceId).toBeNull();
      expect(afterwards.total).toBe(2);
      expect(afterwards.items.find(({ id }) => id === old.id)?.version).toBe(
        old.version + 1,
      );
      await failure(
        purchasing("POST", `/suppliers/${winner.id}/sources`, {
          articleId: unrelated.id,
          supplierSku: "blocked-supplier",
        }),
        409,
        "SUPPLIER_ARCHIVED",
      );
    });

    it("only lets a source narrow active supplier dropshipping approval", async () => {
      const fixture = await preparePriceImportFixture(
        "Direct delivery policy supplier",
      );
      const { article, link } = await fixture.source("DIRECT/01");
      const policyPath = `/suppliers/${fixture.supplier.id}/dropshipping`;
      const sourcesPath = `/suppliers/${fixture.supplier.id}/sources`;
      const sourcePath = `${sourcesPath}/${link.id}`;
      type Policy = { version: number; enabled: boolean; countries: string[] };
      type Page = { items: SupplierSource[] };

      expect(link).not.toHaveProperty("dropshipping");
      const enable = {
        version: link.version,
        dropshipping: { enabled: true, countries: ["DE"] },
      };
      await failure(
        purchasing("PATCH", sourcePath, enable, "editor"),
        409,
        "SUPPLIER_DROPSHIPPING_NOT_APPROVED",
      );
      const approval = await success<Policy>(
        purchasing("PUT", policyPath, {
          version: fixture.supplier.version,
          enabled: true,
          countries: ["DE", "FR"],
        }),
      );
      const notOptedIn = await success<Page>(purchasing("GET", sourcesPath));
      expect(notOptedIn.items[0]).not.toHaveProperty("dropshipping");
      await failure(
        purchasing("PATCH", sourcePath, enable, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("PATCH", sourcePath, enable, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      const badCountry = await purchasing("PATCH", sourcePath, {
        ...enable,
        dropshipping: { enabled: true, countries: ["ZZ"] },
      });
      expect(badCountry.statusCode, badCountry.body).toBe(400);
      await failure(
        purchasing("PATCH", sourcePath, {
          ...enable,
          dropshipping: { enabled: true, countries: ["US"] },
        }),
        422,
        "SUPPLIER_DROPSHIPPING_COUNTRY_NOT_APPROVED",
      );
      const restricted = await success<SupplierSource>(
        purchasing("PATCH", sourcePath, enable, "editor"),
      );
      const restriction = {
        enabled: true,
        countries: ["DE"],
        effectiveCountries: ["DE"],
        supplierVersion: approval.version,
      };
      expect(restricted).toMatchObject({
        version: link.version + 1,
        dropshipping: restriction,
      });
      await failure(
        purchasing("PATCH", sourcePath, enable),
        409,
        "VERSION_CONFLICT",
      );
      const articleSources = await success<Page>(
        purchasing("GET", `/articles/${article.id}/sources`),
      );
      expect(articleSources.items[0]?.dropshipping).toEqual(restriction);

      const next = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: `DIRECT-${randomUUID()}`,
          name: "Synthetic approved direct source",
          baseUnitCode: "piece",
          activate: true,
        }),
      );
      const inherited = await success<SupplierSource>(
        purchasing("POST", sourcesPath, {
          articleId: next.id,
          supplierSku: "DIRECT/02",
          dropshipping: { enabled: true, countries: [] },
        }),
      );
      expect(inherited.dropshipping).toEqual({
        enabled: true,
        countries: [],
        effectiveCountries: ["DE", "FR"],
        supplierVersion: approval.version,
      });
      const narrowed = await success<Policy>(
        purchasing("PUT", policyPath, {
          version: approval.version,
          enabled: true,
          countries: ["FR"],
        }),
      );
      let listed = await success<Page>(purchasing("GET", sourcesPath));
      expect(listed.items.map(({ dropshipping }) => dropshipping)).toEqual([
        {
          ...restriction,
          effectiveCountries: [],
          supplierVersion: narrowed.version,
        },
        {
          ...inherited.dropshipping,
          effectiveCountries: ["FR"],
          supplierVersion: narrowed.version,
        },
      ]);
      const revoked = await success<Policy>(
        purchasing("PUT", policyPath, {
          version: narrowed.version,
          enabled: false,
          countries: ["FR"],
        }),
      );
      listed = await success<Page>(purchasing("GET", sourcesPath));
      expect(
        listed.items.map(
          ({ dropshipping }) => dropshipping?.effectiveCountries,
        ),
      ).toEqual([[], []]);
      const relabeled = await success<SupplierSource>(
        purchasing("PATCH", sourcePath, {
          version: restricted.version,
          supplierLabel: "Edited after revocation",
        }),
      );
      expect(relabeled.dropshipping).toEqual({
        ...restriction,
        effectiveCountries: [],
        supplierVersion: revoked.version,
      });
      const cleared = await success<SupplierSource>(
        purchasing("PATCH", sourcePath, {
          version: relabeled.version,
          dropshipping: { enabled: false, countries: [] },
        }),
      );
      expect(cleared).not.toHaveProperty("dropshipping");

      const audits = await scoped(workspaceId, projectId, (tx) =>
        tx.auditEvent.findMany({
          where: {
            workspaceId,
            projectId,
            action: "purchasing.source.updated",
            resourceId: link.id,
          },
          select: { metadata: true },
        }),
      );
      expect(audits).toHaveLength(3);
      expect(
        audits.filter(
          ({ metadata }) =>
            JSON.stringify(metadata) ===
            JSON.stringify({ fields: ["dropshipping"] }),
        ),
      ).toHaveLength(2);
    });

    it("previews an actual supplier CSV against scoped article links without storing file, price or stock data", async () => {
      if (process.env.ORBIT_INVENTORY !== "true") {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        const actor = await installGrant(2, ["purchasing", "inventory"]);
        await setOrganizationModuleEnabled(
          actor,
          moduleRegistry(),
          "inventory",
          true,
        );
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      const relation = await partner("Synthetic CSV supplier");
      const supplier = await success<Supplier>(
        purchasing("POST", "/suppliers", { partnerId: relation.id }),
      );
      const otherRelation = await partner("Synthetic unlinked supplier");
      const otherSupplier = await success<Supplier>(
        purchasing("POST", "/suppliers", { partnerId: otherRelation.id }),
      );
      const sourcePath = `/suppliers/${supplier.id}/sources`;
      const previewPath = `/suppliers/${supplier.id}/import-preview`;
      const baseCode = "0036000291452";
      const secondCode = "04006381333931";
      const article = (
        suffix: string,
        project = projectId,
        ean: string | null = null,
      ) =>
        scoped(workspaceId, project, (tx) =>
          tx.inventoryArticle.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId: project,
              sku: `CSV-${suffix}`,
              name: `CSV ${suffix}`,
              unit: "piece",
              ean,
            },
          }),
        );
      const a = await article("primary", projectId, baseCode);
      const b = await article("alias");
      const c = await article("not-operational");
      const foreign = await article("foreign", siblingId, "00012345600012");
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticleIdentifier.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            articleId: b.id,
            kind: "gtin",
            value: secondCode,
          },
        }),
      );
      const [main, alias, stopped] = await Promise.all([
        success<SupplierSource>(
          purchasing("POST", sourcePath, {
            articleId: a.id,
            supplierSku: "000-A",
          }),
        ),
        success<SupplierSource>(
          purchasing("POST", sourcePath, {
            articleId: b.id,
            supplierSku: "000-B",
          }),
        ),
        success<SupplierSource>(
          purchasing("POST", sourcePath, {
            articleId: c.id,
            supplierSku: "000-C",
          }),
        ),
      ]);
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticle.update({
          where: { id: c.id },
          data: { purchasingEnabled: false },
        }),
      );
      const file = (csv: string | Uint8Array) => ({
        base64: Buffer.from(
          typeof csv === "string" ? Buffer.from(csv) : csv,
        ).toString("base64"),
        delimiter: ";",
        columns: { supplierSku: "Supplier item", gtin: "GTIN" },
      });
      const header = "Supplier item;GTIN;Ignored price";
      const csv = `\uFEFF${header}\r\n"000-a";${baseCode};19,95\r\n;${secondCode};12,00\r\n000-A;${secondCode};12,00\r\n;${foreign.ean};1\r\n000-X;;1\r\n000-C;;1\r\n;001;1\r\n;;1\r\none extra cell;two\r\n`;
      const before = await scoped(workspaceId, projectId, (tx) =>
        tx.purchasingSupplierSource.findMany({
          where: { projectId, supplierId: supplier.id },
          orderBy: { id: "asc" },
        }),
      );
      const preview = await success<{ rows: Record<string, unknown>[] }>(
        purchasing("POST", previewPath, file(csv), "editor"),
      );
      expect(preview.rows).toMatchObject([
        {
          row: 2,
          gtin: baseCode,
          supplierSku: "000-a",
          sourceId: main.id,
          sourceVersion: 1,
          status: "matched",
          article: { id: a.id },
        },
        {
          row: 3,
          gtin: secondCode,
          supplierSku: null,
          sourceId: alias.id,
          sourceVersion: 1,
          status: "matched",
          article: { id: b.id },
        },
        { row: 4, status: "error", issue: "SUPPLIER_IDENTIFIER_CONFLICT" },
        { row: 5, status: "error", issue: "GTIN_NOT_LINKED" },
        { row: 6, status: "error", issue: "SOURCE_NOT_FOUND" },
        { row: 7, status: "error", issue: "ARTICLE_NOT_PURCHASABLE" },
        { row: 8, status: "error", issue: "GTIN_INVALID" },
        { row: 9, status: "error", issue: "SUPPLIER_IDENTIFIER_REQUIRED" },
        { row: 10, status: "error", issue: "CSV_COLUMN_COUNT_MISMATCH" },
      ]);
      expect(JSON.stringify(preview)).not.toContain("19,95");
      expect(await success(purchasing("POST", previewPath, file(csv)))).toEqual(
        preview,
      );
      const duplicates = await success<{ rows: Record<string, unknown>[] }>(
        purchasing(
          "POST",
          previewPath,
          file(`${header}\n000-A;;1\n;${baseCode};1`),
        ),
      );
      expect(duplicates.rows).toMatchObject([
        { issue: "DUPLICATE_SOURCE" },
        { issue: "DUPLICATE_SOURCE" },
      ]);
      const unlinked = await success<{ rows: Record<string, unknown>[] }>(
        purchasing(
          "POST",
          `/suppliers/${otherSupplier.id}/import-preview`,
          file(`${header}\n;${baseCode};1`),
        ),
      );
      expect(unlinked.rows).toMatchObject([{ issue: "GTIN_NOT_LINKED" }]);
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingSupplierSource.findMany({
            where: { projectId, supplierId: supplier.id },
            orderBy: { id: "asc" },
          }),
        ),
      ).toEqual(before);
      expect(before.map(({ id }) => id)).toContain(stopped.id);
      await failure(
        purchasing("POST", previewPath, file(csv), "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", previewPath, file(csv), "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("POST", previewPath, file(new Uint8Array([0xc3, 0x28]))),
        422,
        "SUPPLIER_CSV_INVALID",
      );
      await failure(
        purchasing(
          "POST",
          previewPath,
          file("Supplier item;Supplier item\nx;y"),
        ),
        422,
        "SUPPLIER_CSV_HEADER_INVALID",
      );
      await failure(
        purchasing(
          "POST",
          previewPath,
          file(`${header}\n${"000-a;;1\n".repeat(251)}`),
        ),
        422,
        "SUPPLIER_CSV_TOO_MANY_ROWS",
      );
      await failure(
        purchasing("POST", previewPath, file(`${header}\n"unfinished`)),
        422,
        "SUPPLIER_CSV_INVALID",
      );
      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        await failure(
          purchasing("POST", previewPath, file(csv)),
          404,
          "MODULE_DISABLED",
        );
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
    });

    it("filters destination-approved dropshipping quotes before ranking and rechecks country restrictions without booking", async () => {
      if (process.env.ORBIT_INVENTORY !== "true") {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        const actor = await installGrant(2, ["purchasing", "inventory"]);
        await setOrganizationModuleEnabled(
          actor,
          moduleRegistry(),
          "inventory",
          true,
        );
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      const article = await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            sku: "AP02-DIRECT-COMPARE",
            name: "Synthetic direct comparison article",
            unit: "piece",
            lifecycle: "active",
          },
        }),
      );
      async function offer(name: string, net: string, countries?: string[]) {
        const profile = await success<Supplier>(
          purchasing("POST", "/suppliers", {
            partnerId: (await partner(name)).id,
          }),
        );
        const base = `/suppliers/${profile.id}`;
        const policy = countries
          ? await success<{ version: number }>(
              purchasing("PUT", `${base}/dropshipping`, {
                version: profile.version,
                enabled: true,
                countries: ["DE", "AT"],
              }),
            )
          : null;
        const source = await success<SupplierSource>(
          purchasing("POST", `${base}/sources`, {
            articleId: article.id,
            supplierSku: "000-A",
            ...(countries && { dropshipping: { enabled: true, countries } }),
          }),
        );
        const price = await success<SourcePrice>(
          purchasing("POST", `${base}/sources/${source.id}/prices`, {
            version: source.version,
            unitCode: "piece",
            currency: "EUR",
            net,
            validFrom: "2026-01-01",
          }),
        );
        return { base, profile, source, price, policy };
      }
      const ordinary = await offer("Standard comparison", "1");
      const restricted = await offer("DE comparison", "7", ["DE"]);
      const inherited = await offer("DE and AT comparison", "8", []);
      const base = `/articles/${article.id}/price-comparison?quantity=2&currency=EUR&asOf=2026-01-31`;
      const view = (country: string, page = "") =>
        `${base}&dropshipCountry=${country}${page}`;
      const counts = () =>
        scoped(workspaceId, projectId, async (tx) => ({
          orders: await tx.purchasingOrder.count(),
          movements: await tx.financeStockMovement.count(),
          shipments: await tx.financeShipment.count(),
          regulatoryAudits: await tx.inventoryProductOperationCheck.count(),
        }));
      const before = await counts();

      const stock = await success<PriceComparisonView>(purchasing("GET", base));
      expect(stock.total).toBe(3);
      expect(stock.items[0]?.sourceId).toBe(ordinary.source.id);
      expect(stock).not.toHaveProperty("dropshipCountry");
      expect(stock.items[0]).not.toHaveProperty("dropshippingApproval");

      const direct = await success<PriceComparisonView>(
        purchasing("GET", view("de", "&pageSize=1"), undefined, "editor"),
      );
      expect(direct).toMatchObject({
        dropshipCountry: "DE",
        total: 2,
        items: [
          {
            sourceId: restricted.source.id,
            quote: { priceId: restricted.price.id, totalNet: "14" },
            dropshippingApproval: {
              sourceVersion: restricted.price.sourceVersion,
              supplierVersion: restricted.policy!.version,
            },
          },
        ],
      });
      const next = await success<PriceComparisonView>(
        purchasing("GET", view("DE", "&pageSize=1&page=2")),
      );
      expect(next).toMatchObject({
        total: 2,
        items: [{ sourceId: inherited.source.id }],
      });
      const austria = await success<PriceComparisonView>(
        purchasing("GET", view("AT")),
      );
      expect(austria).toMatchObject({
        dropshipCountry: "AT",
        total: 1,
        items: [{ sourceId: inherited.source.id }],
      });
      expect(
        (await success<PriceComparisonView>(purchasing("GET", view("US"))))
          .total,
      ).toBe(0);
      expect((await purchasing("GET", view("ZZ"))).statusCode).toBe(400);
      await failure(
        purchasing("GET", view("DE"), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      expect(
        (await purchasing("GET", view("DE"), undefined, "owner", siblingId))
          .statusCode,
      ).toBe(404);

      await success(
        purchasing("PUT", `${restricted.base}/dropshipping`, {
          version: restricted.policy!.version,
          enabled: false,
          countries: ["DE", "AT"],
        }),
      );
      const afterRevoke = await success<PriceComparisonView>(
        purchasing("GET", view("DE")),
      );
      expect(afterRevoke).toMatchObject({
        total: 1,
        items: [{ sourceId: inherited.source.id }],
      });

      await success(
        request("PUT", `/inventory/articles/${article.id}/restrictions`, {
          version: article.version,
          rules: [
            {
              mode: "deny",
              countries: ["DE"],
              actions: ["order"],
              startAt: null,
              endAt: null,
              reason: "Synthetic direct-delivery restriction",
              source: null,
            },
          ],
        }),
      );
      await failure(
        purchasing("GET", view("DE")),
        409,
        "DROPSHIPPING_DESTINATION_BLOCKED",
      );
      expect(
        (await success<PriceComparisonView>(purchasing("GET", view("AT"))))
          .total,
      ).toBe(1);

      await success(
        purchasing("PATCH", inherited.base, {
          version: inherited.policy!.version,
          active: false,
        }),
      );
      expect(
        (await success<PriceComparisonView>(purchasing("GET", view("AT"))))
          .total,
      ).toBe(0);
      expect(
        (await success<PriceComparisonView>(purchasing("GET", base))).total,
      ).toBe(2);

      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        expect((await purchasing("GET", view("AT"))).statusCode).toBe(404);
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      expect(await counts()).toEqual(before);
    });

    it("ranks only exact same-currency quotes for the requested base quantity and reports external stock separately", async () => {
      if (process.env.ORBIT_INVENTORY !== "true") {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        const actor = await installGrant(2, ["purchasing", "inventory"]);
        await setOrganizationModuleEnabled(
          actor,
          moduleRegistry(),
          "inventory",
          true,
        );
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }

      const context = { workspaceId, projectId };
      const article = await scoped(workspaceId, projectId, async (tx) => {
        const row = await tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            ...context,
            sku: "AP02-COMPARE",
            name: "Synthetic comparison item",
            unit: "piece",
            lifecycle: "active",
          },
        });
        await tx.inventoryUnit.create({
          data: {
            ...context,
            code: "comparison-carton",
            label: "Comparison carton",
            dimension: "package",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...context,
            articleId: row.id,
            unitCode: "comparison-carton",
            roles: ["purchase"],
            numerator: "6",
            denominator: "1",
          },
        });
        return row;
      });

      async function offer(
        label: string,
        unitCode: string,
        currency: string,
        net: string,
        fields: object,
      ) {
        const supplier = await success<Supplier>(
          purchasing("POST", "/suppliers", {
            partnerId: (await partner(label)).id,
          }),
        );
        const base = `/suppliers/${supplier.id}`;
        const source = await success<SupplierSource>(
          purchasing("POST", `${base}/sources`, {
            articleId: article.id,
            supplierSku: "000-A",
          }),
        );
        const path = `${base}/sources/${source.id}/prices`;
        const price = await success<SourcePrice>(
          purchasing("POST", path, {
            version: source.version,
            unitCode,
            currency,
            net,
            validFrom: "2026-01-02",
            ...fields,
          }),
        );
        return { base, source, price };
      }

      const pieces = await offer("Comparison pieces", "piece", "EUR", "9", {
        validUntil: "2026-01-31",
        conditions: {
          minOrderQuantity: "5",
          orderMultiple: "3",
          tiers: [{ minQuantity: "12", net: "6.000001" }],
        },
      });
      const cartons = await offer(
        "Comparison cartons",
        "comparison-carton",
        "EUR",
        "48",
        {
          conditions: {
            minOrderQuantity: "1",
            orderMultiple: "1",
            tiers: [{ minQuantity: "2", net: "35" }],
          },
        },
      );
      const dollars = await offer(
        "Comparison dollars",
        "piece",
        "USD",
        "1",
        {},
      );
      const now = new Date();
      for (const [offer, observedAt, quantity, unitCode] of [
        [pieces, new Date(now.getTime() - 3 * 60_000), "0", "piece"],
        [
          cartons,
          new Date(now.getTime() - 48 * 60 * 60_000),
          "4",
          "comparison-carton",
        ],
      ] as const) {
        await success(
          purchasing("POST", `${offer.base}/stock-observations`, {
            requestId: randomUUID(),
            observedAt: observedAt.toISOString(),
            rows: [{ sourceId: offer.source.id, quantity, unitCode }],
          }),
        );
      }

      const view = (
        quantity: string,
        currency = "EUR",
        asOf = "2026-01-31",
        page = "",
      ) =>
        `/articles/${article.id}/price-comparison?quantity=${quantity}&currency=${currency}&asOf=${asOf}${page}`;
      const response = await purchasing("GET", view("12"), undefined, "editor");
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toMatchObject({
        baseUnitCode: "piece",
        currency: "EUR",
        total: 3,
        items: [
          {
            sourceId: cartons.source.id,
            quote: {
              priceId: cartons.price.id,
              unitCode: "comparison-carton",
              orderQuantity: "2.000000",
              totalNet: "70",
              appliedTierMinimum: "2.000000",
            },
            stock: { status: "stale", quantity: "4.000000" },
          },
          {
            sourceId: pieces.source.id,
            quote: {
              priceId: pieces.price.id,
              totalNet: "72.000012",
              validUntil: "2026-01-31",
            },
            stock: {
              status: "fresh",
              coverage: "insufficient",
              quantity: "0.000000",
            },
          },
          {
            sourceId: dollars.source.id,
            quote: null,
            unavailable: ["no_current_price"],
            otherCurrencies: ["USD"],
            stock: { status: "missing" },
          },
        ],
      });
      const pageTwo = await success<PriceComparisonView>(
        purchasing(
          "GET",
          view("12", "EUR", "2026-01-31", "&page=2&pageSize=1"),
        ),
      );
      expect(pageTwo).toMatchObject({
        total: 3,
        items: [{ sourceId: pieces.source.id }],
      });
      const base = await success<PriceComparisonView>(
        purchasing("GET", view("6")),
      );
      expect(base.items[0]?.quote).toMatchObject({
        unitNet: "48.000000",
        totalNet: "48",
      });
      const small = await success<PriceComparisonView>(
        purchasing("GET", view("1")),
      );
      expect(
        small.items.find(({ sourceId }) => sourceId === pieces.source.id),
      ).toMatchObject({
        quote: null,
        unavailable: ["minimum_order_quantity"],
      });
      expect(
        small.items.find(({ sourceId }) => sourceId === cartons.source.id),
      ).toMatchObject({
        quote: null,
        unavailable: ["quantity_unrepresentable"],
      });
      const offMultiple = await success<PriceComparisonView>(
        purchasing("GET", view("7.5")),
      );
      expect(
        offMultiple.items.find(({ sourceId }) => sourceId === pieces.source.id),
      ).toMatchObject({
        quote: null,
        unavailable: ["order_multiple"],
      });
      const afterExpiry = await success<PriceComparisonView>(
        purchasing("GET", view("12", "EUR", "2026-02-01")),
      );
      expect(
        afterExpiry.items.find(({ sourceId }) => sourceId === pieces.source.id)
          ?.quote,
      ).toBeNull();
      const differentCurrency = await success<PriceComparisonView>(
        purchasing("GET", view("12", "USD")),
      );
      expect(differentCurrency.items[0]).toMatchObject({
        sourceId: dollars.source.id,
        quote: { totalNet: "12" },
      });
      expect(
        differentCurrency.items.slice(1).every(({ quote }) => quote === null),
      ).toBe(true);
      await failure(
        purchasing("GET", view("12"), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      expect(
        (await purchasing("GET", view("12"), undefined, "owner", siblingId))
          .statusCode,
      ).toBe(404);

      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        expect((await purchasing("GET", view("12"))).statusCode).toBe(404);
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
    });

    it("compares PR02 supplier tiers and reference units independently of source preference", async () => {
      const article = await scoped(workspaceId, projectId, async (tx) => {
        const context = { workspaceId, projectId };
        const row = await tx.inventoryArticle.create({
          data: {
            ...context,
            id: randomUUID(),
            sku: "PR02-COMPARE",
            name: "Synthetic PR02 comparison article",
            unit: "piece",
            lifecycle: "active",
          },
        });
        await tx.inventoryUnit.create({
          data: {
            ...context,
            code: "pr02-ten-carton",
            label: "Synthetic ten-piece carton",
            dimension: "package",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...context,
            articleId: row.id,
            unitCode: "pr02-ten-carton",
            roles: ["purchase"],
            numerator: "10",
            denominator: "1",
          },
        });
        await tx.inventoryUnit.create({
          data: {
            ...context,
            code: "pr02-third-piece",
            label: "Synthetic third of a piece",
            dimension: "count",
            factorNumerator: "1",
            factorDenominator: "3",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...context,
            articleId: row.id,
            unitCode: "pr02-third-piece",
            roles: ["purchase"],
            numerator: "1",
            denominator: "3",
          },
        });
        return row;
      });
      async function register(label: string, leadTimeDays: number) {
        const supplier = await success<Supplier>(
          purchasing("POST", "/suppliers", {
            partnerId: (await partner(`Synthetic PR02 ${label}`)).id,
            defaultLeadTimeDays: leadTimeDays,
          }),
        );
        const base = `/suppliers/${supplier.id}`;
        const source = await success<SupplierSource>(
          purchasing("POST", `${base}/sources`, {
            articleId: article.id,
            supplierSku: `PR02-${label}`,
            supplierLabel: `Synthetic ${label} catalog label`,
            ...(label === "A" && {
              leadTimeDays: 2,
              packagingUnitCode: "pr02-ten-carton",
            }),
          }),
        );
        const path = `${base}/sources/${source.id}`;
        return { source, path, base };
      }
      const a = await register("A", 8);
      const b = await register("B", 5);
      const c = await register("C", 1);
      const d = await register("CHF", 1);
      const firstA = await success<SourcePrice>(
        purchasing("POST", `${a.path}/prices`, {
          version: a.source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "38.50",
          validFrom: "2026-03-01",
          conditions: { minOrderQuantity: "10", orderMultiple: "10" },
        }),
      );
      const preferred = await success<SupplierSource>(
        purchasing("PATCH", a.path, {
          version: firstA.sourceVersion,
          preference: { preferred: true, expectedPreferredId: null },
        }),
      );
      const edition = await success<PriceListEdition>(
        purchasing("POST", `${b.base}/price-lists`, {
          requestId: randomUUID(),
          code: "PR02-TERMS",
          name: "Synthetic volume terms",
          expectedRevision: null,
          currency: "EUR",
          validFrom: "2026-03-01",
          entries: [
            {
              sourceId: b.source.id,
              expectedSourceVersion: b.source.version,
              unitCode: "piece",
              net: "45",
              conditions: {
                minOrderQuantity: "50",
                tiers: [{ minQuantity: "50", net: "36.80" }],
              },
            },
          ],
        }),
      );
      for (const [option, currency, net] of [
        [c, "EUR", "41"],
        [d, "CHF", "27"],
      ] as const) {
        await success<SourcePrice>(
          purchasing("POST", `${option.path}/prices`, {
            version: option.source.version,
            unitCode: "piece",
            currency,
            net,
            validFrom: "2026-03-01",
          }),
        );
      }
      const carton = await success<SourcePrice>(
        purchasing("POST", `${a.path}/prices`, {
          version: preferred.version,
          unitCode: "pr02-ten-carton",
          currency: "EUR",
          net: "380",
          validFrom: "2026-04-01",
          validUntil: "2026-04-30",
          conditions: { minOrderQuantity: "1", orderMultiple: "1" },
        }),
      );
      const path = (quantity: string, asOf = "2026-03-15", extra = "") =>
        `/articles/${article.id}/price-comparison?quantity=${quantity}&asOf=${asOf}&currency=EUR${extra}`;
      const compare = (quantity: string, asOf?: string, extra?: string) =>
        success<PriceComparisonView>(
          purchasing("GET", path(quantity, asOf, extra)),
        );
      const twenty = await compare("20", undefined, "&referenceUnitCode=piece");
      expect(twenty).toMatchObject({
        baseUnitCode: "piece",
        referenceUnitCode: "piece",
        cheapestSourceId: a.source.id,
        preferredSourceId: a.source.id,
      });
      expect(
        twenty.items
          .filter(({ quote }) => quote)
          .map(({ sourceId }) => sourceId),
      ).toEqual([a.source.id, c.source.id]);
      expect(twenty.items[0]).toMatchObject({
        preferred: true,
        supplierLabel: "Synthetic A catalog label",
        leadTimeDays: 2,
        packagingUnitCode: "pr02-ten-carton",
        quote: {
          priceId: firstA.id,
          referenceUnitNet: "38.500000",
          totalNet: "770",
        },
        options: [
          { minimumOrderQuantity: "10.000000", orderMultiple: "10.000000" },
        ],
      });
      expect(
        twenty.items.find(({ sourceId }) => sourceId === b.source.id),
      ).toMatchObject({
        leadTimeDays: 5,
        quote: null,
        unavailable: ["minimum_order_quantity"],
        options: [
          {
            minimumOrderQuantity: "50.000000",
            unavailable: "minimum_order_quantity",
          },
        ],
      });
      expect(
        twenty.items.find(({ sourceId }) => sourceId === d.source.id),
      ).toMatchObject({
        quote: null,
        unavailable: ["currency_incompatible"],
        otherCurrencies: ["CHF"],
      });
      expect(
        (await compare("49.999999")).items.find(
          ({ sourceId }) => sourceId === b.source.id,
        )?.quote,
      ).toBeNull();
      const fifty = await compare("50", undefined, "&pageSize=1");
      expect(fifty).toMatchObject({
        cheapestSourceId: b.source.id,
        preferredSourceId: a.source.id,
        items: [
          {
            sourceId: b.source.id,
            preferred: false,
            quote: {
              referenceUnitNet: "36.800000",
              totalNet: "1840",
              sourceVersion: edition.entries[0]!.price.sourceVersion,
              appliedTierMinimum: "50.000000",
              priceList: {
                editionId: edition.id,
                code: edition.code,
                name: edition.name,
                revision: 1,
              },
            },
          },
        ],
      });
      expect(await compare("10", "2026-04-01", "&pageSize=1")).toMatchObject({
        referenceUnitCode: "piece",
        items: [
          {
            sourceId: a.source.id,
            quote: {
              priceId: carton.id,
              unitCode: "pr02-ten-carton",
              orderQuantity: "1.000000",
              referenceUnitNet: "38.000000",
              totalNet: "380",
            },
          },
        ],
      });
      expect(
        await compare(
          "2",
          "2026-04-30",
          "&referenceUnitCode=pr02-ten-carton&pageSize=1",
        ),
      ).toMatchObject({
        referenceUnitCode: "pr02-ten-carton",
        items: [
          {
            quote: {
              priceId: carton.id,
              orderQuantity: "2.000000",
              referenceUnitNet: "380.000000",
              totalNet: "760",
            },
          },
        ],
      });
      expect(
        await compare(
          "2",
          "2026-05-01",
          "&referenceUnitCode=pr02-ten-carton&pageSize=1",
        ),
      ).toMatchObject({
        items: [{ quote: { priceId: firstA.id, totalNet: "770" } }],
      });
      const fractional = await compare(
        "1",
        "2026-04-15",
        "&referenceUnitCode=pr02-third-piece",
      );
      expect(fractional.cheapestSourceId).toBeNull();
      expect(
        fractional.items.find(({ sourceId }) => sourceId === c.source.id),
      ).toMatchObject({
        quote: null,
        unavailable: ["quantity_unrepresentable"],
      });
      await failure(
        purchasing("GET", path("1", undefined, "&referenceUnitCode=unknown")),
        409,
        "INVENTORY_UNIT_INCOMPATIBLE",
      );
      await success(
        purchasing("PATCH", b.path, {
          version: edition.entries[0]!.price.sourceVersion,
          active: false,
        }),
      );
      expect((await compare("50")).cheapestSourceId).toBe(a.source.id);
      expect(
        (await compare("50")).items.some(
          ({ sourceId }) => sourceId === b.source.id,
        ),
      ).toBe(false);
      expect(
        await success(purchasing("GET", `${b.base}/price-lists/${edition.id}`)),
      ).toMatchObject({ id: edition.id, revision: 1 });
    });

    it("assigns a supplier and publishes the first purchase price atomically", async () => {
      const fixture = await preparePriceImportFixture(
        "Combined assignment supplier",
      );
      const { article, link } = await fixture.source("Previous source");
      const supplier = await success<Supplier>(
        purchasing("POST", "/suppliers", {
          partnerId: (await partner("Second combined assignment supplier")).id,
          defaultPurchaseCurrency: "EUR",
        }),
      );
      const base = `/suppliers/${supplier.id}`;
      const path = `${base}/sources`;
      const articleSources = `/articles/${article.id}/sources`;
      await success(
        purchasing(
          "PATCH",
          `/suppliers/${fixture.supplier.id}/sources/${link.id}`,
          {
            version: link.version,
            preference: { preferred: true, expectedPreferredId: null },
          },
        ),
      );
      const options = `${base}/articles/${article.id}/price-options`;
      await expect(success(purchasing("GET", options))).resolves.toMatchObject({
        defaultPurchaseCurrency: "EUR",
        units: [expect.objectContaining({ unitCode: "piece" })],
      });
      await failure(
        purchasing("GET", options, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      const payload = {
        articleId: article.id,
        supplierSku: "NEW-REF",
        preferred: { expectedPreferredId: link.id },
        initialPrice: {
          requestId: randomUUID(),
          reason: "Synthetic supplier initial quote",
          currency: "EUR",
          unitCode: "piece",
          net: "45.25",
          validFrom: "2026-01-02",
          conditions: {
            minOrderQuantity: "4",
            tiers: [{ minQuantity: "10", net: "42.50" }],
          },
        },
      };
      await failure(
        purchasing("POST", path, payload, "viewer"),
        403,
        "FORBIDDEN",
      );
      const foreign = await scoped(workspaceId, siblingId, (tx) =>
        tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: siblingId,
            sku: "COMBINED-FOREIGN",
            name: "Foreign purchase article",
            unit: "piece",
            lifecycle: "active",
          },
        }),
      );
      await failure(
        purchasing("POST", path, { ...payload, articleId: foreign.id }),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("POST", path, {
          ...payload,
          initialPrice: { ...payload.initialPrice, unitCode: "incompatible" },
        }),
        409,
        "INVENTORY_UNIT_INCOMPATIBLE",
      );
      expect(await success(purchasing("GET", articleSources))).toMatchObject({
        total: 1,
        preferredSourceId: link.id,
      });
      const created = await success<SupplierSource>(
        purchasing("POST", path, payload, "editor"),
      );
      expect(created).toMatchObject({
        supplierSku: payload.supplierSku,
        preferred: true,
        version: 3,
      });
      await expect(
        success(purchasing("POST", path, payload, "editor")),
      ).resolves.toEqual(created);
      await failure(
        purchasing(
          "POST",
          path,
          {
            ...payload,
            initialPrice: { ...payload.initialPrice, net: "42" },
          },
          "editor",
        ),
        409,
        "PRICE_PUBLICATION_REQUEST_CONFLICT",
      );
      const pricePath = `${path}/${created.id}/prices`;
      const revisions = await success<{ total: number; items: SourcePrice[] }>(
        purchasing("GET", pricePath),
      );
      expect(revisions).toMatchObject({
        total: 1,
        items: [{ net: "45.250000", sourceVersion: 3 }],
      });
      expect(
        await success(
          purchasing(
            "GET",
            `${pricePath}/effective?asOf=2026-01-03&currency=EUR&unitCode=piece&quantity=10`,
          ),
        ),
      ).toMatchObject({
        price: { net: "42.500000", appliedTierMinimum: "10.000000" },
      });
      await failure(
        purchasing("GET", pricePath, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );

      const renamed = await success<SupplierSource>(
        purchasing("PATCH", `${path}/${created.id}`, {
          version: created.version,
          supplierSku: "RENAMED-REF",
        }),
      );
      expect(renamed).toMatchObject({
        supplierSku: "RENAMED-REF",
        version: 4,
        preferred: true,
      });
      expect(await success(purchasing("GET", articleSources))).toMatchObject({
        total: 2,
        preferredSourceId: created.id,
        items: expect.arrayContaining([
          expect.objectContaining({
            id: created.id,
            supplierSku: "RENAMED-REF",
          }),
        ]),
      });
    });

    it("appends exact, independently scoped purchase prices with deterministic effective revisions", async () => {
      if (process.env.ORBIT_INVENTORY === "false") {
        vi.stubEnv("ORBIT_INVENTORY", "true");
        const actor = await installGrant(2, ["purchasing", "inventory"]);
        await setOrganizationModuleEnabled(
          actor,
          moduleRegistry(),
          "inventory",
          true,
        );
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      const identity = await partner("Price revision supplier");
      const profile = await success<Supplier>(
        purchasing("POST", "/suppliers", { partnerId: identity.id }),
      );
      const context = { workspaceId, projectId };
      const article = await scoped(workspaceId, projectId, async (tx) => {
        const row = await tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            ...context,
            sku: "AP02-PRICE-ARTICLE",
            name: "Synthetic pricing article",
            unit: "piece",
            lifecycle: "active",
          },
        });
        await tx.inventoryUnit.create({
          data: {
            ...context,
            code: "pricing-carton",
            label: "Pricing carton",
            dimension: "package",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...context,
            articleId: row.id,
            unitCode: "pricing-carton",
            roles: ["purchase"],
            numerator: "12",
            denominator: "1",
          },
        });
        return row;
      });
      const sourcePath = `/suppliers/${profile.id}/sources`;
      const source = await success<SupplierSource>(
        purchasing("POST", sourcePath, {
          articleId: article.id,
          supplierSku: "P-0001",
        }),
      );
      const pricePath = `${sourcePath}/${source.id}/prices`;
      const revision = {
        version: source.version,
        currency: "EUR",
        unitCode: "pricing-carton",
        net: "12.123456",
        validFrom: "2026-01-02",
      };
      await failure(
        purchasing("GET", pricePath, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", pricePath, {
          ...revision,
          unitCode: "incompatible",
        }),
        409,
        "INVENTORY_UNIT_INCOMPATIBLE",
      );
      await failure(
        purchasing("POST", pricePath, { ...revision, currency: "ZZZ" }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const first = await success<SourcePrice>(
        purchasing("POST", pricePath, revision),
      );
      expect(first).toMatchObject({
        net: "12.123456",
        unitCode: "pricing-carton",
        baseUnitCode: "piece",
        numerator: "12",
        denominator: "1",
        currency: "EUR",
        sourceVersion: source.version + 1,
      });
      await failure(
        purchasing("POST", pricePath, revision),
        409,
        "VERSION_CONFLICT",
      );
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticleUnit.updateMany({
          where: {
            ...context,
            articleId: article.id,
            unitCode: "pricing-carton",
          },
          data: { numerator: "16" },
        }),
      );
      const second = await success<SourcePrice>(
        purchasing("POST", pricePath, {
          ...revision,
          version: first.sourceVersion,
          net: "0",
        }),
      );
      expect(second).toMatchObject({
        net: "0.000000",
        numerator: "16",
        sourceVersion: first.sourceVersion + 1,
      });
      const history = await success<{ items: SourcePrice[]; total: number }>(
        purchasing("GET", pricePath),
      );
      expect(history).toMatchObject({ items: [second, first], total: 2 });
      const parameters = new URLSearchParams({
        currency: "EUR",
        unitCode: "pricing-carton",
        asOf: "2026-01-02",
      });
      expect(
        await success(
          purchasing("GET", `${pricePath}/effective?${parameters}`),
        ),
      ).toEqual({ price: second });
      parameters.set("asOf", "2026-01-01");
      expect(
        await success(
          purchasing("GET", `${pricePath}/effective?${parameters}`),
        ),
      ).toEqual({ price: null });
      await failure(
        purchasing("GET", pricePath, undefined, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
    });

    it("selects exact purchase tiers and enforces order quantity and inclusive validity", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic tier supplier",
      );
      const item = await fixture.source("000-PRICE-TIER");
      const base = {
        unitCode: "piece",
        net: "12.123456",
        currency: "EUR",
        validFrom: "2026-03-01",
        version: item.link.version,
      };
      const old = await success<SourcePrice>(
        purchasing("POST", item.prices, base),
      );
      expect(old).not.toHaveProperty("conditions");
      expect(old).not.toHaveProperty("validUntil");

      const structured = {
        ...base,
        version: old.sourceVersion,
        validFrom: "2026-04-01",
        validUntil: "2026-04-30",
        conditions: {
          minOrderQuantity: "1.25",
          orderMultiple: "0.25",
          tiers: [
            { minQuantity: "2.5", net: "9.000001" },
            { minQuantity: "5", net: "0" },
            { minQuantity: "999999999999.999998", net: "1.000001" },
            { minQuantity: "999999999999.999999", net: "1.000002" },
          ],
        },
      };
      for (const invalid of [
        { ...structured, validUntil: "2026-03-31" },
        { ...structured, conditions: { minOrderQuantity: "0.000000" } },
        { ...structured, conditions: { orderMultiple: "-0.25" } },
        { ...structured, conditions: { orderMultiple: "0.0000001" } },
        {
          ...structured,
          conditions: {
            tiers: [
              { minQuantity: "2.5", net: "9" },
              { minQuantity: "02.500000", net: "0" },
            ],
          },
        },
        {
          ...structured,
          conditions: {
            tiers: [
              { minQuantity: "5", net: "0" },
              { minQuantity: "2.5", net: "9" },
            ],
          },
        },
        {
          ...structured,
          conditions: {
            tiers: Array.from({ length: 21 }, (_, index) => ({
              minQuantity: String(index + 1),
              net: "1",
            })),
          },
        },
      ]) {
        const response = await purchasing("POST", item.prices, invalid);
        expect(response.statusCode, response.body).toBe(400);
      }
      const attempts = await Promise.all([
        purchasing("POST", item.prices, structured),
        purchasing("POST", item.prices, structured),
      ]);
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const revision = attempts
        .find(({ statusCode }) => statusCode === 200)!
        .json<SourcePrice>();
      expect(revision).toMatchObject({
        net: "12.123456",
        validFrom: "2026-04-01",
        validUntil: "2026-04-30",
        sourceVersion: old.sourceVersion + 1,
        conditions: {
          minOrderQuantity: "1.250000",
          orderMultiple: "0.250000",
          tiers: [
            { minQuantity: "2.500000", net: "9.000001" },
            { minQuantity: "5.000000", net: "0.000000" },
            { minQuantity: "999999999999.999998", net: "1.000001" },
            { minQuantity: "999999999999.999999", net: "1.000002" },
          ],
        },
      });

      function effective(asOf: string, quantity?: string, who?: string) {
        const query = new URLSearchParams({
          currency: "EUR",
          unitCode: "piece",
          asOf,
        });
        if (quantity !== undefined) query.set("quantity", quantity);
        return purchasing(
          "GET",
          `${item.prices}/effective?${query}`,
          undefined,
          who,
        );
      }
      expect(await success(effective("2026-03-31", "1"))).toEqual({
        price: old,
      });
      expect(await success(effective("2026-04-01"))).toEqual({
        price: revision,
      });
      expect(await success(effective("2026-04-01", "2.25"))).toEqual({
        price: revision,
      });
      expect(await success(effective("2026-04-01", "2.50"))).toEqual({
        price: { ...revision, net: "9.000001", appliedTierMinimum: "2.500000" },
      });
      expect(await success(effective("2026-04-30", "5"))).toEqual({
        price: { ...revision, net: "0.000000", appliedTierMinimum: "5.000000" },
      });
      expect(await success(effective("2026-05-01", "5"))).toEqual({
        price: null,
      });
      const below = await effective("2026-04-01", "1.00");
      expect(below.statusCode, below.body).toBe(422);
      expect(below.json()).toMatchObject({
        error: {
          code: "PURCHASE_MINIMUM_QUANTITY",
          detail: { minOrderQuantity: "1.250000" },
        },
      });
      const misaligned = await effective("2026-04-01", "2.500001");
      expect(misaligned.statusCode, misaligned.body).toBe(422);
      expect(misaligned.json()).toMatchObject({
        error: {
          code: "PURCHASE_ORDER_MULTIPLE",
          detail: { orderMultiple: "0.250000" },
        },
      });
      await failure(
        effective("2026-04-01", "2.50", "viewer"),
        403,
        "FORBIDDEN",
      );
      const correction = await success<SourcePrice>(
        purchasing("POST", item.prices, {
          ...structured,
          version: revision.sourceVersion,
          validUntil: structured.validFrom,
          net: "12.123455",
        }),
      );
      expect(await success(effective("2026-04-01", "2.25"))).toEqual({
        price: correction,
      });
      expect(await success(effective("2026-04-02", "2.25"))).toEqual({
        price: null,
      });
      expect(await success(purchasing("GET", item.prices))).toMatchObject({
        items: [correction, revision, old],
        total: 3,
      });
    });

    it("keeps flat file imports from replacing structured price revisions", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic tier import supplier",
      );
      const { imports, payload } = fixture;
      const item = await fixture.source("000-TIER-IMPORT");
      const batch = await success<SupplierImportBatch>(
        purchasing(
          "POST",
          imports,
          payload("000-TIER-IMPORT;3;EUR;piece;2026-06-01"),
        ),
      );
      const approved = await approvePriceImport(imports, batch);
      const schedule = await success<SourcePrice>(
        purchasing("POST", item.prices, {
          version: item.link.version,
          unitCode: "piece",
          net: "12",
          currency: "EUR",
          validFrom: "2026-04-01",
          validUntil: "2026-04-30",
          conditions: {
            minOrderQuantity: "2",
            tiers: [{ minQuantity: "5", net: "7" }],
          },
        }),
      );
      await failure(
        purchasing("POST", `${approved}/apply`, {
          requestId: randomUUID(),
          packageHash: batch.packageHash,
        }),
        409,
        "SUPPLIER_IMPORT_STALE",
      );
      for (const date of ["2026-04-02", "2026-06-01"]) {
        const response = await purchasing(
          "POST",
          imports,
          payload(`000-TIER-IMPORT;3;EUR;piece;${date}`),
        );
        expect(response.statusCode, response.body).toBe(422);
        expect(response.json()).toMatchObject({
          error: {
            code: "SUPPLIER_IMPORT_ROWS_INVALID",
            detail: {
              rows: [{ row: 2, issue: "PRICE_CONDITIONS_UNSUPPORTED" }],
            },
          },
        });
      }
      expect(await success(purchasing("GET", item.prices))).toMatchObject({
        items: [schedule],
        total: 1,
      });
      expect(await success(purchasing("GET", approved))).toMatchObject({
        status: "approved",
        application: null,
      });
      expect(
        await success(
          purchasing(
            "POST",
            imports,
            payload("000-TIER-IMPORT;3;USD;piece;2026-06-01"),
          ),
        ),
      ).toMatchObject({ status: "prepared", rowCount: 1 });
    });

    it("previews local XML and uses the existing approval and exact application path", async () => {
      const fixture = await preparePriceImportFixture("Synthetic XML supplier");
      const item = await fixture.source("000-XML");
      const gtin = "0001234567758";
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticle.update({
          where: { id: item.article.id },
          data: { ean: gtin },
        }),
      );
      const requestId = randomUUID();
      const columns = {
        supplierSku: "sku",
        gtin: "gtin",
        net: "price",
        currency: "currency",
        unitCode: "unit",
        validFrom: "date",
      };
      const row = `<row><sku>000-XML</sku><gtin>${gtin}</gtin><price>12,123456</price><currency>EUR</currency><unit>piece</unit><date>2026-03-01</date></row>`;
      const document = (rows: string) =>
        Buffer.from(
          `\uFEFF<?xml version="1.0" encoding="UTF-8"?><supplierData>${rows}</supplierData>`,
        ).toString("base64");
      const previewPath = `/suppliers/${fixture.supplier.id}/import-preview`;
      const preview = {
        xml: document(row),
        columns: { supplierSku: "sku", gtin: "gtin" },
      };
      const pricesBefore = await success(purchasing("GET", item.prices));
      expect(
        await success(purchasing("POST", previewPath, preview, "editor")),
      ).toMatchObject({
        rows: [
          { row: 2, gtin, supplierSku: "000-XML", sourceId: item.link.id },
        ],
      });
      expect(
        await success(
          purchasing("POST", previewPath, {
            ...preview,
            xml: document(row.repeat(2)),
          }),
        ),
      ).toMatchObject({
        rows: [
          { row: 2, issue: "DUPLICATE_SOURCE" },
          { row: 3, issue: "DUPLICATE_SOURCE" },
        ],
      });
      await failure(
        purchasing("POST", previewPath, preview, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", previewPath, preview, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("POST", previewPath, {
          ...preview,
          columns: { gtin: "unknownField" },
        }),
        422,
        "SUPPLIER_XML_MAPPING_INVALID",
      );
      const unsafe = Buffer.from(
        "<!DOCTYPE supplierData><supplierData><row><sku>000-XML</sku></row></supplierData>",
      ).toString("base64");
      await failure(
        purchasing("POST", previewPath, { ...preview, xml: unsafe }),
        422,
        "SUPPLIER_XML_INVALID",
      );
      expect(await success(purchasing("GET", fixture.imports))).toMatchObject({
        total: 0,
      });
      expect(await success(purchasing("GET", item.prices))).toEqual(
        pricesBefore,
      );

      const invalid = await purchasing("POST", fixture.imports, {
        requestId: randomUUID(),
        columns,
        xml: document(row.replace("12,123456", "invalid price")),
      });
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.json()).toMatchObject({
        error: {
          code: "SUPPLIER_IMPORT_ROWS_INVALID",
          detail: { rows: [{ row: 2, issue: "PRICE_FIELDS_INVALID" }] },
        },
      });
      expect(invalid.body).not.toContain("invalid price");

      const payload = { requestId, ...preview, columns };
      const prepared = await success<SupplierImportBatch>(
        purchasing("POST", fixture.imports, payload, "editor"),
      );
      expect(prepared).toMatchObject({
        status: "prepared",
        rows: [{ sourceId: item.link.id, next: { net: "12.123456" } }],
      });
      expect(
        await success(purchasing("POST", fixture.imports, payload)),
      ).toEqual(prepared);
      await failure(
        purchasing("POST", fixture.imports, {
          ...payload,
          xml: document(row.replace("12,123456", "12,123457")),
        }),
        409,
        "RETRY_CONFLICT",
      );
      const detail = `${fixture.imports}/${prepared.id}`;
      const approval = {
        requestId: randomUUID(),
        packageHash: prepared.packageHash,
        decision: "approve",
      };
      await failure(
        purchasing("POST", `${detail}/decision`, approval, "editor"),
        403,
        "FORBIDDEN",
      );
      await success(purchasing("POST", `${detail}/decision`, approval));
      expect(await success(purchasing("GET", item.prices))).toEqual(
        pricesBefore,
      );
      const application = {
        requestId: randomUUID(),
        packageHash: prepared.packageHash,
      };
      const applied = await Promise.all([
        success<SupplierImportApplication>(
          purchasing("POST", `${detail}/apply`, application, "editor"),
        ),
        success<SupplierImportApplication>(
          purchasing("POST", `${detail}/apply`, application, "editor"),
        ),
      ]);
      expect(applied[0]).toEqual(applied[1]);
      expect(await success(purchasing("GET", item.prices))).toMatchObject({
        total: 1,
        items: [{ id: applied[0].rows[0].priceId, net: "12.123456" }],
      });
    });

    it("stores an exact price package and one owner decision without changing prices", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic approval supplier",
      );
      const { imports, payload } = fixture;
      const item = await fixture.source("000-APPROVAL");
      const seedPrice = await success<SourcePrice>(
        purchasing("POST", item.prices, {
          version: item.link.version,
          net: "9.000001",
          currency: "EUR",
          unitCode: "piece",
          validFrom: "2026-01-01",
        }),
      );
      const originalPrices = await success(purchasing("GET", item.prices));
      const input = payload("000-APPROVAL;10.123456;EUR;piece;2026-02-01");
      type Batch = {
        id: string;
        packageHash: string;
        requestId: string;
        status: string;
      };
      await failure(
        purchasing("POST", imports, input, "viewer"),
        403,
        "FORBIDDEN",
      );
      const prepared = await success<Batch>(
        purchasing("POST", imports, input, "editor"),
      );
      expect(prepared).toMatchObject({
        requestId: input.requestId,
        supplierId: fixture.supplier.id,
        status: "prepared",
        rowCount: 1,
        unchangedCount: 0,
        decision: null,
        rows: [
          {
            row: 2,
            sourceId: item.link.id,
            expectedSourceVersion: seedPrice.sourceVersion,
            article: { id: item.article.id },
            previous: seedPrice,
            next: {
              net: "10.123456",
              validFrom: "2026-02-01",
              currency: "EUR",
              unitCode: "piece",
              baseUnitCode: "piece",
              numerator: "1",
              denominator: "1",
            },
          },
        ],
      });
      const detail = `${imports}/${prepared.id}`;
      expect(
        await success(
          purchasing("GET", `${imports}/by-request/${input.requestId}`),
        ),
      ).toEqual(prepared);
      expect(
        await success(purchasing("POST", imports, input, "editor")),
      ).toEqual(prepared);
      await failure(
        purchasing(
          "POST",
          imports,
          payload(
            "000-APPROVAL;10.123457;EUR;piece;2026-02-01",
            input.requestId,
          ),
          "editor",
        ),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        purchasing("GET", detail, undefined, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("GET", imports, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      const other = await success<Supplier>(
        purchasing("POST", "/suppliers", {
          partnerId: (await partner("Other approval supplier")).id,
        }),
      );
      await failure(
        purchasing(
          "GET",
          `/suppliers/${other.id}/import-batches/${prepared.id}`,
        ),
        404,
        "NOT_FOUND",
      );

      const invalid = await purchasing(
        "POST",
        imports,
        payload("000-APPROVAL;invalid price text;EUR;piece;2026-02-01"),
      );
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.body).not.toContain("invalid price text");
      expect(await success(purchasing("GET", imports))).toMatchObject({
        total: 1,
      });
      expect(await success(purchasing("GET", item.prices))).toEqual(
        originalPrices,
      );

      const decision = {
        requestId: randomUUID(),
        packageHash: prepared.packageHash,
        decision: "approve",
      };
      await failure(
        purchasing("POST", `${detail}/decision`, decision, "editor"),
        403,
        "FORBIDDEN",
      );
      const wrongDigest = await purchasing("POST", `${detail}/decision`, {
        ...decision,
        packageHash: "0".repeat(64),
      });
      expect(wrongDigest.statusCode, wrongDigest.body).toBe(409);
      const competing = await Promise.all([
        success(purchasing("POST", `${detail}/decision`, decision)),
        success(purchasing("POST", `${detail}/decision`, decision)),
      ]);
      expect(competing[0]).toEqual(competing[1]);
      expect(competing[0]).toMatchObject({
        status: "approved",
        packageHash: prepared.packageHash,
        decision: { decision: "approve", requestId: decision.requestId },
      });
      expect(await success(purchasing("GET", detail))).toEqual(competing[0]);
      await failure(
        purchasing("POST", `${detail}/decision`, {
          ...decision,
          decision: "reject",
        }),
        409,
        "RETRY_CONFLICT",
      );
      const second = await success<Batch>(
        purchasing(
          "POST",
          imports,
          payload("000-APPROVAL;8.000001;EUR;piece;2026-02-01"),
        ),
      );
      const rejectedPath = `${imports}/${second.id}/decision`;
      const reject = {
        requestId: randomUUID(),
        packageHash: second.packageHash,
        decision: "reject",
      };
      const rejected = await success(purchasing("POST", rejectedPath, reject));
      expect(rejected).toMatchObject({
        status: "rejected",
        decision: { decision: "reject" },
      });
      expect(await success(purchasing("POST", rejectedPath, reject))).toEqual(
        rejected,
      );
      const retryDecision = await purchasing("POST", rejectedPath, {
        ...reject,
        requestId: randomUUID(),
        decision: "approve",
      });
      expect(retryDecision.statusCode, retryDecision.body).toBe(409);
      expect(await success(purchasing("GET", item.prices))).toEqual(
        originalPrices,
      );
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingImportDecision.count({
            where: { workspaceId, projectId, supplierId: fixture.supplier.id },
          }),
        ),
      ).toBe(2);
    });

    async function approvePriceImport(
      imports: string,
      batch: SupplierImportBatch,
    ) {
      const detail = `${imports}/${batch.id}`;
      const approved = await success<SupplierImportBatch>(
        purchasing("POST", `${detail}/decision`, {
          requestId: randomUUID(),
          packageHash: batch.packageHash,
          decision: "approve",
        }),
      );
      expect(approved).toMatchObject({ status: "approved", application: null });
      return detail;
    }

    it("atomically applies an owner-approved import and replays one durable price outcome", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic apply supplier",
      );
      const { imports, payload } = fixture;
      const first = await fixture.source("000-APPLY-A");
      const second = await fixture.source("000-APPLY-B");
      await success(
        request("POST", `/inventory/articles/${first.article.id}/positions`, {
          location: "Apply fixture warehouse",
        }),
      );
      const originalPrice = await success<SourcePrice>(
        purchasing("POST", first.prices, {
          version: first.link.version,
          net: "9.000001",
          currency: "EUR",
          unitCode: "piece",
          validFrom: "2026-01-01",
        }),
      );
      function stockSnapshot() {
        return scoped(workspaceId, projectId, async (tx) => ({
          positions: await tx.financeStockItem.findMany({
            where: {
              projectId,
              articleId: { in: [first.article.id, second.article.id] },
            },
            orderBy: { id: "asc" },
          }),
          movements: await tx.financeStockMovement.count({
            where: { projectId },
          }),
        }));
      }
      const stockBefore = await stockSnapshot();
      expect(stockBefore.positions).toHaveLength(1);
      const csv =
        "000-APPLY-A;10,123456;EUR;piece;2026-02-01\r\n" +
        "000-APPLY-B;4;USD;piece;2026-02-01";
      const prepared = await success<SupplierImportBatch>(
        purchasing("POST", imports, payload(csv), "editor"),
      );
      const detail = `${imports}/${prepared.id}`;
      const apply = `${detail}/apply`;
      const applicationInput = {
        requestId: randomUUID(),
        packageHash: prepared.packageHash,
      };
      await failure(
        purchasing("POST", apply, applicationInput, "editor"),
        409,
        "SUPPLIER_IMPORT_NOT_APPROVED",
      );
      await failure(
        purchasing("POST", apply, applicationInput, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", apply, applicationInput, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await approvePriceImport(imports, prepared);
      await failure(
        purchasing("POST", apply, {
          ...applicationInput,
          packageHash: "0".repeat(64),
        }),
        409,
        "SUPPLIER_IMPORT_PACKAGE_CHANGED",
      );

      const [result, replay] = await Promise.all([
        success<SupplierImportApplication>(
          purchasing("POST", apply, applicationInput, "editor"),
        ),
        success<SupplierImportApplication>(
          purchasing("POST", apply, applicationInput, "owner"),
        ),
      ]);
      expect(replay).toEqual(result);
      expect(result).toMatchObject({
        requestId: applicationInput.requestId,
        rows: [
          {
            row: 2,
            sourceId: first.link.id,
            sourceVersion: originalPrice.sourceVersion + 1,
          },
          {
            row: 3,
            sourceId: second.link.id,
            sourceVersion: second.link.version + 1,
          },
        ],
      });
      expect(await success(purchasing("GET", first.prices))).toMatchObject({
        total: 2,
        items: [
          {
            id: result.rows[0]!.priceId,
            net: "10.123456",
            validFrom: "2026-02-01",
          },
          originalPrice,
        ],
      });
      expect(await success(purchasing("GET", second.prices))).toMatchObject({
        total: 1,
        items: [
          { id: result.rows[1]!.priceId, currency: "USD", net: "4.000000" },
        ],
      });
      expect(await success(purchasing("GET", detail))).toMatchObject({
        status: "applied",
        decision: { decision: "approve" },
        application: result,
      });
      expect(await success(purchasing("GET", imports))).toMatchObject({
        items: [{ id: prepared.id, status: "applied" }],
      });

      await failure(
        purchasing("POST", apply, {
          ...applicationInput,
          packageHash: "0".repeat(64),
        }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        purchasing("POST", apply, {
          ...applicationInput,
          requestId: randomUUID(),
        }),
        409,
        "SUPPLIER_IMPORT_ALREADY_APPLIED",
      );
      await failure(
        purchasing("POST", imports, payload(csv)),
        409,
        "SUPPLIER_IMPORT_NO_CHANGES",
      );
      const rejected = await success<SupplierImportBatch>(
        purchasing(
          "POST",
          imports,
          payload("000-APPLY-B;8;USD;piece;2026-02-01"),
        ),
      );
      const rejectedDetail = `${imports}/${rejected.id}`;
      await success(
        purchasing("POST", `${rejectedDetail}/decision`, {
          requestId: randomUUID(),
          packageHash: rejected.packageHash,
          decision: "reject",
        }),
      );
      await failure(
        purchasing("POST", `${rejectedDetail}/apply`, {
          ...applicationInput,
          packageHash: rejected.packageHash,
        }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        purchasing("POST", `${rejectedDetail}/apply`, {
          requestId: randomUUID(),
          packageHash: rejected.packageHash,
        }),
        409,
        "SUPPLIER_IMPORT_NOT_APPROVED",
      );
      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        await failure(
          purchasing("POST", apply, applicationInput),
          404,
          "MODULE_DISABLED",
        );
        expect(await success(purchasing("GET", detail))).toMatchObject({
          status: "applied",
          application: result,
        });
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      expect(await stockSnapshot()).toEqual(stockBefore);
      expect(
        await scoped(workspaceId, projectId, async (tx) => ({
          applications: await tx.purchasingImportApplication.count({
            where: { projectId, supplierId: fixture.supplier.id },
          }),
          audits: await tx.auditEvent.count({
            where: {
              projectId,
              action: "purchasing.import.applied",
              resourceId: result.id,
            },
          }),
        })),
      ).toEqual({ applications: 1, audits: 1 });
    });

    it("keeps all approved import rows unapplied after a manual price revision or a changed purchase unit", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic stale import supplier",
      );
      const { imports, payload } = fixture;
      const first = await fixture.source("000-STALE-A");
      const second = await fixture.source("000-STALE-B");
      const batch = await success<SupplierImportBatch>(
        purchasing(
          "POST",
          imports,
          payload(
            "000-STALE-A;2;EUR;piece;2026-02-01\r\n" +
              "000-STALE-B;4;EUR;piece;2026-02-01",
          ),
        ),
      );
      const detail = await approvePriceImport(imports, batch);
      const manual = await success<SourcePrice>(
        purchasing("POST", second.prices, {
          version: second.link.version,
          net: "5",
          currency: "EUR",
          unitCode: "piece",
          validFrom: "2026-03-01",
        }),
      );
      await failure(
        purchasing("POST", `${detail}/apply`, {
          requestId: randomUUID(),
          packageHash: batch.packageHash,
        }),
        409,
        "SUPPLIER_IMPORT_STALE",
      );
      expect(await success(purchasing("GET", first.prices))).toMatchObject({
        total: 0,
      });
      expect(await success(purchasing("GET", second.prices))).toMatchObject({
        total: 1,
        items: [manual],
      });
      expect(await success(purchasing("GET", detail))).toMatchObject({
        status: "approved",
        application: null,
      });

      const where = { workspaceId, projectId };
      const unitCode = "import-test-carton";
      await scoped(workspaceId, projectId, async (tx) => {
        await tx.inventoryUnit.create({
          data: {
            ...where,
            code: unitCode,
            label: "Import test carton",
            dimension: "package",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...where,
            articleId: first.article.id,
            unitCode,
            roles: ["purchase"],
            numerator: "12",
            denominator: "1",
          },
        });
      });
      const forUnit = await success<SupplierImportBatch>(
        purchasing(
          "POST",
          imports,
          payload(`000-STALE-A;2;EUR;${unitCode};2026-02-01`),
        ),
      );
      const unitDetail = await approvePriceImport(imports, forUnit);
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryArticleUnit.updateMany({
          where: { ...where, articleId: first.article.id, unitCode },
          data: { numerator: "24" },
        }),
      );
      await failure(
        purchasing("POST", `${unitDetail}/apply`, {
          requestId: randomUUID(),
          packageHash: forUnit.packageHash,
        }),
        409,
        "SUPPLIER_IMPORT_STALE",
      );
      expect(await success(purchasing("GET", first.prices))).toMatchObject({
        total: 0,
      });
      expect(await success(purchasing("GET", unitDetail))).toMatchObject({
        status: "approved",
        application: null,
      });
    });

    it("rolls back earlier native writes when the last approved import row cannot append", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic import rollback supplier",
      );
      const { imports, payload } = fixture;
      const first = await fixture.source("000-ATOMIC-A");
      const second = await fixture.source("000-ATOMIC-B");
      const maxVersion = 2_147_483_647;
      // This remains a valid staged version. The native writer's next
      // increment overflows PostgreSQL integer after the first row has run.
      await scoped(workspaceId, projectId, (tx) =>
        tx.purchasingSupplierSource.update({
          where: { id: second.link.id },
          data: { version: maxVersion },
        }),
      );
      const batch = await success<SupplierImportBatch>(
        purchasing(
          "POST",
          imports,
          payload(
            "000-ATOMIC-A;2;EUR;piece;2026-02-01\r\n" +
              "000-ATOMIC-B;4;EUR;piece;2026-02-01",
          ),
        ),
      );
      expect(
        batch.rows.map(({ expectedSourceVersion }) => expectedSourceVersion),
      ).toEqual([first.link.version, maxVersion]);
      const detail = await approvePriceImport(imports, batch);
      const input = { requestId: randomUUID(), packageHash: batch.packageHash };
      await failure(
        purchasing("POST", `${detail}/apply`, input),
        500,
        "REQUEST_FAILED",
      );
      expect(await success(purchasing("GET", first.prices))).toMatchObject({
        total: 0,
        sourceVersion: first.link.version,
      });
      expect(await success(purchasing("GET", second.prices))).toMatchObject({
        total: 0,
        sourceVersion: maxVersion,
      });
      expect(await success(purchasing("GET", detail))).toMatchObject({
        status: "approved",
        application: null,
      });
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingImportApplication.count({
            where: { projectId, batchId: batch.id },
          }),
        ),
      ).toBe(0);
    });

    it("keeps supplier stock scoped, explicit and ordered independently of Inventory", async () => {
      const fixture = await preparePriceImportFixture(
        "Synthetic stock supplier",
      );
      const [a, b, missing] = await Promise.all([
        fixture.source("OBS-001"),
        fixture.source("OBS-002"),
        fixture.source("OBS-003"),
      ]);
      const root = `/suppliers/${fixture.supplier.id}`;
      const observations = `${root}/stock-observations`;
      const policy = `${root}/stock-policy`;
      const source = (item: typeof a, quantity: string) => ({
        sourceId: item.link.id,
        quantity,
        unitCode: "piece",
      });
      const recordedNow = Date.now();
      const lastHour = new Date(recordedNow - 7_200_000).toISOString();
      const nowish = new Date(recordedNow - 30_000).toISOString();
      const older = new Date(recordedNow - 9_000_000).toISOString();
      const stock = () =>
        scoped(workspaceId, projectId, async (tx) => ({
          items: await tx.financeStockItem.findMany({
            where: {
              workspaceId,
              projectId,
              articleId: {
                in: [a.article.id, b.article.id, missing.article.id],
              },
            },
            orderBy: { id: "asc" },
          }),
          movements: await tx.financeStockMovement.count({
            where: { workspaceId, projectId },
          }),
        }));
      const inventoryBefore = await stock();
      expect(
        await success(purchasing("GET", observations, undefined, "editor")),
      ).toMatchObject({
        total: 3,
        maxAgeMinutes: 1440,
        items: [
          { sourceId: a.link.id, status: "missing", observation: null },
          { sourceId: b.link.id, status: "missing", observation: null },
          { sourceId: missing.link.id, status: "missing", observation: null },
        ],
      });
      await failure(
        purchasing("PUT", policy, { maxAgeMinutes: 60 }, "editor"),
        403,
        "FORBIDDEN",
      );
      expect(
        await success(purchasing("PUT", policy, { maxAgeMinutes: 60 })),
      ).toEqual({ maxAgeMinutes: 60 });
      const reportA = {
        requestId: randomUUID(),
        observedAt: lastHour,
        rows: [source(a, "12.345678")],
      };
      const receipt = await success<{
        id: string;
        rows: [{ observationId: string }];
      }>(purchasing("POST", observations, reportA, "editor"));
      expect(receipt).toMatchObject({
        observedAt: lastHour,
        rows: [{ sourceId: a.link.id, status: "recorded" }],
      });
      expect(
        await success(
          purchasing("GET", `${observations}/by-request/${reportA.requestId}`),
        ),
      ).toEqual(receipt);
      expect(await success(purchasing("POST", observations, reportA))).toEqual(
        receipt,
      );
      await failure(
        purchasing("POST", observations, {
          ...reportA,
          rows: [source(a, "12.345679")],
        }),
        409,
        "RETRY_CONFLICT",
      );
      const zero = {
        requestId: randomUUID(),
        observedAt: nowish,
        rows: [source(b, "0")],
      };
      const zeroReports = await Promise.all([
        success(purchasing("POST", observations, zero)),
        success(purchasing("POST", observations, zero)),
      ]);
      expect(zeroReports[0]).toEqual(zeroReports[1]);
      expect(zeroReports[0]).toMatchObject({
        rows: [{ sourceId: b.link.id, status: "recorded" }],
      });
      expect(
        await success(
          purchasing("POST", observations, {
            ...zero,
            requestId: randomUUID(),
            rows: [source(b, "0.000000")],
          }),
        ),
      ).toMatchObject({ rows: [{ sourceId: b.link.id, status: "unchanged" }] });
      expect(
        await success(
          purchasing("POST", observations, {
            requestId: randomUUID(),
            observedAt: older,
            rows: [source(a, "999")],
          }),
        ),
      ).toMatchObject({
        rows: [
          {
            sourceId: a.link.id,
            status: "outdated",
            observationId: receipt.rows[0].observationId,
          },
        ],
      });
      const conflict = await purchasing("POST", observations, {
        requestId: randomUUID(),
        observedAt: nowish,
        rows: [source(missing, "88"), source(b, "1")],
      });
      expect(conflict.statusCode, conflict.body).toBe(409);
      const future = await purchasing("POST", observations, {
        requestId: randomUUID(),
        observedAt: new Date(recordedNow + 3_600_000).toISOString(),
        rows: [source(a, "20")],
      });
      expect(future.statusCode, future.body).toBe(422);
      const values = await success(purchasing("GET", observations));
      expect(values).toMatchObject({
        total: 3,
        maxAgeMinutes: 60,
        items: [
          {
            sourceId: a.link.id,
            status: "stale",
            observation: {
              quantity: "12.345678",
              observedAt: lastHour,
              recordedAt: expect.any(String),
              freshUntil: new Date(
                Date.parse(lastHour) + 3_600_000,
              ).toISOString(),
            },
          },
          {
            sourceId: b.link.id,
            status: "fresh",
            observation: { quantity: "0.000000", observedAt: nowish },
          },
          { sourceId: missing.link.id, status: "missing", observation: null },
        ],
      });
      expect(
        await success(purchasing("GET", `${observations}?page=2&pageSize=1`)),
      ).toMatchObject({ total: 3, items: [{ sourceId: b.link.id }] });
      const wrongSupplier = await preparePriceImportFixture(
        "Unrelated stock supplier",
      );
      const foreign = await purchasing(
        "POST",
        `/suppliers/${wrongSupplier.supplier.id}/stock-observations`,
        { ...reportA, requestId: randomUUID() },
      );
      expect(foreign.statusCode, foreign.body).toBe(404);
      await failure(
        purchasing("GET", observations, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", observations, zero, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("GET", observations, undefined, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await success(request("PUT", "/modules/inventory", { enabled: false }));
      try {
        expect(await success(purchasing("GET", observations))).toMatchObject({
          total: 3,
        });
        await failure(
          purchasing("POST", observations, {
            ...zero,
            requestId: randomUUID(),
          }),
          404,
          "MODULE_DISABLED",
        );
      } finally {
        await success(request("PUT", "/modules/inventory", { enabled: true }));
      }
      expect(await stock()).toEqual(inventoryBefore);
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingStockObservation.count({
            where: { workspaceId, projectId, supplierId: fixture.supplier.id },
          }),
        ),
      ).toBe(2);
    });

    it("scopes owner-managed supplier feed profiles and reuses a durable queued run", async () => {
      // The simulated adapter reads encrypted local fixture bytes from the database.
      vi.stubEnv("ORBIT_FILES", "true");
      vi.stubEnv("FILES_BACKEND", "database");
      vi.stubEnv("FILES_ENCRYPTION_KEY", randomBytes(32).toString("hex"));

      const target = await preparePriceImportFixture(
        "Synthetic automatic feed supplier",
      );
      const another = await preparePriceImportFixture(
        "Another automatic feed supplier",
      );
      const profiles = `/suppliers/${target.supplier.id}/feed-profiles`;
      const foreignSupplier = `/suppliers/${another.supplier.id}/feed-profiles`;
      const bytes = Buffer.from(
        "SKU,Quantity,Unit\nSIM-001,3.250000,piece\n",
        "utf8",
      );
      const observedAt = new Date(Date.now() - 3000).toISOString();
      const scope = {
        workspaceId,
        projectId,
        userId: accounts.get("owner")!.id,
        role: "owner" as const,
      };
      const fixtureFile = {
        moduleId: "purchasing",
        bytes,
        mime: "text/csv",
        name: "supplier-feed-fixture.csv",
      };
      const [file, siblingFile, otherModuleFile, inactiveFile] =
        await Promise.all([
          storeFile(scope, fixtureFile),
          storeFile({ ...scope, projectId: siblingId }, fixtureFile),
          storeFile(scope, { ...fixtureFile, moduleId: "platform" }),
          storeFile({ ...scope, projectId: missingActivation }, fixtureFile),
        ]);
      const download = `/files/${file.id}`;
      for (const role of ["owner", "editor"]) {
        const response = await request("GET", download, undefined, role);
        expect(response.statusCode).toBe(200);
        expect(response.rawPayload).toEqual(bytes);
        expect(response.headers["cache-control"]).toBe("private, no-store");
      }
      await failure(
        request("GET", download, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", download, undefined, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await failure(
        request(
          "GET",
          `/files/${inactiveFile.id}`,
          undefined,
          "owner",
          missingActivation,
        ),
        404,
        "MODULE_DISABLED",
      );
      const initial = {
        expectedVersion: 0,
        enabled: false,
        intervalMinutes: 45,
        fileId: file.id,
        config: {
          delimiter: ",",
          columns: {
            supplierSku: "SKU",
            quantity: "Quantity",
            unitCode: "Unit",
          },
          observedAt,
        },
      };
      await failure(
        purchasing("GET", profiles, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, initial, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, initial, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("GET", profiles, undefined, "owner", siblingId),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          fileId: siblingFile.id,
        }),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          fileId: otherModuleFile.id,
        }),
        404,
        "NOT_FOUND",
      );
      expect(await success(purchasing("GET", profiles))).toEqual({
        available: true,
        profiles: [],
      });

      const first = await success<SupplierFeedProfile>(
        purchasing("PUT", `${profiles}/stock`, initial),
      );
      expect(first).toMatchObject({
        kind: "stock",
        fileId: file.id,
        fileName: fixtureFile.name,
        version: 1,
        enabled: false,
        nextFetchAt: null,
        lastRun: null,
        config: initial.config,
      });
      const update = {
        ...initial,
        expectedVersion: first.version,
        intervalMinutes: 30,
      };
      const second = await success<SupplierFeedProfile>(
        purchasing("PUT", `${profiles}/stock`, update),
      );
      expect(second).toMatchObject({
        id: first.id,
        version: 2,
        intervalMinutes: 30,
      });
      await failure(
        purchasing("PUT", `${profiles}/stock`, update),
        409,
        "VERSION_CONFLICT",
      );
      expect(
        await success(purchasing("GET", profiles, undefined, "editor")),
      ).toEqual({ available: true, profiles: [second] });
      expect(await success(purchasing("GET", foreignSupplier))).toEqual({
        available: true,
        profiles: [],
      });

      const runInput = {
        expectedVersion: second.version,
        requestId: randomUUID(),
      };
      await failure(
        purchasing("POST", `${profiles}/stock/run`, runInput, "editor"),
        403,
        "FORBIDDEN",
      );
      await failure(
        purchasing("POST", `${foreignSupplier}/stock/run`, runInput),
        404,
        "NOT_FOUND",
      );

      const [run, replay] = await Promise.all([
        success<SupplierFeedRun>(
          purchasing("POST", `${profiles}/stock/run`, runInput),
        ),
        success<SupplierFeedRun>(
          purchasing("POST", `${profiles}/stock/run`, runInput),
        ),
      ]);
      expect(replay.id).toBe(run.id);
      expect(run).toMatchObject({
        status: "queued",
        attempts: 0,
        errorCode: null,
      });
      await failure(
        purchasing("POST", `${profiles}/stock/run`, {
          ...runInput,
          expectedVersion: first.version,
        }),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        purchasing("POST", `${profiles}/price/run`, runInput),
        409,
        "RETRY_CONFLICT",
      );
      await failure(
        purchasing("POST", `${foreignSupplier}/stock/run`, runInput),
        409,
        "RETRY_CONFLICT",
      );
      expect(await success(purchasing("GET", profiles))).toMatchObject({
        available: true,
        profiles: [
          { id: first.id, version: second.version, lastRun: { id: run.id } },
        ],
      });

      const queued = await scoped(workspaceId, projectId, async (tx) => ({
        jobs: await tx.entity.count({
          where: {
            workspaceId,
            projectId,
            kind: "jobs",
            AND: [
              { data: { path: ["topic"], equals: "purchasing_supplier_feed" } },
              { data: { path: ["resourceId"], equals: first.id } },
            ],
          },
        }),
        messages: await tx.outbox.count({
          where: {
            workspaceId,
            projectId,
            entityId: run.id,
            topic: "purchasing_supplier_feed",
          },
        }),
      }));
      expect(queued).toEqual({ jobs: 1, messages: 1 });

      vi.stubEnv("EXECUTION_MODE", "live");
      try {
        expect(await success(purchasing("GET", profiles))).toMatchObject({
          available: false,
          profiles: [{ id: first.id }],
        });
        await failure(
          purchasing("POST", `${profiles}/stock/run`, runInput),
          404,
          "SUPPLIER_FEED_UNAVAILABLE",
        );
        await failure(
          purchasing("PUT", `${profiles}/stock`, {
            ...update,
            expectedVersion: second.version,
          }),
          404,
          "SUPPLIER_FEED_UNAVAILABLE",
        );
      } finally {
        vi.stubEnv("EXECUTION_MODE", "test");
      }
    });

    it("validates the format, mode and scope of encrypted transport fixtures", async () => {
      vi.stubEnv("ORBIT_FILES", "true");
      vi.stubEnv("FILES_BACKEND", "database");
      vi.stubEnv("FILES_ENCRYPTION_KEY", randomBytes(32).toString("hex"));

      const target = await preparePriceImportFixture(
        "Synthetic SFTP fixture supplier",
      );
      const profiles = `/suppliers/${target.supplier.id}/feed-profiles`;
      const document = Buffer.from(
        '<?xml version="1.0"?><supplierData><row><sku>LOCAL-01</sku><qty>2.5</qty><unit>piece</unit></row></supplierData>',
      );
      const envelope = Buffer.from(
        JSON.stringify({
          version: 1,
          transport: "sftp",
          result: "downloaded",
          document: { format: "xml", base64: document.toString("base64") },
        }),
      );
      const scope = {
        workspaceId,
        projectId,
        userId: accounts.get("owner")!.id,
        role: "owner" as const,
      };
      const fixtureFile = {
        moduleId: "purchasing",
        bytes: envelope,
        mime: "text/plain",
        name: "supplier-sftp-fixture.txt",
      };
      const [file, foreign, directXmlFile] = await Promise.all([
        storeFile(scope, fixtureFile),
        storeFile({ ...scope, projectId: siblingId }, fixtureFile),
        storeFile(scope, {
          ...fixtureFile,
          bytes: document,
          mime: "application/xml",
          name: "supplier-stock.xml",
        }),
      ]);
      const initial = {
        expectedVersion: 0,
        enabled: false,
        intervalMinutes: 45,
        fileId: file.id,
        config: {
          format: "xml",
          transport: { kind: "sftp", version: 1 },
          columns: { supplierSku: "sku", quantity: "qty", unitCode: "unit" },
          observedAt: new Date(Date.now() - 3000).toISOString(),
        },
      };
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          config: {
            ...initial.config,
            transport: { ...initial.config.transport, version: 2 },
          },
        }),
        400,
        "VALIDATION_FAILED",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          config: {
            ...initial.config,
            transport: {
              ...initial.config.transport,
              endpoint: "fixture.invalid",
            },
          },
        }),
        400,
        "VALIDATION_FAILED",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          fileId: foreign.id,
        }),
        404,
        "NOT_FOUND",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          fileId: directXmlFile.id,
        }),
        422,
        "SUPPLIER_FEED_FILE_INVALID",
      );
      await failure(
        purchasing("PUT", `${profiles}/stock`, initial, "editor"),
        403,
        "FORBIDDEN",
      );
      const stored = await success<SupplierFeedProfile>(
        purchasing("PUT", `${profiles}/stock`, initial),
      );
      expect(stored).toMatchObject({
        fileName: fixtureFile.name,
        config: initial.config,
        lastRun: null,
      });
      expect(await success(purchasing("GET", profiles))).toEqual({
        available: true,
        profiles: [stored],
      });
      const { transport: _fixtureTransport, ...config } = initial.config;
      const direct = await success<SupplierFeedProfile>(
        purchasing("PUT", `${profiles}/stock`, {
          ...initial,
          expectedVersion: stored.version,
          fileId: directXmlFile.id,
          config,
        }),
      );
      expect(direct).toMatchObject({
        version: stored.version + 1,
        fileName: "supplier-stock.xml",
        config,
      });
      expect(direct.config).not.toHaveProperty("transport");
    });
    it("formats future supplier numbers and applies only a collision-free reviewed legacy batch", async () => {
      const path = "/supplier-numbering";
      const before = await success<Supplier>(
        purchasing("POST", "/suppliers", {
          partnerName: `Old supplier ${randomUUID()}`,
        }),
      );
      const saved = await success<{
        prefix: string;
        width: number;
        version: number;
      }>(purchasing("PATCH", path, { prefix: "li", width: 6, version: 1 }));
      expect(saved).toEqual({ prefix: "LI", width: 6, version: 2 });
      const newer = await success<Supplier>(
        purchasing("POST", "/suppliers", {
          partnerName: `New supplier ${randomUUID()}`,
        }),
      );
      expect(newer.formattedNumber).toBe(
        `LI-${String(newer.number).padStart(6, "0")}`,
      );
      await failure(
        purchasing("GET", path, undefined, "editor"),
        403,
        "FORBIDDEN",
      );

      const collision = {
        entries: [
          { profileNumber: before.number, legacyNumber: "old-001" },
          { profileNumber: newer.number, legacyNumber: "OLD-001" },
        ],
      };
      const rejected = await success<PartnerLegacyResult>(
        purchasing("POST", path + "/legacy-preview", collision),
      );
      expect(rejected.rows.map(({ status }) => status)).toEqual([
        "duplicate_number",
        "duplicate_number",
      ]);

      const conflictingPayload = {
        confirmed: true,
        entries: [
          {
            ...collision.entries[0]!,
            profileId: before.id,
            version: before.version,
          },
          {
            profileNumber: newer.number,
            legacyNumber: "OLD-002",
            profileId: newer.id,
            version: newer.version + 1,
          },
        ],
      };
      const conflicted = await success<PartnerLegacyResult>(
        purchasing("POST", path + "/legacy-apply", conflictingPayload),
      );
      expect(conflicted.rows.map(({ status }) => status)).toEqual([
        "ready",
        "version_conflict",
      ]);
      expect(
        (await success<Supplier>(purchasing("GET", "/suppliers/" + before.id)))
          .legacyNumber,
      ).toBeNull();

      const applied = await success<PartnerLegacyResult>(
        purchasing("POST", path + "/legacy-apply", {
          ...conflictingPayload,
          entries: conflictingPayload.entries.map((entry, index) =>
            index ? { ...entry, version: newer.version } : entry,
          ),
        }),
      );
      expect(applied.rows.map(({ status }) => status)).toEqual([
        "applied",
        "applied",
      ]);
      expect(
        await success<Supplier>(purchasing("GET", "/suppliers/" + before.id)),
      ).toMatchObject({
        id: before.id,
        partnerId: before.partnerId,
        number: before.number,
        formattedNumber: null,
        legacyNumber: "OLD-001",
      });
      const sibling = await success<PartnerLegacyResult>(
        purchasing(
          "POST",
          path + "/legacy-preview",
          { entries: [collision.entries[0]] },
          "owner",
          siblingId,
        ),
      );
      expect(sibling.rows[0]).toMatchObject({
        profileId: null,
        status: "missing",
      });

      const auditEvents = await scoped(workspaceId, projectId, (tx) =>
        tx.auditEvent.findMany({
          where: {
            projectId,
            action: "purchasing.supplier.legacy_number_assigned",
          },
        }),
      );
      expect(auditEvents).toHaveLength(2);
      expect(JSON.stringify(auditEvents)).not.toContain("OLD-001");
    });
  },
);
