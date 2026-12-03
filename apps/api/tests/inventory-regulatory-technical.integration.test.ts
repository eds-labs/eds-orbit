import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import {
  emptyTechnicalData,
  type TechnicalData,
  type TechnicalSafetyView,
  type WeeeRegistrationData,
} from "../../../packages/schemas/src/inventory-regulatory-technical.ts";
import type {
  ProductSafetyAssessment,
  SafetyArticle,
} from "../../../packages/schemas/src/inventory-safety.ts";
import type { ProductOperationInput } from "../../../packages/schemas/src/inventory-regulatory.ts";
import { makeAuth } from "../src/auth.ts";
import { assessDispatchTransport } from "../src/modules/inventory/regulatory-technical.ts";
import { buildServer } from "../src/server.ts";

type Article = { id: string; version: number };
type Method = "GET" | "POST" | "PUT";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.7b regulatory technical data with PostgreSQL",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let principal: { id: string; cookie: string };
    let workspaceId: string;
    let project: string;
    let neighbor: string;
    let sequence = 0;
    const tenant = (id = project) => ({ workspaceId, projectId: id });
    const actor = () => ({
      ...tenant(),
      userId: principal.id,
      role: "owner" as const,
    });
    const run = <T>(fn: (tx: DbTx) => Promise<T>, id = project) =>
      scoped(workspaceId, id, fn);

    function call(
      method: Method,
      path: string,
      payload?: object,
      projectId = project,
    ) {
      sequence += 1;
      return app.inject({
        method,
        url: `/api/projects/${projectId}/inventory${path}`,
        remoteAddress: [
          198,
          20,
          Math.floor(sequence / 250),
          (sequence % 250) + 1,
        ].join("."),
        headers: { origin: process.env.APP_ORIGIN!, cookie: principal.cookie },
        ...(payload ? { payload } : {}),
      });
    }
    async function ok<T>(pending: ReturnType<typeof call>) {
      const response = await pending;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }
    const safetyPath = (article: Article) => `/articles/${article.id}/safety`;
    const techPath = (article: Article) => `${safetyPath(article)}/technical`;
    const create = (sku: string, id = project) =>
      ok<Article>(
        call(
          "POST",
          "/articles",
          { sku, name: sku, baseUnitCode: "piece" },
          id,
        ),
      );
    const read = (article: Article) =>
      ok<TechnicalSafetyView>(call("GET", techPath(article)));
    const save = (
      article: Article,
      data: TechnicalData,
      version = article.version,
    ) => ok<SafetyArticle>(call("PUT", techPath(article), { version, data }));
    async function check(
      article: Article,
      rule: string,
      channel: "internal" | "external" = "internal",
      market = "DE",
    ) {
      const profile = await ok<{ id: string }>(
        call("POST", "/safety-profiles", {
          key: `technical-${sequence}`,
          label: "Synthetic technical assessment",
          baseVersion: null,
          market,
          language: "en",
          channel,
          rules: [rule],
          warningLanguages: [],
          requireGtin: false,
          requireModel: false,
          includeComponents: false,
        }),
      );
      return ok<ProductSafetyAssessment>(
        call(
          "GET",
          `${safetyPath(article)}/check?${new URLSearchParams({ profileId: profile.id, market, language: "en", channel })}`,
        ),
      );
    }
    async function proof(
      article: Article,
      kind: "document" | "image",
      projectId = project,
    ) {
      return run(async (tx) => {
        const where = tenant(projectId);
        const fileId = randomUUID();
        const assetId = randomUUID();
        await tx.file.create({
          data: {
            ...where,
            id: fileId,
            moduleId: "inventory",
            key: `projects/${projectId}/inventory/${fileId}`,
            name:
              kind === "image" ? "Synthetic label.png" : "Synthetic proof.pdf",
            mime: kind === "image" ? "image/png" : "application/pdf",
            size: 2,
            sha256: "0".repeat(64),
            encryption: "aes-256-gcm/v1",
            createdBy: principal.id,
          },
        });
        await tx.inventoryMediaAsset.create({
          data: { ...where, id: assetId, kind },
        });
        const version = await tx.inventoryMediaVersion.create({
          data: {
            ...where,
            id: randomUUID(),
            assetId,
            fileId,
            number: 1,
            label: "Revision 1",
            title: "Synthetic evidence",
            language: "en",
            createdBy: principal.id,
          },
        });
        await tx.inventoryMediaAsset.update({
          where: { id: assetId },
          data: { currentVersionId: version.id },
        });
        const assignment = await tx.inventoryMediaAssignment.create({
          data: {
            ...where,
            id: randomUUID(),
            kind,
            role: kind === "image" ? "product" : "conformity",
            ownerKind: "articles",
            articleId: article.id,
            assetId,
          },
        });
        return { assignmentId: assignment.id, fileVersionId: version.id };
      }, projectId);
    }
    const decision = { state: "applicable" as const, reason: null };

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      const email = `technical-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: "Synthetic technical owner" },
      });
      const signIn = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: "198.18.97.1",
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(signIn.statusCode).toBe(200);
      const cookies = signIn.headers["set-cookie"];
      principal = {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      };
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic technical workspace",
            members: { create: [{ userId: principal.id, role: "owner" }] },
          },
        })
      ).id;
      async function addProject(name: string) {
        const { id } = await authDb.project.create({
          data: { workspaceId, name, language: "en", contentLanguages: ["en"] },
        });
        await run(
          (tx) =>
            tx.projectModule.create({
              data: {
                ...tenant(id),
                moduleId: "inventory",
                moduleVersion: "1.0.0",
                enabled: true,
              },
            }),
          id,
        );
        return id;
      }
      project = await addProject("Technical safety project");
      neighbor = await addProject("Technical safety neighboring project");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.delete({ where: { id: workspaceId } });
      if (principal) await authDb.user.delete({ where: { id: principal.id } });
    });

    it("shares current WEEE revisions across explicit scopes and leaves old checks unchanged", async () => {
      const [first, second, unrelated] = await Promise.all([
        create("WEEE-A"),
        create("WEEE-B"),
        create("WEEE-C"),
      ]);
      const holder = await run((tx) =>
        tx.financeCounterparty.create({
          data: {
            ...tenant(),
            id: randomUUID(),
            name: "Synthetic registered producer",
            normalizedName: "synthetic registered producer",
          },
        }),
      );
      const proofVersion = await proof(first, "document");
      const scope = { brand: "Synthetic Brand", equipment: "Fixture devices" };
      const registration: WeeeRegistrationData = {
        holderId: holder.id,
        market: "DE",
        system: "de_ear",
        authority: "stiftung ear",
        number: "00123456",
        role: "producer",
        scopes: [scope],
        validFrom: null,
        validUntil: null,
        verification: { kind: "manual", source: "Original fixture notice" },
        evidence: proofVersion,
      };
      const created = await ok<SafetyArticle>(
        call("POST", `${techPath(first)}/registrations`, {
          version: first.version,
          data: registration,
        }),
      );
      const directory = await read(first);
      const stored = directory.registrations[0]!;
      expect(stored.data).toMatchObject({
        number: "00123456",
        verification: { kind: "manual" },
      });
      const link = {
        ...scope,
        registrationId: stored.id,
        market: "DE",
        holderId: holder.id,
        role: "producer" as const,
      };
      const firstSaved = await save(
        first,
        { ...emptyTechnicalData, weee: { ...decision, links: [link] } },
        created.version,
      );
      await save(second, {
        ...emptyTechnicalData,
        weee: { ...decision, links: [link] },
      });
      const historical = await check(first, "weee");
      expect(historical.status).toBe("complete");
      expect((await check(second, "weee")).status).toBe("complete");
      expect(
        (await check(second, "weee", "internal", "FR")).issues.map(
          (issue) => issue.code,
        ),
      ).toContain("WEEE_MARKET_COVERAGE_REQUIRED");
      expect(
        (await check(unrelated, "weee")).issues.map((issue) => issue.code),
      ).toContain("REGULATORY_APPLICABILITY_UNKNOWN");

      const mismatch = { ...link, role: "importer" as const };
      await save(unrelated, {
        ...emptyTechnicalData,
        weee: { ...decision, links: [mismatch] },
      });
      expect(
        (await check(unrelated, "weee")).issues.map((issue) => issue.code),
      ).toContain("WEEE_DESIGNATION_MISMATCH");
      await ok(
        call("POST", `${techPath(first)}/registrations`, {
          version: firstSaved.version,
          registrationId: stored.id,
          registrationRevision: stored.revision,
          data: {
            ...registration,
            scopes: [{ ...scope, equipment: "Changed scope" }],
          },
        }),
      );
      expect(
        (await check(first, "weee")).issues.map((issue) => issue.code),
      ).toContain("WEEE_DESIGNATION_MISMATCH");
      const current = await check(second, "weee");
      expect(current.status).toBe("incomplete");
      expect(current.revision).not.toBe(historical.revision);
      expect(historical.status).toBe("complete");
      const rows = await run((tx) =>
        tx.inventoryWeeeRegistrationRevision.findMany({
          where: { ...tenant(), registrationId: stored.id },
          orderBy: { revision: "asc" },
        }),
      );
      expect(rows.map((row) => row.data)).toMatchObject([
        { scopes: [scope] },
        { scopes: [{ ...scope, equipment: "Changed scope" }] },
      ]);
      expect(rows.map((row) => row.evidenceVersionId)).toEqual([
        proofVersion.fileVersionId,
        proofVersion.fileVersionId,
      ]);
      expect(
        (await call("GET", techPath(first), undefined, neighbor)).statusCode,
      ).toBe(404);
    });

    it("keeps battery categories, quantities and unknown values distinct and rejects concurrent stale writes", async () => {
      const article = await create("BATTERY-A");
      const firstProof = await proof(article, "document");
      const battery = {
        placement: "contained",
        category: "portable",
        chemistry: "Synthetic sealed cell",
        count: 2,
        facts: {
          energy: { value: "0", unit: "Wh" },
          capacity: null,
          voltage: null,
          mass: null,
          lithiumContent: null,
        },
        status: "ready",
        source: "Fixture source",
        evidence: firstProof,
      } as const;
      expect((await check(article, "battery")).status).toBe("incomplete");
      const negative = {
        ...emptyTechnicalData,
        battery: {
          state: "not_present" as const,
          reason: "Explicit recorded absence",
          configurations: [],
        },
      };
      const first = await save(article, negative);
      expect((await check(article, "battery")).status).toBe("complete");
      const data: TechnicalData = {
        ...emptyTechnicalData,
        battery: {
          ...decision,
          configurations: [
            battery,
            {
              ...battery,
              placement: "supplied",
              category: "industrial",
              count: 1,
              facts: {
                ...battery.facts,
                energy: { value: "0.001", unit: "kWh" },
              },
            },
          ],
        },
      };
      const saves = await Promise.all(
        [1, 2].map(() =>
          call("PUT", techPath(article), { version: first.version, data }),
        ),
      );
      expect(saves.map((result) => result.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const current = await read(article);
      expect(current.data.battery.configurations).toEqual(
        data.battery.configurations,
      );
      const checked = await check(article, "battery");
      expect(checked).toMatchObject({
        status: "complete",
        product: {
          regulatory: {
            battery: [
              "2 × Synthetic sealed cell (portable) · 0 Wh",
              "1 × Synthetic sealed cell (industrial) · 0.001 kWh",
            ],
          },
        },
      });
      expect((await check(article, "battery", "external")).status).toBe(
        "incomplete",
      );
    });

    it("uses the transport mode and real shipment context and distinguishes a damaged battery return", async () => {
      const article = await create("TRANSPORT-A");
      const caseProof = await proof(article, "document");
      const data: TechnicalData = {
        ...emptyTechnicalData,
        battery: { ...decision, configurations: [] },
        transport: {
          ...decision,
          requireForDispatch: true,
          declarations: [
            {
              mode: "road",
              rulebook: "Synthetic mode rules",
              ruleVersion: "Fixture 1",
              status: "ready",
              unNumber: "UN0000",
              shippingName: "Synthetic mode declaration",
              hazardClass: "Fixture class",
              subsidiaryRisk: null,
              packingGroup: "not_applicable",
              packingGroupReason: "Fixture group not assigned",
              basis: { value: "1", unit: "g" },
              source: "Fixture source",
              evidence: caseProof,
            },
          ],
        },
      };
      const saved = await save(article, data);
      expect((await check(article, "transport")).status).toBe("complete");
      const context: Pick<
        ProductOperationInput,
        "action" | "items" | "destinationCountry" | "shipment"
      > = {
        action: "dispatch",
        items: [{ articleId: article.id, quantity: "1", unit: "piece" }],
        destinationCountry: "DE",
        shipment: {
          mode: "road",
          carrier: "Fixture carrier",
          service: "Fixture service",
          packaging: "Fixture packaging",
          condition: "normal",
          weightGrams: 100,
        },
      };
      const inspect = (change: Partial<typeof context> = {}) =>
        run((tx) =>
          assessDispatchTransport(tx, actor(), { ...context, ...change }),
        );
      expect((await inspect({ shipment: null })).issues[0]?.code).toBe(
        "TRANSPORT_CONTEXT_REQUIRED",
      );
      expect(
        (await inspect({ shipment: { ...context.shipment!, mode: "air" } }))
          .issues[0]?.code,
      ).toBe("TRANSPORT_MODE_DECLARATION_REQUIRED");
      expect((await inspect()).issues[0]?.code).toBe(
        "TRANSPORT_AUTHORIZATION_REQUIRED",
      );
      await save(
        article,
        {
          ...data,
          transport: {
            ...data.transport,
            state: "not_applicable",
            reason: "Normal outgoing condition only",
          },
        },
        saved.version,
      );
      expect((await inspect()).issues).toEqual([]);
      expect(
        (
          await inspect({
            action: "return_transport",
            shipment: { ...context.shipment!, condition: "damaged" },
          })
        ).issues[0]?.code,
      ).toBe("TRANSPORT_CONDITION_REVIEW_REQUIRED");
    });

    it("validates energy classes by immutable scheme and restricts exact evidence to scope and channel", async () => {
      const first = await create("ENERGY-A");
      const outside = await create("ENERGY-FOREIGN", neighbor);
      const image = await proof(first, "image");
      const sheet = await proof(first, "document");
      const other = await proof(outside, "image", neighbor);
      const classification = {
        scheme: {
          productGroup: "Synthetic fixtures",
          scale: "A–G",
          ruleVersion: "Fixture 1",
          classes: ["A", "B", "C", "D", "E", "F", "G"],
        },
        rating: "B",
        status: "ready" as const,
        label: image,
        productSheet: sheet,
        source: "Fixture source",
        eprelReference: "https://eprel.ec.europa.eu/screen/product/test",
        consumption: null,
      };
      const desired: TechnicalData = {
        ...emptyTechnicalData,
        energy: { ...decision, classification },
      };
      const saveEnergy = (
        version: number,
        patch: Partial<typeof classification>,
      ) =>
        call("PUT", techPath(first), {
          version,
          data: {
            ...desired,
            energy: {
              ...desired.energy,
              classification: { ...classification, ...patch },
            },
          },
        });
      expect(
        (await saveEnergy(first.version, { rating: "A++" })).statusCode,
      ).toBe(400);
      expect(
        (await saveEnergy(first.version, { label: other })).statusCode,
      ).toBe(404);
      const chosen = await save(first, desired);
      expect(
        (
          await saveEnergy(chosen.version, {
            scheme: { ...classification.scheme, classes: ["A", "B", "C"] },
          })
        ).statusCode,
      ).toBe(422);
      expect((await check(first, "energy")).status).toBe("complete");
      expect(
        (await check(first, "energy", "external")).issues.map(
          (issue) => issue.code,
        ),
      ).toContain("ENERGY_SCHEME_OR_PROOF_REQUIRED");
      expect((await read(first)).data.energy.classification).toMatchObject({
        label: image,
        productSheet: sheet,
        scheme: { classes: classification.scheme.classes },
      });
    });
  },
);
