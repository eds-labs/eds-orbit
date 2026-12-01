import { readFileSync, existsSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_MODULAR_WORK !== "1" || !existsSync(SEED),
  "Requires isolated modular Work acceptance fixture",
);
test("independent operational modules retain canonical and bookmarked mobile routes with Work off", async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(180000);
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8"));
  const api = `/api/projects/${projectId}`,
    origin = new URL(baseURL!).origin;
  const prior = await page.request.get(api + "/modules");
  expect(prior.ok()).toBeTruthy();
  const states = (await prior.json()).modules as {
    id: string;
    enabled: boolean;
  }[];
  const modules = ["hr", "assets", "quality", "collaboration"];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const set = async (id: string, enabled: boolean) => {
    const response = await page.request.put(api + "/modules/" + id, {
      headers: { origin },
      data: { enabled },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  try {
    for (const id of modules) await set(id, true);
    await set("work", false);
    const created = await page.request.post(api + "/assets/equipment", {
      headers: { origin },
      data: {
        inventoryNumber: `MOD-${Date.now()}`,
        serialNumber: "SYNTHETIC-RESPONSIVE",
        assetType: "Synthetic workstation with a long descriptive label",
        location:
          "Synthetic headquarters reception and shared workstation area",
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    for (const width of [320, 390, 759, 761, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [oldPath, canonical, heading] of [
        ["work/personnel", "hr", "Attendance"],
        ["work/equipment", "assets", "Equipment"],
        ["work/quality", "quality", "Quality"],
        ["work/collaboration", "collaboration", "Collaboration"],
      ]) {
        await page.goto(`/p/${projectId}/${oldPath}?audit=preserved#details`);
        await expect(page).toHaveURL(
          new RegExp(`/p/${projectId}/${canonical}\\?audit=preserved#details$`),
        );
        await expect(
          page.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            ),
          )
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: testInfo.outputPath(`${canonical}-${width}.png`),
          fullPage: true,
        });
      }
    }
    expect(errors).toEqual([]);
  } finally {
    for (const id of [...modules, "work"]) {
      const state = states.find((s) => s.id === id);
      if (state) await set(id, state.enabled);
    }
  }
});

test("organization module administration separates activation from project access", async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(90000);
  await signIn(page);
  const { workspaceId } = JSON.parse(readFileSync(SEED, "utf8"));
  const api = `/api/organizations/${workspaceId}/modules`,
    origin = new URL(baseURL!).origin;
  const response = await page.request.get(api);
  expect(response.ok(), await response.text()).toBeTruthy();
  const state = (await response.json()).modules.find(
    (m: { id: string }) => m.id === "assets",
  ) as { enabled: boolean; displayName: { en: string } };
  const label = state.displayName.en;
  try {
    await page.goto(`/manage/o/${workspaceId}/overview/modules`);
    await expect(
      page.getByRole("heading", { name: "Modules and licenses", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("License mode: Internal use", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: `${state.enabled ? "Disable" : "Enable"}: ${label}`,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: `${state.enabled ? "Enable" : "Disable"}: ${label}`,
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (await (await page.request.get(api)).json()).modules.find(
        (m: { id: string }) => m.id === "assets",
      ).enabled,
    ).toBe(!state.enabled);
    for (const width of [320, 390, 1280, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        )
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: testInfo.outputPath(`organization-modules-${width}.png`),
        fullPage: true,
      });
    }
  } finally {
    const restored = await page.request.put(api + "/assets", {
      headers: { origin },
      data: { enabled: state.enabled },
    });
    expect(restored.ok(), await restored.text()).toBeTruthy();
  }
});
