import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, type Prisma } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { salesXRechnungProfile } from "../../../packages/schemas/src/sales-xrechnung.ts";
import { SALES_XRECHNUNG_KIND } from "../src/modules/sales/manifest.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const realValidator = Boolean(
  process.env.ORBIT_XRECHNUNG_JAVA &&
  process.env.ORBIT_XRECHNUNG_VALIDATOR_JAR &&
  process.env.ORBIT_XRECHNUNG_RULES_DIR,
);
const pdf = Buffer.from("%PDF-1.4\nSynthetic immutable archive fixture\n%%EOF");
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const seller = {
  legalName: "Synthetic Seller AP08.37",
  vatId: "DE123456789",
  address: {
    ...emptyCompanyProfile.address,
    street: "1 Synthetic Street",
    city: "Berlin",
    postalCode: "10115",
    country: "DE",
  },
};
const pilot = {
  buyerReference: "XR-TEST-1",
  issuerEmail: "issuer@example.invalid",
  buyerEmail: "buyer@example.invalid",
  issuerContactName: "Test desk",
  issuerContactPhone: "+49 30 555 0100",
  paymentIban: "DE79000000001234567890",
  profile: salesXRechnungProfile,
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.37 native XRechnung archive",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let issuerReleaseId: string;
    const cookies = new Map<string, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_XRECHNUNG_PILOT_PROJECT_ID", fixture.projectId);
      issuerReleaseId = await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: { ...emptyCompanyProfile, ...seller },
        });
        const { id } = await releaseIssuer(tx, scope, {
          profileVersion: 1,
          fields: ["legalName", "address", "vatId"],
          confirmed: true,
        });
        return id;
      });
      app = await buildServer();
      for (const [actor, octet] of [
        ["owner", 201],
        ["viewer", 202],
        ["outsider", 203],
      ] as const) {
        const session = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${octet}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: {
            email: fixture.people[actor]!.email,
            password: fixture.people[actor]!.password,
          },
        });
        expect(session.statusCode, session.body).toBe(200);
        const raw = session.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(raw) ? raw : [raw])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    async function seed(
      option: "eligible" | "incorrect_total" | "missing_reference",
    ) {
      const id = randomUUID();
      const number = "TEST-" + id.slice(0, 8);
      const lineId = randomUUID();
      await fixture.run(async (tx, scope) => {
        const item = await createStockItem(tx, scope, {
          sku: randomUUID(),
          variant: "Test product",
          unit: "piece",
          location: "AP08.37 test",
        });
        await moveStock(tx, scope, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 10,
          reason: "Synthetic receipt",
        });
        const template = fixture.offerInput;
        const offer = await createOffer(tx, scope, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            lines: [
              {
                ...template.snapshot.lines[0]!,
                itemId: item.id,
                quantity: 10,
                unitNet: "100.00",
              },
            ],
          },
        });
        await acceptOffer(tx, scope, offer.id);
        const order = await createOrder(tx, scope, offer.id);
        const lines = [{ lineId: order.lines[0]!.id, quantity: 10 }];
        await reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines,
        });
        const delivery = await deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-12-13",
          lines,
        });
        const snapshot: Prisma.InputJsonObject = {
          xrechnung:
            option === "missing_reference"
              ? { ...pilot, buyerReference: "" }
              : pilot,
          businessType: "B2B",
          currency: "EUR",
          issuer: seller,
          documentAddresses: {
            billing: {
              street: "2 Fiction Lane",
              postalCode: "10115",
              city: "Berlin",
              countryCode: "DE",
              name: "Synthetic buyer",
            },
          },
          deliveryId: delivery.id,
          deliveredOn: "2026-12-13",
          issueDate: "2026-12-14",
          dueDate: "2026-12-28",
          lines: [
            {
              positionId: lineId,
              description: "Test product",
              quantity: 10,
              unitCode: "piece",
              unitNet: "100.00",
              amount: "1000.00",
              tax: "190.00",
              taxBasisPoints: 1900,
            },
          ],
          totals: {
            net: "1000.00",
            tax: "190.00",
            gross: option === "incorrect_total" ? "1190.01" : "1190.00",
          },
        };
        await tx.financeIssuedInvoice.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id,
            number,
            issuerReleaseId,
            deliveryId: delivery.id,
            snapshot,
            pdf,
            sha256: digest(pdf),
          },
        });
      });
      return id;
    }

    function call(
      method: "GET" | "POST",
      path: string,
      actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/sales${path}`,
        remoteAddress: "198.18.92.10",
        headers: {
          origin: process.env.APP_ORIGIN!,
          ...(cookies.has(actor) && { cookie: cookies.get(actor) }),
        },
        ...(method === "POST" && { payload: {} }),
      });
    }

    const base = (id: string) => `/invoices/${id}/xrechnung`;
    const document = (id: string) => base(id) + "/invoice/" + id;

    it("restricts the approved profile to the test project and excludes legacy and unauthorized records", async () => {
      const id = await seed("missing_reference");
      const status = await call("GET", base(id));
      expect(status.statusCode, status.body).toBe(200);
      expect(status.json()).toMatchObject({
        active: true,
        invoice: { status: "not_eligible" },
      });
      const ineligible = await call("POST", document(id));
      expect(ineligible.statusCode, ineligible.body).toBe(409);
      expect(ineligible.json()).toMatchObject({
        error: { code: "SALES_XRECHNUNG_SOURCE_INELIGIBLE" },
      });
      for (const [actor, expected] of [
        ["viewer", 403],
        ["outsider", 404],
        ["anonymous", 401],
      ] as const) {
        for (const [method, path] of [
          ["GET", base(id)],
          ["POST", document(id)],
          ["GET", document(id) + "/xml"],
        ] as const) {
          expect(
            (await call(method, path, actor)).statusCode,
            `${actor} ${method}`,
          ).toBe(expected);
        }
      }
      expect(
        (await call("GET", base(id), "owner", fixture.otherProjectId))
          .statusCode,
      ).toBe(404);
      vi.stubEnv("EXECUTION_MODE", "live");
      try {
        expect((await call("GET", base(id))).json()).toMatchObject({
          active: false,
        });
        expect((await call("POST", document(id))).statusCode).toBe(404);
      } finally {
        vi.stubEnv("EXECUTION_MODE", "test");
      }
    });

    it.skipIf(!realValidator)(
      "archives one proven artifact with concurrency and byte-identical download",
      async () => {
        const id = await seed("eligible");
        expect((await call("GET", base(id))).json()).toMatchObject({
          invoice: { status: "not_exported" },
        });
        const results = await Promise.all([
          call("POST", document(id)),
          call("POST", document(id)),
        ]);
        for (const result of results)
          expect(result.statusCode, result.body).toBe(200);
        const receipt = results[0]!.json();
        expect(receipt).toMatchObject({
          kind: "invoice",
          documentId: id,
          status: "valid",
          issues: [],
        });
        expect(results[1]!.json()).toEqual(receipt);

        const artifact = await call("GET", document(id) + "/xml");
        expect(artifact.statusCode, artifact.body).toBe(200);
        expect(artifact.headers["content-disposition"]).toMatch(
          /^attachment;/u,
        );
        expect(artifact.headers.etag).toBe(`"${receipt.sha256}"`);
        expect(digest(artifact.rawPayload)).toBe(receipt.sha256);
        expect(artifact.body).toContain(">1190.00</cbc:PayableAmount>");
        expect((await call("GET", document(id) + "/xml")).rawPayload).toEqual(
          artifact.rawPayload,
        );

        const stored = await fixture.run(async (tx, scope) => ({
          archive: await tx.entity.count({
            where: {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              kind: SALES_XRECHNUNG_KIND,
              data: { path: ["originalInvoiceId"], equals: id },
            },
          }),
          original: await tx.financeIssuedInvoice.findUniqueOrThrow({
            where: { id },
            select: { pdf: true, sha256: true },
          }),
        }));
        expect(stored.archive).toBe(1);
        expect(Buffer.from(stored.original.pdf)).toEqual(pdf);
        expect(stored.original.sha256).toBe(digest(pdf));
      },
      60_000,
    );

    it.skipIf(!realValidator)(
      "persists official rule diagnostics when source totals disagree",
      async () => {
        const id = await seed("incorrect_total");
        const result = await call("POST", document(id));
        expect(result.statusCode, result.body).toBe(200);
        const receipt = result.json();
        expect(receipt.status).toBe("invalid");
        expect(receipt.issues).toContainEqual(
          expect.objectContaining({ code: "BR-CO-15", severity: "error" }),
        );
        expect((await call("POST", document(id))).json()).toEqual(receipt);
        expect((await call("GET", document(id) + "/xml")).statusCode).toBe(404);
      },
    );
  },
);
