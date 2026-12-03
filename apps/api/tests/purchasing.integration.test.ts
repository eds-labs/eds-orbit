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
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { normalizeCounterpartyName } from "../src/modules/crm/contract.ts";
import { moduleRegistry } from "../src/modules/registry.ts";
import { installLicenseEvidence } from "../src/platform/entitlements/management.ts";
import { setOrganizationModuleEnabled } from "../src/platform/modules/activation.ts";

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
          { partnerName: "Independent supplier identity" },
          "editor",
        ),
      );
      expect(freshPartner).toMatchObject({
        name: "Independent supplier identity",
        active: true,
      });
      expect(freshPartner.partnerId).not.toBe(canonical.id);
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
      const sourceA = await success<SupplierSource>(
        purchasing("POST", aPath, {
          articleId: local.id,
          supplierSku: "000-A/01",
          supplierLabel: "First source",
        }),
      );
      expect(sourceA).toMatchObject({
        supplierId: a.id,
        article: { id: local.id },
        supplierSku: "000-A/01",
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

      const setPreferred = (path: string, source: SupplierSource) =>
        purchasing("PATCH", `${path}/${source.id}`, {
          version: source.version,
          preference: { preferred: true, expectedPreferredId: null },
        });
      const attempts = await Promise.all([
        setPreferred(aPath, sourceA),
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
  },
);
