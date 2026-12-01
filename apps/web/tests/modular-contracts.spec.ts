import { readFileSync, existsSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_MODULAR_WORK !== "1" || !existsSync(SEED),
  "Requires isolated modular acceptance fixture",
);
test("creates and approves a standalone contract without CRM or Finance activation", async ({
  page,
  baseURL,
}, testInfo) => {
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8"));
  const api = `/api/projects/${projectId}`,
    origin = new URL(baseURL!).origin;
  const prior = await page.request.get(api + "/modules");
  expect(prior.ok()).toBeTruthy();
  const states = (await prior.json()).modules as Array<{
    id: string;
    enabled: boolean;
  }>;
  const set = async (id: string, enabled: boolean) => {
    const result = await page.request.put(api + "/modules/" + id, {
      headers: { origin },
      data: { enabled },
    });
    expect(result.ok(), await result.text()).toBeTruthy();
  };
  const title = `Standalone managed contract ${Date.now()}`;
  try {
    await set("contracts", true);
    await set("crm", false);
    await set("finance", false);
    await page.goto(`/p/${projectId}/contracts`);
    await expect(
      page.getByRole("heading", {
        name: "Contracts and managed licenses",
        exact: true,
      }),
    ).toBeVisible();
    const create = page
      .locator("details")
      .filter({ has: page.locator("summary", { hasText: "Create contract" }) })
      .first();
    await create.locator("summary").click();
    await create.getByLabel("Title", { exact: true }).fill(title);
    await expect(
      create.getByLabel("Contract party").locator("option"),
    ).not.toHaveCount(0);
    await create
      .getByRole("button", { name: "Save contract", exact: true })
      .click();
    const contract = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
    await expect(contract).toBeVisible();
    await contract.locator("summary", { hasText: "Approve amendment" }).click();
    await contract.getByLabel("Released document revision").selectOption("");
    await contract
      .getByLabel("Confirmed deadline clause")
      .fill(
        "Explicitly reviewed standalone terms without document attachment.",
      );
    await contract.getByLabel("Deadline (local time)").fill("2027-01-01T09:00");
    await contract
      .getByLabel("Time zone", { exact: true })
      .fill("Europe/Berlin");
    await contract.getByRole("checkbox").check();
    await contract
      .getByRole("button", {
        name: "Approve revision and replace previous reminder",
      })
      .click();
    await expect(
      contract.getByRole("heading", { name: "Revision 1 · Current" }),
    ).toBeVisible();
    await contract.locator("summary", { hasText: "Add subscription" }).click();
    await contract
      .getByLabel("Product", { exact: true })
      .fill(`Managed vendor license ${title}`);
    await contract.getByLabel("Start date", { exact: true }).fill("2026-12-01");
    await contract
      .getByRole("button", { name: "Save subscription", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: `Managed vendor license ${title}`,
        exact: true,
      }),
    ).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: testInfo.outputPath(`standalone-contracts-${width}.png`),
        fullPage: true,
      });
    }
  } finally {
    for (const id of ["finance", "crm", "contracts"]) {
      const state = states.find((state) => state.id === id);
      if (state) await set(id, state.enabled);
    }
  }
});
