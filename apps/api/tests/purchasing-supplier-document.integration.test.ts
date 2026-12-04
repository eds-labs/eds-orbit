import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import type {
  supplierReturn,
  supplierReturnPage,
} from "../../../packages/schemas/src/purchasing-returns.ts";
import type { purchaseReceipt } from "../../../packages/schemas/src/purchasing-receipts.ts";
import type { output } from "zod";
import type {
  SupplierDocumentOptions,
  SupplierDocumentSnapshot,
  SupplierReturnAddressOptions,
} from "../../../packages/schemas/src/purchasing-supplier-document.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const actors = ["owner", "buyer", "crmEditor"] as const;
type Actor = (typeof actors)[number];
const modules = ["purchasing", "crm", "inventory"];
type Project = { workspaceId: string; projectId: string };
type Partner = { id: string; version: number };
type Draft = { id: string; supplierDocument?: SupplierDocumentSnapshot };
const shipTo = {
  name: "Synthetic Warehouse",
  street: "Receiving Lane 10",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP02 supplier order contact and address context",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: Project;
    let sibling: Project;
    const accounts = new Map<Actor, { id: string; cookie: string }>();
    let addressCounter = 50;

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      data?: object,
      actor: Actor = "owner",
      target = project,
    ) {
      return app.inject({
        method,
        remoteAddress: `198.18.96.${addressCounter++}`,
        url: `/api/projects/${target.projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(actor)!.cookie,
        },
        ...(data && { payload: data }),
      });
    }

    async function success<T>(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
      expect(result.body).not.toContain("sales-contact@example.invalid");
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const defaults = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === workspaceId
          ? {
              ...defaults,
              modulesAllowed: new Set([
                ...defaults.modulesAllowed!,
                "purchasing",
              ]),
              license: {
                ...defaults.license!,
                modules: { ...defaults.license!.modules, purchasing: "active" },
              },
            }
          : defaults,
      );
      app = await buildServer();
      for (const actor of actors) {
        const email = `ap02-supplier-document-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic ${actor}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${addressCounter++}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(actor, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((value) => value!.split(";")[0])
            .join("; "),
        });
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic supplier document organization",
            members: {
              create: [...accounts].map(([actor, { id }]) => ({
                userId: id,
                role: actor === "owner" ? "owner" : "viewer",
              })),
            },
          },
        })
      ).id;
      async function createProject(name: string) {
        const { id: projectId } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: ["buyer", "crmEditor"].map((actor) => ({
                userId: accounts.get(actor as Actor)!.id,
                role: "editor",
              })),
            },
          },
        });
        const where = { workspaceId, projectId };
        await scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.createMany({
            data: modules.map((moduleId) => ({
              ...where,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        await authDb.projectMemberModuleRole.createMany({
          data: [
            {
              ...where,
              moduleId: "crm",
              userId: accounts.get("buyer")!.id,
              role: "none",
            },
            {
              ...where,
              moduleId: "purchasing",
              userId: accounts.get("crmEditor")!.id,
              role: "viewer",
            },
          ],
        });
        return where;
      }
      project = await createProject("Scoped supplier documentation");
      sibling = await createProject("Sibling supplier documentation");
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

    it("requires both modules and freezes exact vendor details through issue and replay", async () => {
      async function createPartner(name: string, target = project) {
        return success<Partner>(
          request(
            "POST",
            "/crm/partners",
            {
              name,
              kind: "business",
            },
            "owner",
            target,
          ),
        );
      }
      async function change(partner: Partner, input: object) {
        return success<Partner>(
          request("PATCH", `/crm/partners/${partner.id}`, {
            version: partner.version,
            ...input,
          }),
        );
      }
      let partner = await createPartner("Synthetic exact supplier");
      const other = await createPartner("A sibling supplier", sibling);
      const supplier = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", { partnerId: partner.id }),
      );
      const otherSupplier = await success<{ id: string }>(
        request(
          "POST",
          "/purchasing/suppliers",
          { partnerId: other.id },
          "owner",
          sibling,
        ),
      );
      const kinds = [
        "sales",
        "inside_sales",
        "accounting",
        "support",
        "general",
      ];
      for (const kind of kinds) {
        partner = await change(partner, {
          operation: "save_contact",
          contact: {
            kind,
            name: `Test ${kind}`,
            email: `${kind}-contact@example.invalid`,
            preferred: false,
          },
        });
      }
      for (const kind of ["ordering", "billing", "returns"]) {
        partner = await change(partner, {
          operation: "save_address",
          address: {
            kind,
            street: `Vendor ${kind} street`,
            city: "Bern",
            postalCode: "3027",
            countryCode: "CH",
            isDefault: true,
          },
        });
      }
      const hiddenContact = randomUUID();
      await scoped(workspaceId, project.projectId, (tx) =>
        tx.businessPartnerContact.create({
          data: {
            ...project,
            id: hiddenContact,
            partnerId: partner.id,
            audience: "inventory",
            kind: "support",
            email: "inventory-only-contact@example.invalid",
          },
        }),
      );
      const vendors = `/purchasing/suppliers/${supplier.id}`;
      const optionsPath = vendors + "/document-options";
      const available = await request("GET", optionsPath);
      expect(available.headers["cache-control"]).toContain("no-store");
      expect(available.body).not.toContain("inventory-only-contact");
      expect(available.statusCode, available.body).toBe(200);
      const options = available.json<SupplierDocumentOptions>();
      expect(options.addresses.map(({ kind }) => kind)).toEqual(["ordering"]);
      expect(options.contacts.map(({ kind }) => kind).sort()).toEqual(
        kinds.slice(0, -1).sort(),
      );
      expect(
        (
          await success<SupplierDocumentOptions>(
            request("GET", optionsPath + "?q=inside_sales"),
          )
        ).contacts,
      ).toHaveLength(1);
      await denied(
        request("GET", optionsPath, undefined, "buyer"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await denied(
        request("GET", optionsPath, undefined, "crmEditor"),
        403,
        "FORBIDDEN",
      );
      await denied(
        request(
          "GET",
          `/purchasing/suppliers/${otherSupplier.id}/document-options`,
        ),
        404,
        "NOT_FOUND",
      );

      const article = await success<{
        id: string;
        positions: { id: string }[];
      }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-SUPPLIER-DOC-01",
          name: "Synthetic part",
          baseUnitCode: "piece",
          location: "Supplier return fixture",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", vendors + "/sources", {
          articleId: article.id,
          supplierSku: "FIXTURE-DOC-01",
        }),
      );
      const price = await success<{ id: string; sourceVersion: number }>(
        request("POST", vendors + `/sources/${source.id}/prices`, {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "12.5",
          validFrom: "2026-01-01",
        }),
      );
      const [address] = options.addresses;
      const contact = options.contacts.find(({ kind }) => kind === "sales")!;
      const draftPath = "/purchasing/order-drafts";
      const base = {
        requestId: randomUUID(),
        supplierId: supplier.id,
        currency: "EUR",
        priceOn: "2026-12-01",
        lines: [
          {
            sourceId: source.id,
            expectedPriceId: price.id,
            expectedSourceVersion: price.sourceVersion,
            unitCode: "piece",
            quantity: "1",
          },
        ],
      };
      const selection = {
        expectedPartnerVersion: options.partnerVersion,
        addressId: address!.id,
        contactId: contact.id,
      };
      const input = { ...base, supplierDocument: selection };
      await denied(
        request("POST", draftPath, input, "buyer"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await denied(
        request("POST", draftPath, {
          ...input,
          supplierDocument: { ...selection, contactId: hiddenContact },
        }),
        404,
        "NOT_FOUND",
      );
      await denied(
        request("POST", draftPath, {
          ...input,
          supplierDocument: {
            ...selection,
            expectedPartnerVersion: options.partnerVersion - 1,
          },
        }),
        409,
        "SUPPLIER_DOCUMENT_CHANGED",
      );
      const draft = await success<Draft>(request("POST", draftPath, input));
      expect(draft.supplierDocument).toEqual({
        address,
        contact,
        partnerVersion: options.partnerVersion,
      });
      expect(
        (
          await success<Draft>(
            request("GET", `${draftPath}/${draft.id}`, undefined, "buyer"),
          )
        ).supplierDocument,
      ).toBeUndefined();
      expect(
        (await success<Draft>(request("POST", draftPath, input, "buyer")))
          .supplierDocument,
      ).toBeUndefined();

      partner = await change(partner, {
        operation: "save_contact",
        id: contact.id,
        contact: {
          kind: "sales",
          name: "Renamed contact",
          email: "updated@example.invalid",
          preferred: false,
        },
      });
      await change(partner, {
        operation: "save_address",
        id: address!.id,
        address: {
          kind: "ordering",
          street: "Updated CRM street",
          city: "Bern",
          postalCode: "3027",
          countryCode: "CH",
          isDefault: true,
        },
      });
      const issue = { requestId: randomUUID(), shipTo };
      const issuePath = `${draftPath}/${draft.id}/issue`;
      const togglePath = "/modules/crm";
      await success(request("PUT", togglePath, { enabled: false }));
      try {
        expect(
          (await success<Draft>(request("GET", `${draftPath}/${draft.id}`)))
            .supplierDocument,
        ).toBeUndefined();
        const rejected = await request("POST", issuePath, issue);
        expect([403, 404]).toContain(rejected.statusCode);
        expect(rejected.body).not.toContain("sales-contact@example.invalid");
        expect(
          (
            await success<Draft>(
              request(
                "POST",
                draftPath,
                { ...base, requestId: randomUUID() },
                "buyer",
              ),
            )
          ).supplierDocument,
        ).toBeUndefined();
      } finally {
        await success(request("PUT", togglePath, { enabled: true }));
      }
      const order = await success<PurchaseOrder>(
        request("POST", issuePath, issue),
      );
      expect(order.shipTo).toEqual(shipTo);
      expect(order.supplierDocument).toEqual(draft.supplierDocument);
      const historical = `/purchasing/orders/${order.id}`;
      expect(
        (await success<PurchaseOrder>(request("GET", historical)))
          .supplierDocument,
      ).toEqual(draft.supplierDocument);
      expect(
        (
          await success<PurchaseOrder>(
            request("GET", historical, undefined, "buyer"),
          )
        ).supplierDocument,
      ).toBeUndefined();
      expect(
        (await success<PurchaseOrder>(request("POST", issuePath, issue))).id,
      ).toBe(order.id);

      const returnAddressesPath = historical + "/return-addresses";
      const returnAddressesResponse = await request("GET", returnAddressesPath);
      expect(returnAddressesResponse.headers["cache-control"]).toContain(
        "no-store",
      );
      expect(
        returnAddressesResponse.statusCode,
        returnAddressesResponse.body,
      ).toBe(200);
      const returnAddresses =
        returnAddressesResponse.json<SupplierReturnAddressOptions>();
      const [returnsAddress] = returnAddresses.addresses;
      expect(returnAddresses.addresses).toEqual([
        expect.objectContaining({
          kind: "returns",
          street: "Vendor returns street",
          countryCode: "CH",
        }),
      ]);
      await denied(
        request("GET", returnAddressesPath, undefined, "buyer"),
        403,
        "FORBIDDEN",
      );
      await denied(
        request("GET", returnAddressesPath, undefined, "owner", sibling),
        404,
        "NOT_FOUND",
      );
      expect(
        (
          await success<SupplierReturnAddressOptions>(
            request("GET", returnAddressesPath + "?q=absent"),
          )
        ).addresses,
      ).toEqual([]);

      const receiving = await success<output<typeof purchaseReceipt>>(
        request("POST", historical + "/receipts", {
          requestId: randomUUID(),
          lines: [
            {
              orderLineId: order.lines[0]!.id,
              stockPositionId: article.positions[0]!.id,
              quantity: "1",
            },
          ],
        }),
      );
      const returnPath = historical + "/returns";
      const returnInput = {
        requestId: randomUUID(),
        reason: "Synthetic damaged part",
        destinationCountry: "CH",
        destinationAddress: {
          expectedPartnerVersion: returnAddresses.partnerVersion,
          addressId: returnsAddress!.id,
        },
        lines: [
          {
            sourceReceiptLineId: receiving.lines[0]!.id,
            quantity: "1",
          },
        ],
      };
      await denied(
        request("POST", returnPath, {
          ...returnInput,
          destinationCountry: "AT",
        }),
        422,
        "SUPPLIER_RETURN_ADDRESS_COUNTRY_MISMATCH",
      );
      await denied(
        request("POST", returnPath, {
          ...returnInput,
          destinationAddress: {
            ...returnInput.destinationAddress,
            addressId: address!.id,
          },
        }),
        404,
        "NOT_FOUND",
      );
      await denied(
        request("POST", returnPath, {
          ...returnInput,
          destinationAddress: {
            ...returnInput.destinationAddress,
            expectedPartnerVersion: returnAddresses.partnerVersion - 1,
          },
        }),
        409,
        "SUPPLIER_DOCUMENT_CHANGED",
      );
      const posted = await success<output<typeof supplierReturn>>(
        request("POST", returnPath, returnInput),
      );
      const { isDefault: _isDefault, ...committedAddress } = returnsAddress!;
      expect(posted.destinationAddress).toEqual({
        partnerVersion: returnAddresses.partnerVersion,
        address: committedAddress,
      });
      const returnHistoricalPath = returnPath + "/" + posted.requestId;
      expect(
        (
          await success<output<typeof supplierReturn>>(
            request("GET", returnHistoricalPath, undefined, "buyer"),
          )
        ).destinationAddress,
      ).toBeUndefined();
      partner = await success<Partner>(
        request("GET", `/crm/partners/${partner.id}`),
      );
      await change(partner, {
        operation: "save_address",
        id: returnsAddress!.id,
        address: {
          kind: "returns",
          street: "Updated supplier return street",
          city: "Berne",
          postalCode: "3027",
          countryCode: "CH",
          isDefault: true,
        },
      });
      expect(await success(request("POST", returnPath, returnInput))).toEqual(
        posted,
      );
      const history = await success<output<typeof supplierReturnPage>>(
        request("GET", returnPath),
      );
      expect(history.items).toEqual([posted]);
      await denied(
        request("POST", returnPath, {
          ...returnInput,
          destinationAddress: undefined,
        }),
        409,
        "RETRY_CONFLICT",
      );

      await success(request("PUT", togglePath, { enabled: false }));
      try {
        expect(
          (
            await success<output<typeof supplierReturn>>(
              request("POST", returnPath, returnInput),
            )
          ).destinationAddress,
        ).toBeUndefined();
      } finally {
        await success(request("PUT", togglePath, { enabled: true }));
      }

      const leaked = await scoped(workspaceId, project.projectId, (tx) =>
        tx.auditEvent.findMany({
          where: { resourceId: { in: [draft.id, order.id, posted.id] } },
        }),
      );
      expect(JSON.stringify(leaked)).not.toContain(
        "sales-contact@example.invalid",
      );
      expect(JSON.stringify(leaked)).not.toContain("Vendor ordering street");
      expect(JSON.stringify(leaked)).not.toContain("Vendor returns street");
    });
  },
);
