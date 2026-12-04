import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import type {
  ProductSafetyAssessment,
  SafetyArticle,
  SafetySettings,
  safetyParties,
  safetyProfile,
  safetyProfileEdit,
} from "../../../packages/schemas/src/inventory-safety.ts";
import type { z } from "zod";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

type Role = "owner" | "viewer";
type Method = "GET" | "POST" | "PATCH" | "PUT";
type Article = { id: string; name: string; sku: string; version: number };
type Profile = z.infer<typeof safetyProfile>;
type ProfileEdit = z.infer<typeof safetyProfileEdit>;
const document = (text: string) => ({
  schema: "orbit-doc",
  version: 1,
  blocks: [{ type: "paragraph", content: [{ text }] }],
});
const blankSettings: SafetySettings = {
  model: null,
  responsible: null,
  warningApplicability: { state: "unknown", reason: null },
  ce: { state: "unknown", reason: null, marking: null },
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.7a Inventory product safety over PostgreSQL",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let neighbor: string;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    let requestNo = 0;

    function call(
      method: Method,
      path: string,
      payload?: object,
      role: Role = "owner",
      projectId = project,
    ) {
      requestNo += 1;
      return app.inject({
        method,
        url: `/api/projects/${projectId}/inventory${path}`,
        remoteAddress: [
          198,
          20,
          Math.floor(requestNo / 250),
          (requestNo % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function ok<T>(pending: ReturnType<typeof call>) {
      const response = await pending;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }

    async function fails(
      pending: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const response = await pending;
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }

    const safetyPath = ({ id }: Article) => `/articles/${id}/safety`;
    const create = (sku: string, fields: object = {}) =>
      ok<Article>(
        call("POST", "/articles", {
          sku,
          name: sku,
          baseUnitCode: "piece",
          ...fields,
        }),
      );
    const read = (article: Article) =>
      ok<SafetyArticle>(call("GET", safetyPath(article)));
    const edit = (
      article: Article,
      previous: SafetyArticle,
      change: Partial<SafetySettings>,
    ) =>
      ok<SafetyArticle>(
        call("PUT", safetyPath(article), {
          ...previous.settings,
          ...change,
          version: previous.version,
        }),
      );
    const profileInput = (
      key: string,
      rules: ProfileEdit["rules"],
      fields: Partial<ProfileEdit> = {},
    ): ProfileEdit => ({
      key,
      label: key,
      baseVersion: null,
      market: "DE",
      language: "en",
      channel: "internal",
      rules,
      warningLanguages: [],
      requireGtin: false,
      requireModel: false,
      includeComponents: false,
      ...fields,
    });
    const makeProfile = (
      key: string,
      rules: ProfileEdit["rules"],
      fields: Partial<ProfileEdit> = {},
    ) =>
      ok<Profile>(
        call("POST", "/safety-profiles", profileInput(key, rules, fields)),
      );
    const check = (article: Article, profile: Profile) =>
      ok<ProductSafetyAssessment>(
        call(
          "GET",
          `${safetyPath(article)}/check?${new URLSearchParams({
            profileId: profile.id,
            market: profile.market,
            language: profile.language,
            channel: profile.channel,
          })}`,
        ),
      );
    const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
      scoped(workspaceId, project, fn);
    const scope = () => ({ workspaceId, projectId: project });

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
      for (const role of ["owner", "viewer"] as const) {
        const email = `safety-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: role === "owner" ? "198.18.92.10" : "198.18.92.11",
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic safety workspace",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role,
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function addProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            language: "en",
            contentLanguages: ["en", "de", "fr"],
            members: {
              create: { userId: accounts.get("viewer")!.id, role: "viewer" },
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
              enabled: true,
            },
          }),
        );
        return id;
      }
      project = await addProject("Safety project");
      neighbor = await addProject("Neighboring safety project");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.delete({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("uses canonical business contacts, keeps the manufacturer member separate, and invalidates revisions after contact changes", async () => {
      const maker = await ok<{
        id: string;
        version: number;
        partnerId: string;
      }>(
        call("POST", "/manufacturers", {
          partnerName: "Synthetic valve manufacturing",
          responsibleUserId: accounts.get("owner")!.id,
        }),
      );
      const article = await create("SAFE-CONTACT", {
        manufacturerId: maker.id,
      });
      const requirement = await makeProfile("technical-contact", [
        "identity",
        "manufacturer",
        "responsible",
      ]);
      const { crmAddress, crmContact } = await run(async (tx) => {
        const crmParty = {
          ...scope(),
          partnerId: maker.partnerId,
          audience: "crm",
        };
        const crmAddress = await tx.businessPartnerAddress.create({
          data: {
            ...crmParty,
            id: randomUUID(),
            kind: "business",
            street: "Customer office",
            postalCode: "10100",
            city: "Fixture town",
            countryCode: "DE",
          },
        });
        const crmContact = await tx.businessPartnerContact.create({
          data: {
            ...crmParty,
            id: randomUUID(),
            kind: "general",
            email: "private-crm@example.invalid",
            preferred: true,
          },
        });
        return { crmAddress, crmContact };
      });
      const incomplete = await check(article, requirement);
      expect(incomplete.status).toBe("incomplete");
      expect(incomplete.issues.map(({ code }) => code)).toEqual([
        "MANUFACTURER_CONTACT_INCOMPLETE",
        "RESPONSIBLE_DESIGNATION_MISSING",
      ]);
      const withContact = await ok<{
        version: number;
        addresses: { id: string }[];
        contacts: { id: string }[];
      }>(
        call("PATCH", `/manufacturers/${maker.id}`, {
          version: maker.version,
          addresses: [
            {
              kind: "registered",
              street: "Fixture street",
              houseNumber: "1",
              extra: "Private instructions",
              postalCode: "10100",
              city: "Fixture town",
              countryCode: "DE",
            },
          ],
          contacts: [
            {
              kind: "general",
              name: "Non-public desk contact",
              department: "Internal department",
              email: "products@example.invalid",
              phone: "+49 1234",
              preferred: true,
            },
          ],
        }),
      );
      const makerOnly = await check(article, requirement);
      expect(makerOnly.issues.map(({ code }) => code)).toEqual([
        "RESPONSIBLE_DESIGNATION_MISSING",
      ]);
      const assignment = {
        partnerId: maker.partnerId,
        addressId: withContact.addresses[0]!.id,
        contactId: withContact.contacts[0]!.id,
        role: "manufacturer" as const,
        reason: "Express written designation",
        validFrom: null,
        validUntil: null,
      };
      const partySearch = await ok<z.infer<typeof safetyParties>>(
        call("GET", "/safety-parties?q=Synthetic%20valve"),
      );
      expect(partySearch.items).toMatchObject([
        {
          id: maker.partnerId,
          addresses: [{ id: assignment.addressId, street: "Fixture street" }],
          contacts: [
            { id: assignment.contactId, email: "products@example.invalid" },
          ],
        },
      ]);
      const prior = await read(article);
      for (const crmOnly of [
        { addressId: crmAddress.id },
        { contactId: crmContact.id },
      ]) {
        await fails(
          call("PUT", safetyPath(article), {
            ...prior.settings,
            responsible: { ...assignment, ...crmOnly },
            version: prior.version,
          }),
          404,
          "NOT_FOUND",
        );
      }
      const saved = await edit(article, prior, {
        responsible: assignment,
      });
      const verified = await check(article, requirement);
      expect(verified).toMatchObject({
        status: "complete",
        articleId: article.id,
        product: { identity: { sku: article.sku, gtin: null } },
      });
      const publicContact = {
        name: "Synthetic valve manufacturing",
        street: "Fixture street",
        houseNumber: "1",
        postalCode: "10100",
        city: "Fixture town",
        countryCode: "DE",
        email: "products@example.invalid",
      };
      expect(verified.product?.manufacturer).toEqual(publicContact);
      expect(verified.product?.responsible).toEqual(publicContact);
      expect(saved.settingsHistory[0]).toMatchObject({
        articleVersion: saved.version,
        settings: { responsible: assignment },
      });
      const external = await makeProfile(
        "external-contact",
        ["manufacturer", "responsible"],
        { channel: "external" },
      );
      expect((await check(article, external)).product?.responsible).toEqual(
        publicContact,
      );

      expect(verified.sourceRevisions).toMatchObject([
        {
          articleId: article.id,
          articleVersion: saved.version,
          manufacturer: {
            manufacturerId: maker.id,
            partnerId: maker.partnerId,
          },
          responsible: {
            partnerId: maker.partnerId,
            addressId: assignment.addressId,
            contactId: assignment.contactId,
          },
        },
      ]);
      for (const fields of [{ addresses: [] }, { contacts: [] }])
        await fails(
          call("PATCH", `/manufacturers/${maker.id}`, {
            version: withContact.version,
            ...fields,
          }),
          409,
          "SAFETY_PARTNER_REFERENCE_IN_USE",
        );
      expect((await check(article, requirement)).revision).toBe(
        verified.revision,
      );

      await run((tx) =>
        tx.businessPartnerContact.update({
          where: { id: assignment.contactId },
          data: { email: "new-products@example.invalid" },
        }),
      );
      const newer = await check(article, requirement);
      expect(newer.revision).not.toBe(verified.revision);
      expect(newer.product?.responsible?.email).toBe(
        "new-products@example.invalid",
      );
      expect(verified.product?.responsible?.email).toBe(
        "products@example.invalid",
      );
    });

    it("requires the exact requested language, keeps deliberate empty and draft texts unresolved, and distinguishes explicit nonapplicability", async () => {
      const article = await create("SAFE-LANGUAGE");
      const fr = await makeProfile("warning-fr", ["warning"], {
        language: "fr",
        market: "FR",
      });
      let row = await edit(article, await read(article), {
        warningApplicability: { state: "applicable", reason: null },
      });
      const publish = async (
        language: string,
        body: object | null,
        status = "ready",
      ) => {
        row = await ok<SafetyArticle>(
          call("POST", safetyPath(article) + "/warnings", {
            version: row.version,
            language,
            body,
            status,
          }),
        );
      };
      await publish("de", document("Schutzbrille tragen."));
      expect((await check(article, fr)).issues).toEqual([
        {
          articleId: article.id,
          code: "WARNING_LANGUAGE_MISSING",
          field: "warnings",
          language: "fr",
        },
      ]);
      await publish("fr", document("Porter des lunettes de sécurité."));
      const ready = await check(article, fr);
      expect(ready.status).toBe("complete");
      expect(ready.product?.warnings[0]).toMatchObject({
        language: "fr",
        revision: 1,
        text: "Porter des lunettes de sécurité.",
      });
      await publish("fr", document("Brouillon"), "draft");
      expect((await check(article, fr)).status).toBe("incomplete");
      await publish("fr", null);
      const empty = await check(article, fr);
      expect(empty.issues[0]).toMatchObject({
        code: "WARNING_LANGUAGE_MISSING",
        language: "fr",
        sourceId:
          row.warnings[0]?.language === "fr"
            ? row.warnings[0].id
            : row.warnings.find(({ language }) => language === "fr")!.id,
      });
      expect(empty.product?.warnings).toEqual([]);
      expect(empty.revision).not.toBe(ready.revision);
      row = await edit(article, row, {
        warningApplicability: {
          state: "not_applicable",
          reason: "Synthetic risk assessment",
        },
      });
      expect((await check(article, fr)).status).toBe("complete");
      expect(
        row.warnings
          .filter(({ language }) => language === "fr")
          .map(({ revision, status }) => [revision, status]),
      ).toEqual([
        [3, "ready"],
        [2, "draft"],
        [1, "ready"],
      ]);
      const missingLocale = await makeProfile(
        "warning-includes-it",
        ["warning"],
        { warningLanguages: ["it"] },
      );
      expect((await check(article, missingLocale)).issues).toEqual([
        {
          articleId: article.id,
          code: "WARNING_LANGUAGE_NOT_CONFIGURED",
          field: "warnings",
          language: "it",
        },
      ]);
    });

    it("requires an explicit CE decision, serializes competing edits, and scopes profiles and direct reads", async () => {
      const article = await create("SAFE-REVISION");
      const ce = await makeProfile("ce", ["ce", "declaration"]);
      const noContext = await ok<ProductSafetyAssessment>(
        call("GET", safetyPath(article) + "/check"),
      );
      expect(noContext).toMatchObject({ status: "not_checked", product: null });
      expect((await check(article, ce)).issues).toEqual([
        {
          articleId: article.id,
          code: "CE_APPLICABILITY_UNKNOWN",
          field: "ce",
        },
      ]);

      const row = await read(article);
      const invalid = {
        ...row.settings,
        ce: { state: "not_applicable", reason: null, marking: null },
        version: row.version,
      };
      const invalidReply = await call("PUT", safetyPath(article), invalid);
      expect(invalidReply.statusCode).toBe(400);
      expect((await read(article)).version).toBe(row.version);
      const contenders = await Promise.all(
        ["Decision before specifications", "Decision after review"].map(
          (reason) =>
            call("PUT", safetyPath(article), {
              ...blankSettings,
              version: row.version,
              ce: { state: "applicable", reason, marking: null },
            }),
        ),
      );
      expect(contenders.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        contenders.find(({ statusCode }) => statusCode === 409)!.json(),
      ).toMatchObject({ error: { code: "ARTICLE_VERSION_CONFLICT" } });
      const after = await read(article);
      expect(after.settingsHistory).toHaveLength(1);
      expect((await check(article, ce)).issues.map(({ code }) => code)).toEqual(
        ["CE_MARKING_MISSING", "DECLARATION_MISSING"],
      );

      await edit(article, after, {
        ce: {
          state: "not_applicable",
          reason: "Documented product scope",
          marking: null,
        },
      });
      expect((await check(article, ce)).status).toBe("complete");
      const next = await makeProfile("ce", ["ce", "identity"], {
        baseVersion: ce.version,
        requireGtin: true,
      });
      expect((await check(article, ce)).status).toBe("not_checked");
      expect(
        (await check(article, next)).issues.map(({ code }) => code),
      ).toEqual(["GTIN_MISSING"]);
      await fails(
        call("GET", safetyPath(article), undefined, "owner", neighbor),
        404,
        "NOT_FOUND",
      );
      await fails(
        call("GET", safetyPath(article), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
    });

    it("keeps warning adoption explicit and binds group evidence to selected concrete variants and versions", async () => {
      const taxonomy = await ok<Article>(
        call("POST", "/attribute-groups", {
          code: "SAFETY-OPTIONS",
          name: "Synthetic safety options",
        }),
      );
      const axis = await ok<Article>(
        call("POST", "/attributes", {
          groupId: taxonomy.id,
          code: "SAFETY-POWER",
          name: "Power",
          kind: "single",
          variantAxis: true,
        }),
      );
      const options: Article[] = [];
      for (const code of ["LOW", "MEDIUM", "HIGH"])
        options.push(
          await ok<Article>(
            call("POST", `/attributes/${axis.id}/options`, {
              code,
              name: code,
            }),
          ),
        );
      const { group } = await ok<{ group: Article }>(
        call("POST", "/variant-groups", {
          code: "SAFETY-FAMILY",
          name: "Synthetic safety family",
          baseUnitCode: "piece",
          axisIds: [axis.id],
        }),
      );
      const groupPath = `/variant-groups/${group.id}`;
      const apply = async (version: number, choices: Article[]) => {
        const { variants } = await ok<{ variants: { articleId: string }[] }>(
          call("POST", groupPath + "/apply", {
            activate: true,
            version,
            variants: choices.map((option) => ({
              optionIds: [option.id],
              sku: `SAFE-${option.name}`,
            })),
          }),
        );
        return Promise.all(
          variants.map(({ articleId }) =>
            ok<Article>(call("GET", "/articles/" + articleId)),
          ),
        );
      };
      const [a, b] = await apply(group.version, options.slice(0, 2));
      const prof = await makeProfile(
        "technical-variant",
        ["identity", "warning", "ce", "declaration"],
        { language: "fr" },
      );
      const decisions = {
        warningApplicability: { state: "applicable" as const, reason: null },
        ce: {
          state: "applicable" as const,
          reason: "Synthetic conformity policy",
          marking: "CE",
        },
      };
      let first = await edit(a!, await read(a!), decisions);
      let second = await edit(b!, await read(b!), decisions);
      const putWarning = (
        article: Article,
        previous: SafetyArticle,
        text: object | null,
        sourceRevisionId?: string,
      ) =>
        ok<SafetyArticle>(
          call("POST", safetyPath(article) + "/warnings", {
            version: previous.version,
            language: "fr",
            status: "ready",
            body: text,
            sourceRevisionId,
          }),
        );
      first = await putWarning(a!, first, document("Tenir éloigné de l’eau."));
      const origin = first.warnings[0]!;
      expect(second.warnings).toEqual([]);
      expect((await read(b!)).warningSources).toMatchObject([
        { id: origin.id, articleId: a!.id, revision: 1 },
      ]);
      second = await putWarning(b!, second, null, origin.id);
      expect(second.warnings[0]).toMatchObject({
        articleId: b!.id,
        sourceRevisionId: origin.id,
        body: origin.body,
      });
      first = await putWarning(a!, first, document("Précaution révisée."));
      expect((await check(b!, prof)).product?.warnings[0]?.text).toBe(
        "Tenir éloigné de l’eau.",
      );

      const actor = accounts.get("owner")!.id;
      const asset = { ...scope(), id: randomUUID(), kind: "document" };
      async function fileVersion(
        tx: DbTx,
        number: number,
        predecessorId?: string,
      ) {
        const fileId = randomUUID();
        await tx.file.create({
          data: {
            ...scope(),
            id: fileId,
            moduleId: "inventory",
            key: `projects/${project}/inventory/${fileId}`,
            name: "Synthetic declaration.pdf",
            mime: "application/pdf",
            size: 2,
            sha256: String(number).repeat(64),
            encryption: "aes-256-gcm/v1",
            createdBy: actor,
          },
        });
        const version = await tx.inventoryMediaVersion.create({
          data: {
            ...scope(),
            id: randomUUID(),
            assetId: asset.id,
            fileId,
            number,
            label: `DECL-${number}`,
            title: "Synthetic manufacturer declaration",
            language: "fr",
            issuer: "Synthetic manufacturer",
            predecessorId,
            createdBy: actor,
          },
        });
        await tx.inventoryMediaAsset.update({
          where: { id: asset.id },
          data: { currentVersionId: version.id },
        });
        return version;
      }
      const { version, assignment } = await run(async (tx) => {
        await tx.inventoryMediaAsset.create({ data: asset });
        const version = await fileVersion(tx, 1);
        const assignment = await tx.inventoryMediaAssignment.create({
          data: {
            ...scope(),
            id: randomUUID(),
            kind: "document",
            role: "conformity",
            ownerKind: "variant-groups",
            variantGroupId: group.id,
            assetId: asset.id,
          },
        });
        return { version, assignment };
      });
      const bind = {
        version: first.version,
        assignmentId: assignment.id,
        fileVersionId: version.id,
        reference: "SCOPE-A-B",
        reviewOn: null,
      };
      await fails(
        call("POST", safetyPath(a!) + "/declarations", {
          ...bind,
          coverage: [a!.id, group.id],
        }),
        404,
        "NOT_FOUND",
      );
      expect((await read(a!)).version).toBe(first.version);
      const declaration = await ok<SafetyArticle>(
        call("POST", safetyPath(a!) + "/declarations", {
          ...bind,
          coverage: [a!.id, b!.id],
        }),
      );
      expect(declaration.declarations).toMatchObject([
        {
          fileVersionId: version.id,
          coverage: expect.arrayContaining([a!.id, b!.id]),
          releaseId: null,
        },
      ]);
      const newer = await run((tx) => fileVersion(tx, 2, version.id));
      for (const covered of [a!, b!]) {
        const verified = await check(covered, prof);
        expect(verified).toMatchObject({
          status: "complete",
          product: {
            identity: { articleId: covered.id, variant: { groupId: group.id } },
            declarations: [
              { fileVersionId: version.id, versionLabel: "DECL-1" },
            ],
          },
        });
        expect(
          (await read(covered)).media.map(({ fileVersionId }) => fileVersionId),
        ).toEqual([newer.id, version.id]);
      }
      const groupRevision = await ok<{ group: Article }>(
        call("GET", groupPath),
      );
      const [c] = await apply(groupRevision.group.version, options.slice(2));
      await edit(c!, await read(c!), decisions);
      const newVariant = await check(c!, prof);
      expect(newVariant.issues.map(({ code }) => code)).toEqual([
        "WARNING_LANGUAGE_MISSING",
        "DECLARATION_MISSING",
      ]);
      expect(newVariant.product?.declarations).toEqual([]);
      expect((await read(c!)).warnings).toEqual([]);
      expect(newVariant.product?.identity.variant?.options).toEqual([
        { optionId: options[2]!.id, label: "HIGH" },
      ]);
    });
  },
);
