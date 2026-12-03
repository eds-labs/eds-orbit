import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { SourcePrice } from "../../../packages/schemas/src/purchasing.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing sourced order drafts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let otherProjectId: string;
    const accounts = new Map<string, { id: string; cookie: string }>();

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      actor = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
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
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "false",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const grant = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === workspaceId
          ? {
              ...grant,
              modulesAllowed: new Set([...grant.modulesAllowed!, "purchasing"]),
              license: {
                ...grant.license!,
                modules: { ...grant.license!.modules, purchasing: "active" },
              },
            }
          : grant,
      );
      app = await buildServer();
      for (const [index, role] of ["owner", "viewer"].entries()) {
        const email = `ap02-purchase-draft-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic purchase draft ${role}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 15}`,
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
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic purchase-draft organization",
            members: {
              create: [...accounts].map(([role, { id }]) => ({
                userId: id,
                role,
              })),
            },
          },
        })
      ).id;
      async function createProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: { userId: accounts.get("viewer")!.id, role: "viewer" },
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["purchasing", "inventory", "finance"].map((moduleId) => ({
              workspaceId,
              projectId: id,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        return id;
      }
      projectId = await createProject("Order draft pilot");
      otherProjectId = await createProject("Sibling order drafts");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      setEntitlementsResolver();
      vi.unstubAllEnvs();
    });

    it("creates a scoped idempotent draft from real price, unit, term and localized description snapshots", async () => {
      const supplierIdentity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic supplier",
            normalizedName: "synthetic supplier",
          },
        }),
      );
      const { id: supplierId } = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", {
          partnerId: supplierIdentity.id,
        }),
      );
      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-1",
          name: "Synthetic component",
          baseUnitCode: "piece",
          activate: true,
          content: [
            {
              locale: "en",
              fields: { purchaseDescription: "Purchase-only wording A" },
            },
          ],
        }),
      );
      const { id: sourceId, version } = await success<{
        id: string;
        version: number;
      }>(
        request("POST", `/purchasing/suppliers/${supplierId}/sources`, {
          articleId,
          supplierSku: "000DRAFT01",
        }),
      );
      const pricePath = `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`;
      const price = await success<SourcePrice>(
        request("POST", pricePath, {
          version,
          currency: "EUR",
          unitCode: "piece",
          net: "12.345",
          validFrom: "2026-01-01",
        }),
      );
      const { id: paymentTermId } = await success<{ id: string }>(
        request("POST", "/finance/payment-conditions", {
          code: "AP02-DRAFT",
          kind: "term",
          name: "Draft net 30",
          dueDays: 30,
          discount: null,
          validFrom: null,
          validUntil: null,
        }),
      );
      const input = {
        requestId: randomUUID(),
        supplierId,
        currency: "EUR",
        priceOn: "2026-12-01",
        language: "en",
        paymentTermId,
        lines: [
          {
            sourceId,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "2.5",
          },
        ],
      };
      const draftPath = "/purchasing/order-drafts";
      type Draft = { id: string; supplierId: string; lines: unknown[] };
      const [draft, replay] = await Promise.all([
        success<Draft>(request("POST", draftPath, input)),
        success<Draft>(request("POST", draftPath, input)),
      ]);
      expect(replay).toEqual(draft);
      expect(draft).toMatchObject({
        supplierId,
        contentLanguage: "en",
        paymentTerm: { id: paymentTermId, name: "Draft net 30", dueDays: 30 },
        lines: [
          {
            articleId,
            sourceId,
            articleSku: "AP02-DRAFT-1",
            supplierSku: "000DRAFT01",
            quantity: "2.500000",
            description: "Purchase-only wording A",
            price,
          },
        ],
      });
      expect(draft).not.toHaveProperty("requestHash");
      const { items, total } = await success<{ items: Draft[]; total: number }>(
        request(
          "GET",
          `${draftPath}?articleId=${articleId}&supplierId=${supplierId}&pageSize=1`,
        ),
      );
      expect(items).toMatchObject([{ id: draft.id }]);
      expect(total).toBe(1);
      await failure(
        request(
          "GET",
          `${draftPath}/${draft.id}`,
          undefined,
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", `${draftPath}/${draft.id}`, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", draftPath, {
          ...input,
          lines: [{ ...input.lines[0], quantity: "3" }],
        }),
        409,
        "RETRY_CONFLICT",
      );
      await success(
        request("POST", pricePath, {
          version: price.sourceVersion,
          currency: "EUR",
          unitCode: "piece",
          net: "22",
          validFrom: "2026-01-01",
        }),
      );
      await failure(
        request("POST", draftPath, { ...input, requestId: randomUUID() }),
        409,
        "VERSION_CONFLICT",
      );
      expect(await success(request("GET", `${draftPath}/${draft.id}`))).toEqual(
        draft,
      );
      const sideEffects = await scoped(workspaceId, projectId, async (tx) => ({
        stock: await tx.financeStockMovement.count({ where: { projectId } }),
        invoices: await tx.financeInvoice.count({ where: { projectId } }),
        drafts: await tx.purchasingOrderDraft.count({ where: { projectId } }),
      }));
      expect(sideEffects).toEqual({ stock: 0, invoices: 0, drafts: 1 });
    });
  },
);
