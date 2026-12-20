import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { buildServer } from "../../server.ts";

const api = "/erp/data-transfer";
const dataset = "categories";
const options = {
  dataset,
  delimiter: ";",
  mapping: { categoryNumber: "Nr", name: "Name", sourceId: "Alt-ID" },
  sourceSystem: "Demo ERP",
};
const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.REDIS_URL);

describe.skipIf(!enabled)("ERP CSV routes", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let primary: AdsProject;
  let secondary: AdsProject;
  const call = (
    who: keyof AdsProject["cookies"],
    method: "GET" | "POST",
    path: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url: `/api/projects/${primary.projectId}${api}${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: primary.cookies[who],
      },
      ...(payload ? { payload } : {}),
    });
  const preview = (csv: string) =>
    call("owner", "POST", "/preview", { ...options, csv });
  const confirm = (previewId: string, csv: string) =>
    call("owner", "POST", "/apply", { previewId, csv });
  const category = (categoryNumber: string) =>
    primary.run((tx) =>
      tx.inventoryCategory.findFirst({
        where: { projectId: primary.projectId, categoryNumber },
      }),
    );

  beforeAll(async () => {
    vi.stubEnv("ORBIT_INVENTORY", "true");
    const authenticationApp = await buildServer();
    try {
      primary = await createAdsProject({ app: authenticationApp });
      secondary = await createAdsProject({ app: authenticationApp });
      for (const context of [primary, secondary])
        await context.run((tx) =>
          tx.projectModule.create({
            data: {
              workspaceId: context.workspaceId,
              projectId: context.projectId,
              moduleId: "inventory",
              enabled: true,
              moduleVersion: "0.1.0",
              changedBy: context.ids.owner,
            },
          }),
        );
    } finally {
      await authenticationApp.close();
    }
    vi.stubEnv(
      "ORBIT_ERP_DATA_TRANSFER_PROJECTS",
      [primary.projectId, secondary.projectId].join(","),
    );
    app = await buildServer();
  });

  afterAll(async () => {
    await app?.close();
    await primary?.cleanup();
    await secondary?.cleanup();
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  it("keeps previews read-only, writes once, and updates by a stable external key", async () => {
    const csv = "Nr;Name;Alt-ID\nDEMO-01;Werkstatt;007";
    const test = await preview(csv);
    expect(test.statusCode, test.body).toBe(200);
    expect(test.json()).toMatchObject({ counts: { new: 1 } });
    expect(await category("DEMO-01")).toBeNull();

    const id = test.json().previewId;
    const foreign = await app.inject({
      method: "POST",
      url: `/api/projects/${secondary.projectId}${api}/apply`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: secondary.cookies.owner,
      },
      payload: { previewId: id, csv },
    });
    expect(foreign.statusCode).toBe(404);
    const changedFile = await confirm(id, csv.replace("Werkstatt", "Geändert"));
    expect(changedFile.statusCode).toBe(409);

    const [first, retry] = await Promise.all([
      confirm(id, csv),
      confirm(id, csv),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(first.json()).toEqual(retry.json());
    const created = await category("DEMO-01");
    expect(created?.name).toBe("Werkstatt");

    const updateCsv = "Nr;Name;Alt-ID\nDEMO-01;Messtechnik;007";
    const update = await preview(updateCsv);
    expect(update.statusCode, update.body).toBe(200);
    expect(update.json()).toMatchObject({
      counts: { update: 1 },
      rows: [
        {
          changes: [
            { field: "name", before: "Werkstatt", after: "Messtechnik" },
          ],
        },
      ],
    });
    const updated = await confirm(update.json().previewId, updateCsv);
    expect(updated.statusCode, updated.body).toBe(200);
    expect(await category("DEMO-01")).toMatchObject({
      id: created?.id,
      name: "Messtechnik",
    });

    const exported = await call("owner", "POST", "/export", {
      dataset,
      fields: ["categoryNumber", "name"],
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.headers["content-type"]).toContain("text/csv");
    expect(exported.body).toContain('"DEMO-01";"Messtechnik"');
  });

  it("rejects a stale preview and refuses write for viewers", async () => {
    const make = async (csv: string) => {
      const r = await preview(csv);
      expect(r.statusCode, r.body).toBe(200);
      return r.json().previewId as string;
    };
    const original = "Nr;Name;Alt-ID\nDEMO-02;Erster Plan;008";
    const other = "Nr;Name;Alt-ID\nDEMO-02;Anderer Plan;008";
    const old = await make(original);
    const replacement = await make(other);
    expect((await confirm(replacement, other)).statusCode).toBe(200);
    expect((await confirm(old, original)).statusCode).toBe(409);
    expect(await category("DEMO-02")).toMatchObject({ name: "Anderer Plan" });
    expect(
      (await call("viewer", "POST", "/preview", { ...options, csv: original }))
        .statusCode,
    ).toBe(403);
  });

  it("keeps mapping templates and previews private to the actor within a project", async () => {
    const saved = await call("owner", "POST", "/templates", {
      ...options,
      name: "Synthetic category mapping",
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const ownerList = await call(
      "owner",
      "GET",
      "/templates?dataset=categories",
    );
    expect(ownerList.statusCode, ownerList.body).toBe(200);
    expect(ownerList.json()).toMatchObject({
      templates: [{ id: saved.json().id }],
    });
    const editorList = await call(
      "editor",
      "GET",
      "/templates?dataset=categories",
    );
    expect(editorList.statusCode, editorList.body).toBe(200);
    expect(editorList.json()).toEqual({ templates: [] });

    const csv = "Nr;Name;Alt-ID\nDEMO-03;Privater Testlauf;009";
    const tested = await preview(csv);
    expect(tested.statusCode, tested.body).toBe(200);
    const otherActor = await call("editor", "POST", "/apply", {
      previewId: tested.json().previewId,
      csv,
    });
    expect(otherActor.statusCode).toBe(404);
    expect(await category("DEMO-03")).toBeNull();
  });
});
