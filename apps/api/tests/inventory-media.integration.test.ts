import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import type {
  MediaAssignmentView,
  MediaVersionView,
} from "../src/modules/inventory/media-schemas.ts";
import { resolveReleasedMedia } from "../src/modules/inventory/media.ts";

type Account = "owner" | "editor" | "viewer";
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type OwnerRow = { id: string; version: number };
type MediaCollection = {
  items: MediaAssignmentView[];
  filesAvailable: boolean;
};
const assets = (kind: string, id: string) => `/${kind}/${id}/media`;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4d Inventory media and versioned documents",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let png: Buffer;
    let project: string;
    let neighbor: string;
    let disabled: string;
    let nextRequest = 0;
    const accounts = new Map<Account, { id: string; cookie: string }>();

    function call(
      method: Method,
      path: string,
      options: {
        project?: string;
        actor?: Account;
        payload?: object | Buffer;
        mime?: string;
        name?: string;
      } = {},
    ) {
      nextRequest++;
      return app.inject({
        method,
        url: `/api/projects/${options.project ?? project}/inventory${path}`,
        remoteAddress: [
          198,
          20,
          Math.floor(nextRequest / 250),
          (nextRequest % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(options.actor ?? "owner")!.cookie,
          ...(options.mime && {
            "content-type": "application/octet-stream",
            "x-file-type": options.mime,
            "x-file-name": encodeURIComponent(options.name ?? "synthetic-file"),
          }),
        },
        ...(options.payload ? { payload: options.payload } : {}),
      });
    }

    async function ok<T>(request: ReturnType<typeof call>, code = 200) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(code);
      return response.json<T>();
    }
    async function fails(
      request: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      if (code) expect(response.json()).toMatchObject({ error: { code } });
    }
    const insertArticle = (sku: string, projectId = project) =>
      ok<OwnerRow>(
        call("POST", "/articles", {
          project: projectId,
          payload: { sku, name: sku, baseUnitCode: "piece" },
        }),
      );
    const insertCategory = (name: string) =>
      ok<OwnerRow>(
        call("POST", "/categories", {
          payload: { name, parentId: null, sortOrder: 0 },
        }),
      );
    async function upload(
      path: string,
      query: string,
      payload: Buffer,
      mime: string,
    ) {
      return (
        await ok<{ item: MediaAssignmentView }>(
          call("POST", path + "?" + query, {
            payload,
            mime,
            name: "Synthetic " + mime.split("/")[1],
          }),
          201,
        )
      ).item;
    }
    const image = (path: string) =>
      upload(path + "/upload", "kind=image&role=product", png, "image/png");
    const document = (path: string, title: string) =>
      upload(
        path + "/upload",
        `kind=document&role=manual&title=${encodeURIComponent(title)}&language=de&validUntil=2020-01-01`,
        Buffer.from(title),
        "text/plain",
      );
    const list = (path: string) => ok<MediaCollection>(call("GET", path));
    const patch = (path: string, row: MediaAssignmentView, payload: object) =>
      ok<MediaAssignmentView>(
        call("PATCH", path + "/" + row.id, {
          payload: { ...payload, version: row.version },
        }),
      );

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_FILES: "true",
        ORBIT_CMS: "false",
        ORBIT_FINANCE: "false",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      png = (await solidRaster("#4a6b80", 24, 16)).bytes;
      for (const [index, actor] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = "inventory-media-" + randomUUID() + "@example.invalid";
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: actor },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookie = (
          Array.isArray(response.headers["set-cookie"])
            ? response.headers["set-cookie"]
            : [response.headers["set-cookie"]]
        )
          .map((entry) => entry!.split(";")[0])
          .join("; ");
        accounts.set(actor, { id: user.id, cookie });
      }

      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic Inventory media workspace",
            members: {
              create: [...accounts].map(([actor, { id }]) => ({
                userId: id,
                role: actor === "owner" ? "owner" : "viewer",
              })),
            },
          },
        })
      ).id;
      async function addProject(enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name: "Synthetic media project",
            language: "en",
            contentLanguages: ["en", "de"],
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: accounts.get(role)!.id,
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
      project = await addProject(true);
      neighbor = await addProject(true);
      disabled = await addProject(false);
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("keeps image order and localized assignment metadata while reusing one Platform file", async () => {
      const article = await insertArticle("MEDIA-GALLERY");
      const gallery = assets("articles", article.id);
      const category = await insertCategory("Gallery category");
      const categoryMedia = assets("categories", category.id);
      const first = await image(gallery);
      const second = await image(gallery);
      const main = await patch(gallery, first, {
        main: true,
        metadata: [
          { locale: "en", alt: "The casing", title: "Green casing" },
          { locale: "de", decorative: true, alt: "" },
        ],
      });
      const anotherMain = await patch(gallery, second, {
        main: true,
        metadata: [{ locale: "en", alt: "Underside" }],
      });
      expect((await list(gallery)).items).toMatchObject([
        { id: main.id, main: false, version: main.version + 1 },
        { id: anotherMain.id, main: true },
      ]);
      const current = (await list(gallery)).items;
      const reordered = await ok<MediaCollection>(
        call("PUT", gallery + "/order", {
          payload: {
            items: [...current]
              .reverse()
              .map(({ id, version }) => ({ id, version })),
          },
        }),
      );
      expect(reordered.items.map(({ id }) => id)).toEqual([
        second.id,
        first.id,
      ]);
      await fails(
        call("PUT", gallery + "/order", {
          payload: { items: [{ id: main.id, version: main.version }] },
        }),
        409,
        "INVENTORY_MEDIA_VERSION_CONFLICT",
      );
      const library = await ok<{ items: { id: string }[] }>(
        call("GET", categoryMedia + "/library"),
      );
      expect(library.items.map(({ id }) => id)).toContain(first.assetId);
      const reused = await ok<MediaAssignmentView>(
        call("POST", categoryMedia, {
          payload: {
            assetId: first.assetId,
            metadata: [{ locale: "de", alt: "Abdeckung der Kategorie" }],
          },
        }),
      );
      expect(reused.currentVersion.file?.id).toBe(
        first.currentVersion.file?.id,
      );
      expect(reused.metadata[0]?.alt).toBe("Abdeckung der Kategorie");

      const categoryMain = await patch(categoryMedia, reused, {
        main: true,
        visibility: "external",
      });
      const approved = await ok<MediaAssignmentView>(
        call("POST", categoryMedia + "/" + categoryMain.id + "/release", {
          payload: {
            version: categoryMain.version,
            versionId: categoryMain.currentVersion.id,
            confirmed: true,
            scope: "public",
          },
        }),
      );
      expect(approved.release?.versionId).toBe(categoryMain.currentVersion.id);
      const duplicated = await ok<OwnerRow>(
        call("POST", "/categories/" + category.id + "/duplicate", {
          payload: {
            name: "Gallery copy",
            parentId: null,
            sortOrder: 0,
            active: true,
            version: category.version,
            copyMedia: true,
          },
        }),
      );
      expect(
        (await list(assets("categories", duplicated.id))).items[0],
      ).toMatchObject({
        assetId: first.assetId,
        visibility: "internal",
        release: null,
        main: true,
        metadata: reused.metadata,
      });
      expect(
        await ok(call("GET", categoryMedia + "/" + reused.id + "/impact")),
      ).toMatchObject({
        otherAssignments: 2,
        retainedVersions: 1,
        liveReleases: 1,
      });
      await ok(
        call(
          "DELETE",
          categoryMedia + "/" + reused.id + "?version=" + approved.version,
        ),
      );
      expect((await list(categoryMedia)).items).toEqual([]);
      expect((await list(gallery)).items).toHaveLength(2);
      await expect(
        scoped(workspaceId, project, (tx) =>
          resolveReleasedMedia(
            tx,
            { workspaceId, projectId: project },
            approved.release!.id,
          ),
        ),
      ).rejects.toMatchObject({ status: 404 });

      const page = await ok<{ items: { id: string; mediaSummary: unknown }[] }>(
        call(
          "GET",
          "/articles?hasImages=true&hasMainImage=true&sort=mainImage&contentLocale=de",
        ),
      );
      expect(
        page.items.find(({ id }) => id === article.id)?.mediaSummary,
      ).toMatchObject({
        imageCount: 2,
        missingAlt: false,
        mainImage: { assignmentId: second.id, alt: "Underside" },
      });
      const dormant = (await list(gallery)).items.find(
        ({ id }) => id === first.id,
      )!;
      await authDb.project.update({
        where: { id: project },
        data: { contentLanguages: ["en"] },
      });
      try {
        expect(
          (await list(gallery)).items.find(({ id }) => id === first.id)
            ?.metadata,
        ).toEqual([{ locale: "en", alt: "The casing", title: "Green casing" }]);
        await patch(gallery, dormant, {
          metadata: [{ locale: "en", alt: "The updated casing" }],
        });
      } finally {
        await authDb.project.update({
          where: { id: project },
          data: { contentLanguages: ["en", "de"] },
        });
      }
      expect(
        (await list(gallery)).items.find(({ id }) => id === first.id)?.metadata,
      ).toEqual([
        { locale: "en", alt: "The updated casing" },
        { locale: "de", decorative: true, alt: "" },
      ]);
    });

    it("assigns pictures separately to a variant group and each real sellable variant UUID", async () => {
      const taxonomy = await ok<OwnerRow>(
        call("POST", "/attribute-groups", {
          payload: { code: "MEDIA_AXIS_GROUP", name: "Media variants" },
        }),
      );
      const color = await ok<OwnerRow>(
        call("POST", "/attributes", {
          payload: {
            code: "MEDIA_COLOR",
            name: "Color",
            kind: "single",
            groupId: taxonomy.id,
            variantAxis: true,
          },
        }),
      );
      const [red, blue] = [
        await ok<OwnerRow>(
          call("POST", `/attributes/${color.id}/options`, {
            payload: { code: "RED", name: "Red" },
          }),
        ),
        await ok<OwnerRow>(
          call("POST", `/attributes/${color.id}/options`, {
            payload: { code: "BLUE", name: "Blue" },
          }),
        ),
      ];
      const { group } = await ok<{ group: OwnerRow }>(
        call("POST", "/variant-groups", {
          payload: {
            code: "MEDIA_COLORWAY",
            name: "Colorway",
            baseUnitCode: "piece",
            axisIds: [color.id],
          },
        }),
      );
      const { variants } = await ok<{ variants: { articleId: string }[] }>(
        call("POST", `/variant-groups/${group.id}/apply`, {
          payload: {
            version: group.version,
            variants: [
              { sku: "MEDIA-RED", optionIds: [red.id] },
              { sku: "MEDIA-BLUE", optionIds: [blue.id] },
            ],
          },
        }),
      );
      const redMedia = assets("articles", variants[0]!.articleId);
      const blueMedia = assets("articles", variants[1]!.articleId);
      const groupMedia = assets("variant-groups", group.id);
      const [redImage, sharedImage] = [
        await image(redMedia),
        await image(groupMedia),
      ];
      expect((await list(redMedia)).items.map(({ id }) => id)).toEqual([
        redImage.id,
      ]);
      expect((await list(groupMedia)).items.map(({ id }) => id)).toEqual([
        sharedImage.id,
      ]);
      expect((await list(blueMedia)).items).toEqual([]);
      await fails(call("GET", assets("articles", group.id)), 404);
    });

    async function mediaVariants(label: string) {
      const taxonomy = await ok<OwnerRow>(
        call("POST", "/attribute-groups", {
          payload: { code: label, name: label },
        }),
      );
      const axis = (name: string) =>
        ok<OwnerRow>(
          call("POST", "/attributes", {
            payload: {
              code: label + "_" + name,
              name,
              kind: "single",
              groupId: taxonomy.id,
              variantAxis: true,
            },
          }),
        );
      const color = await axis("COLOR");
      const material = await axis("MATERIAL");
      const option = (definitionId: string, name: string) =>
        ok<OwnerRow>(
          call("POST", `/attributes/${definitionId}/options`, {
            payload: { code: name, name },
          }),
        );
      const red = await option(color.id, "RED");
      const blue = await option(color.id, "BLUE");
      const leather = await option(material.id, "LEATHER");
      const addGroup = (code: string) =>
        ok<{ group: OwnerRow }>(
          call("POST", "/variant-groups", {
            payload: {
              code,
              name: code,
              baseUnitCode: "piece",
              axisIds: [color.id, material.id],
            },
          }),
        );
      const { group } = await addGroup(label);
      const orderedChoices = (colorOption: string) =>
        [color.id, material.id]
          .sort()
          .map((axisId) => (axisId === color.id ? colorOption : leather.id));
      const { variants } = await ok<{
        variants: { articleId: string; sku: string }[];
      }>(
        call("POST", `/variant-groups/${group.id}/apply`, {
          payload: {
            version: group.version,
            variants: [
              { sku: label + "-RED", optionIds: orderedChoices(red.id) },
              { sku: label + "-BLUE", optionIds: orderedChoices(blue.id) },
            ],
          },
        }),
      );
      return {
        group,
        color,
        material,
        red,
        blue,
        leather,
        addGroup,
        redArticleId: variants.find(({ sku }) => sku === label + "-RED")!
          .articleId,
        blueArticleId: variants.find(({ sku }) => sku === label + "-BLUE")!
          .articleId,
      };
    }

    type Effective = Awaited<
      ReturnType<
        typeof import("../src/modules/inventory/variant-media.ts").resolveVariantMedia
      >
    >;
    type OptionPlan = Awaited<
      ReturnType<
        typeof import("../src/modules/inventory/variant-media.ts").listVariantOptionImages
      >
    >;
    const effectivePath = (articleId: string) =>
      `/articles/${articleId}/effective-media`;
    const resolveMedia = (articleId: string) =>
      ok<Effective>(call("GET", effectivePath(articleId)));
    const mainId = (view: Effective) =>
      view.items.find((item) => item.effectiveMain)?.media.id;
    const changeMedia = (view: Effective, changes: object) =>
      ok<Effective>(
        call("PUT", effectivePath(view.articleId) + "/exclusions", {
          payload: {
            version: view.version,
            excludedAssignmentIds: view.excludedAssignmentIds,
            ...changes,
          },
        }),
      );

    it("resolves ordered option matches, explicit no-main and gallery replacement across two axes", async () => {
      const {
        group,
        color,
        material,
        red,
        leather,
        redArticleId,
        blueArticleId,
        addGroup,
      } = await mediaVariants("MEDIA_PREF");
      const groupPath = assets("variant-groups", group.id);
      const optionsPath = `/variant-groups/${group.id}/image-options`;
      const generic = await patch(groupPath, await image(groupPath), {
        main: true,
      });
      const redFirst = await image(groupPath);
      const redSecond = await image(groupPath);
      const texture = await image(groupPath);
      const plan = await ok<OptionPlan>(call("GET", optionsPath));
      expect(plan.axisPriority).toEqual([color.id, material.id]);
      const redMapping = { definitionId: color.id, optionId: red.id };
      const prepared = {
        axisPriority: [material.id, color.id],
        items: [
          {
            ...redMapping,
            assignmentId: redFirst.id,
            sortOrder: 20,
            preferredMain: true,
          },
          {
            ...redMapping,
            assignmentId: redSecond.id,
            sortOrder: 10,
            preferredMain: false,
          },
          {
            definitionId: material.id,
            optionId: leather.id,
            assignmentId: texture.id,
            sortOrder: 0,
            preferredMain: true,
          },
        ],
      };
      const saved = await ok<OptionPlan>(
        call("PUT", optionsPath, {
          payload: { version: plan.version, ...prepared },
        }),
      );
      expect(saved.axisPriority).toEqual([material.id, color.id]);
      expect(saved.items).toHaveLength(3);
      await fails(
        call("PUT", optionsPath, {
          payload: { version: plan.version, ...prepared },
        }),
        409,
        "INVENTORY_VARIANT_MEDIA_VERSION_CONFLICT",
      );
      await fails(
        call("PUT", optionsPath, {
          payload: {
            version: saved.version,
            items: prepared.items.map((row) =>
              row.assignmentId === redSecond.id
                ? { ...row, preferredMain: true }
                : row,
            ),
          },
        }),
        400,
        "INVENTORY_VARIANT_MEDIA_MULTIPLE_MAIN",
      );

      const redView = await resolveMedia(redArticleId);
      const blueView = await resolveMedia(blueArticleId);
      expect(redView.items.map(({ media }) => media.id)).toEqual([
        texture.id,
        redSecond.id,
        redFirst.id,
        generic.id,
      ]);
      expect(blueView.items.map(({ media }) => media.id)).toEqual([
        texture.id,
        generic.id,
      ]);
      expect(mainId(redView)).toBe(texture.id);
      expect(redView.items[0]).toMatchObject({
        source: "option",
        definitionId: material.id,
        optionId: leather.id,
      });

      await ok<OptionPlan>(
        call("PUT", optionsPath, {
          payload: {
            version: saved.version,
            axisPriority: [color.id, material.id],
            items: saved.items,
          },
        }),
      );
      expect(mainId(await resolveMedia(redArticleId))).toBe(redFirst.id);
      expect(mainId(await resolveMedia(blueArticleId))).toBe(texture.id);
      await fails(
        call("PUT", effectivePath(redArticleId) + "/exclusions", {
          payload: {
            version: redView.version,
            excludedAssignmentIds: [],
            noMain: true,
          },
        }),
        409,
        "INVENTORY_VARIANT_MEDIA_VERSION_CONFLICT",
      );

      const directPath = assets("articles", redArticleId);
      const own = await patch(
        directPath,
        await ok<MediaAssignmentView>(
          call("POST", directPath, {
            payload: { assetId: generic.assetId },
          }),
        ),
        { main: true },
      );
      const mixed = await resolveMedia(redArticleId);
      expect(
        mixed.items.filter(({ media }) => media.assetId === generic.assetId),
      ).toHaveLength(1);
      expect(mainId(mixed)).toBe(own.id);
      const noMain = await changeMedia(mixed, { noMain: true });
      expect(mainId(noMain)).toBeUndefined();
      const replace = await changeMedia(noMain, {
        noMain: false,
        replaceGallery: true,
      });
      expect(replace.items.map(({ media }) => media.id)).toEqual([own.id]);
      expect(replace.excludedItems.map(({ exclusion }) => exclusion)).toEqual([
        "replaced",
        "replaced",
        "replaced",
        "replaced",
      ]);
      const page = await ok<{
        items: {
          id: string;
          mediaSummary: {
            imageCount: number;
            mainImage: { assignmentId: string } | null;
          };
        }[];
      }>(call("GET", "/articles?hasMainImage=true&sort=mainImage"));
      expect(
        page.items.find(({ id }) => id === redArticleId)?.mediaSummary,
      ).toMatchObject({ imageCount: 1, mainImage: { assignmentId: own.id } });
      const reset = await changeMedia(replace, {
        replaceGallery: false,
        noMain: false,
      });
      expect(reset.items).toHaveLength(4);

      const renamed = await ok<OwnerRow>(
        call("PATCH", `/attributes/${color.id}/options/${red.id}`, {
          payload: { version: red.version, name: "Cherry" },
        }),
      );
      expect(
        (await resolveMedia(redArticleId)).items.some(
          ({ media }) => media.id === redFirst.id,
        ),
      ).toBe(true);
      await ok(
        call("PATCH", `/attributes/${color.id}/options/${red.id}`, {
          payload: { version: renamed.version, active: false },
        }),
      );
      const withInactive = await ok<OptionPlan>(call("GET", optionsPath));
      await ok(
        call("PUT", optionsPath, {
          payload: { version: withInactive.version, items: withInactive.items },
        }),
      );
      await fails(
        call("PUT", optionsPath, {
          payload: {
            version: withInactive.version,
            items: [
              ...withInactive.items,
              { ...redMapping, assignmentId: generic.id },
            ],
          },
        }),
        400,
        "INVENTORY_VARIANT_MEDIA_SOURCE_INVALID",
      );
      const other = (await addGroup("MEDIA_PREF_OTHER")).group.id;
      const otherPath = `/variant-groups/${other}/image-options`;
      const otherPlan = await ok<OptionPlan>(call("GET", otherPath));
      await fails(
        call("PUT", otherPath, {
          payload: {
            version: otherPlan.version,
            items: [
              {
                definitionId: material.id,
                optionId: leather.id,
                assignmentId: texture.id,
              },
            ],
          },
        }),
        400,
        "INVENTORY_VARIANT_MEDIA_SOURCE_INVALID",
      );
    });

    it("inherits private docs and video, preserves exact version and blocks excluded child reads", async () => {
      const { group, redArticleId, blueArticleId } =
        await mediaVariants("MEDIA_SCOPE");
      const groupPath = assets("variant-groups", group.id);
      const doc = await upload(
        groupPath + "/upload",
        "kind=document&role=safety_datasheet&issuedOn=2025-01-03&issuer=Fixture",
        Buffer.from("First synthetic safety sheet"),
        "text/plain",
      );
      const external = await patch(groupPath, doc, { visibility: "external" });
      const release = await ok<MediaAssignmentView>(
        call("POST", groupPath + "/" + doc.id + "/release", {
          payload: {
            version: external.version,
            versionId: external.currentVersion.id,
            confirmed: true,
            scope: "public",
          },
        }),
      );
      const video = await ok<MediaAssignmentView>(
        call("POST", groupPath, {
          payload: { externalUrl: "https://youtu.be/abcdefghijk" },
        }),
      );
      const red = await resolveMedia(redArticleId);
      expect(red.items.map(({ media }) => media.id)).toEqual([
        doc.id,
        video.id,
      ]);
      expect(red.items[0]).toMatchObject({
        source: "group",
        media: {
          visibility: "internal",
          release: null,
          currentVersion: { id: doc.currentVersion.id },
        },
      });
      expect((await list(groupPath)).items[0]?.release?.id).toBe(
        release.release?.id,
      );

      await fails(
        call(
          "POST",
          assets("articles", redArticleId) + "/" + doc.id + "/release",
          {
            payload: {
              version: release.version,
              versionId: doc.currentVersion.id,
              confirmed: true,
              scope: "public",
            },
          },
        ),
        404,
        "NOT_FOUND",
      );
      const versionsPath =
        effectivePath(redArticleId) + "/" + doc.id + "/versions";
      const filePath = versionsPath + "/" + doc.currentVersion.id + "/content";
      expect((await call("GET", filePath)).body).toBe(
        "First synthetic safety sheet",
      );
      const excluded = await changeMedia(red, {
        excludedAssignmentIds: [doc.id],
        replaceGallery: true,
      });
      expect(excluded.items.map(({ media }) => media.id)).toEqual([video.id]);
      expect(excluded.excludedItems[0]).toMatchObject({
        exclusion: "explicit",
        reviewRequired: true,
      });
      await fails(call("GET", versionsPath), 404, "NOT_FOUND");
      await fails(call("GET", filePath), 404, "NOT_FOUND");
      await fails(call("GET", versionsPath, { actor: "viewer" }), 403);

      const uploaded = await upload(
        groupPath + "/" + doc.id + "/versions",
        "version=" + release.version,
        Buffer.from("Second synthetic safety sheet"),
        "text/plain",
      );
      expect(uploaded.release?.versionId).toBe(doc.currentVersion.id);
      const redNew = await resolveMedia(redArticleId);
      const blue = await resolveMedia(blueArticleId);
      expect(redNew.excludedItems[0]?.media.currentVersion.id).toBe(
        uploaded.currentVersion.id,
      );
      expect(blue.items[0]?.media.currentVersion.id).toBe(
        uploaded.currentVersion.id,
      );
      const restored = await changeMedia(redNew, {
        excludedAssignmentIds: [],
        replaceGallery: false,
        noMain: false,
      });
      expect(restored.items[0]?.media.release).toBeNull();
      expect((await call("GET", filePath)).body).toBe(
        "First synthetic safety sheet",
      );
      expect(
        await ok<{ items: MediaVersionView[] }>(call("GET", versionsPath)),
      ).toMatchObject({
        items: [
          { id: uploaded.currentVersion.id },
          { id: doc.currentVersion.id },
        ],
      });
      const foreign = await insertArticle("MEDIA_SCOPE_FOREIGN", neighbor);
      await fails(
        call("GET", effectivePath(foreign.id) + "/" + doc.id + "/versions", {
          project: neighbor,
        }),
        404,
      );
    });

    it("preserves historical version bytes and never transfers an approval to a revision", async () => {
      const article = await insertArticle("MEDIA-VERSION");
      const path = assets("articles", article.id);
      const original = await upload(
        path + "/upload",
        "kind=document&role=manual&language=de&title=Initial",
        Buffer.from("Bedienungsanleitung, erste Version"),
        "text/plain",
      );
      const itemPath = path + "/" + original.id;
      await fails(
        call("POST", itemPath + "/release", {
          payload: {
            version: original.version,
            versionId: original.currentVersion.id,
            confirmed: true,
            scope: "public",
          },
        }),
        409,
        "INVENTORY_MEDIA_PRIVATE",
      );
      const external = await patch(path, original, { visibility: "external" });
      const releaseInput = {
        version: external.version,
        versionId: external.currentVersion.id,
        confirmed: true,
        scope: "public",
      };
      await fails(
        call("POST", itemPath + "/release", {
          actor: "editor",
          payload: releaseInput,
        }),
        403,
      );
      const released = await ok<MediaAssignmentView>(
        call("POST", itemPath + "/release", { payload: releaseInput }),
      );
      const concurrent = await Promise.all(
        ["zweite A", "zweite B"].map((value) =>
          call(
            "POST",
            itemPath +
              "/versions?version=" +
              released.version +
              "&versionLabel=2.0&language=de",
            {
              mime: "text/plain",
              payload: Buffer.from(value),
            },
          ),
        ),
      );
      expect(concurrent.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 409,
      ]);
      const created = concurrent
        .find(({ statusCode }) => statusCode === 201)!
        .json<{ item: MediaAssignmentView }>().item;
      expect(created.currentVersion).toMatchObject({
        number: 2,
        label: "2.0",
        predecessorId: original.currentVersion.id,
      });
      expect(created.release?.versionId).toBe(original.currentVersion.id);
      const versions = await ok<{ items: MediaVersionView[] }>(
        call("GET", itemPath + "/versions"),
      );
      expect(versions.items.map(({ id, number }) => ({ id, number }))).toEqual([
        { id: created.currentVersion.id, number: 2 },
        { id: original.currentVersion.id, number: 1 },
      ]);
      const originalBytes = await call(
        "GET",
        itemPath + "/versions/" + original.currentVersion.id + "/content",
      );
      expect(originalBytes.statusCode).toBe(200);
      expect(originalBytes.body).toBe("Bedienungsanleitung, erste Version");
      const restored = await ok<MediaAssignmentView>(
        call("POST", itemPath + "/restore", {
          payload: {
            version: created.version,
            versionId: original.currentVersion.id,
          },
        }),
      );
      expect(restored.currentVersion.id).toBe(original.currentVersion.id);
      const revoked = await ok<MediaAssignmentView>(
        call("POST", itemPath + "/revoke", {
          payload: {
            version: restored.version,
            releaseId: restored.release!.id,
            confirmed: true,
          },
        }),
      );
      expect(revoked.release).toBeNull();
      await expect(
        scoped(workspaceId, project, (tx) =>
          resolveReleasedMedia(
            tx,
            { workspaceId, projectId: project },
            released.release!.id,
          ),
        ),
      ).rejects.toMatchObject({ status: 404 });

      const later = await upload(
        itemPath + "/versions",
        "version=" + revoked.version,
        Buffer.from("Erneut korrigiert"),
        "text/plain",
      );
      expect(later.currentVersion.number).toBe(3);
      await expect(
        scoped(workspaceId, project, (tx) =>
          tx.file.updateMany({
            where: { id: original.currentVersion.file!.id },
            data: { deletedAt: new Date() },
          }),
        ),
      ).rejects.toThrow();
    });

    it.each(["certificate", "safety_datasheet", "conformity"] as const)(
      "requires an issuer and issue date before releasing a %s",
      async (role) => {
        const article = await insertArticle(
          "MEDIA-EVIDENCE-" + role.toUpperCase(),
        );
        const path = assets("articles", article.id);
        const initial = await upload(
          path + "/upload",
          "kind=document&language=de&role=" + role,
          Buffer.from("Synthetic documentary evidence"),
          "text/plain",
        );
        expect(initial).toMatchObject({
          role,
          currentVersion: {
            distributionSafe: true,
            issuer: null,
            issuedOn: null,
          },
        });
        const external = await patch(path, initial, { visibility: "external" });
        const itemPath = path + "/" + initial.id;
        const release = (item: MediaAssignmentView) =>
          call("POST", itemPath + "/release", {
            payload: {
              version: item.version,
              versionId: item.currentVersion.id,
              confirmed: true,
              scope: "public",
            },
          });
        await fails(release(external), 409, "INVENTORY_MEDIA_ISSUER_REQUIRED");

        const issuerOnly = await upload(
          itemPath + "/versions",
          "version=" + external.version + "&issuer=Synthetic%20issuer",
          Buffer.from("Synthetic evidence with issuer only"),
          "text/plain",
        );
        await fails(
          release(issuerOnly),
          409,
          "INVENTORY_MEDIA_ISSUER_REQUIRED",
        );

        const complete = await upload(
          itemPath + "/versions",
          "version=" +
            issuerOnly.version +
            "&issuer=Synthetic%20issuer&issuedOn=2025-01-03",
          Buffer.from("Synthetic evidence with recorded issue date and issuer"),
          "text/plain",
        );
        const approved = await ok<MediaAssignmentView>(release(complete));
        expect(approved).toMatchObject({
          role,
          release: { versionId: complete.currentVersion.id },
          currentVersion: {
            issuer: "Synthetic issuer",
            issuedOn: "2025-01-03",
          },
        });
      },
    );

    it("checks project and role boundaries, validity, typed media and external video URLs", async () => {
      const article = await insertArticle("MEDIA-VALIDITY");
      const target = await insertArticle("MEDIA-OTHER", neighbor);
      const path = assets("articles", article.id);
      const expired = await document(path, "Synthetic guide");
      const itemPath = path + "/" + expired.id;
      await fails(call("GET", path, { actor: "viewer" }), 403);
      await fails(call("GET", path, { project: disabled }), 404);
      await fails(call("GET", path, { project: neighbor }), 404);
      await fails(
        call("POST", assets("articles", target.id), {
          project: neighbor,
          payload: { assetId: expired.assetId },
        }),
        404,
      );
      const external = await patch(path, expired, { visibility: "external" });
      await fails(
        call("POST", itemPath + "/release", {
          payload: {
            version: external.version,
            versionId: external.currentVersion.id,
            confirmed: true,
            scope: "public",
          },
        }),
        409,
        "INVENTORY_MEDIA_DATES_INVALID",
      );
      await fails(
        call("PATCH", itemPath, {
          payload: { version: external.version, role: "product" },
        }),
        400,
        "INVENTORY_MEDIA_ROLE_INVALID",
      );
      await fails(
        call("POST", path, {
          payload: { externalUrl: "https://example.invalid/video" },
        }),
        400,
        "INVENTORY_MEDIA_VIDEO_URL_INVALID",
      );
      const video = await ok<MediaAssignmentView>(
        call("POST", path, {
          payload: {
            externalUrl: "https://youtu.be/abcdefghijk?source=example",
            metadata: [
              { locale: "de", title: "Produktvideo", description: "Anwendung" },
            ],
          },
        }),
      );
      expect(video).toMatchObject({
        kind: "video",
        role: "product_video",
        visibility: "internal",
        currentVersion: {
          externalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
          file: null,
          distributionSafe: false,
        },
      });
      const poster = await image(path);
      const withPoster = await patch(path, video, {
        posterAssetId: poster.assetId,
      });
      expect(withPoster.poster).toEqual({
        assetId: poster.assetId,
        versionId: poster.currentVersion.id,
      });
      const thumbnail = await call(
        "GET",
        `${path}/${video.id}/versions/${poster.currentVersion.id}/content?view=thumbnail`,
      );
      expect(thumbnail.statusCode).toBe(200);
      expect(thumbnail.headers["content-type"]).toBe("image/webp");
      const page = z.object({ items: z.array(z.object({ id: z.uuid() })) });
      expect(
        await ok(
          call(
            "GET",
            "/articles?mediaDocumentType=manual&hasExpiredDocuments=true&hasUnreleasedDocuments=true",
          ),
        ),
      ).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ id: article.id }),
        ]),
      });
      expect(
        page
          .parse(
            await ok(
              call(
                "GET",
                "/articles?mediaDocumentType=manual&mediaDocumentMissing=true",
              ),
            ),
          )
          .items.map(({ id }) => id),
      ).not.toContain(article.id);
    });
  },
);
