import { existsSync } from "node:fs";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const pilotName = "EDS-Labs – Company data test";
const comparisonName = "FamilyPlan – Company data test";
const company = "EDS-Labs Synthetic Company for Project Settings Acceptance";
const iban = "DE89370400440532013000";

test("an owner maintains company data only for the selected project", async ({
  page,
  baseURL,
}) => {
  test.skip(!existsSync(SEED), "needs the seeded e2e installation");
  test.skip(
    !baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname),
    "local synthetic data only",
  );
  test.setTimeout(120_000);
  await signIn(page);
  const headers = { origin: new URL(baseURL!).origin };
  const caps = await page.request.get("/api/management/capabilities");
  const { projects } = (await caps.json()) as {
    projects: Array<{ name: string; id: string }>;
  };
  const project = async (name: string) => {
    const existing = projects.find((entry) => entry.name === name);
    if (existing) return existing.id;
    const res = await page.request.post("/api/projects", {
      headers,
      data: { name, timezone: "Europe/Berlin", language: "en" },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const pilot = await project(pilotName);
  const comparison = await project(comparisonName);
  const path = (id: string) => `/manage/p/${id}/profile/company-data`;
  const apiPath = `/api/management/projects/${pilot}/company-data`;
  const original = await page.request.get(apiPath).then((res) => res.json());
  if (original.profile) {
    const reset = await page.request.put(apiPath, {
      headers,
      data: { version: original.version, profile: emptyCompanyProfile },
    });
    expect(reset.ok()).toBe(true);
  }

  await page.goto(`/manage/p/${pilot}/profile`);
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "Company data", exact: true })
    .click();
  await expect(page).toHaveURL(path(pilot));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(pilotName);
  await page.getByRole("button", { name: "Enter company data" }).click();
  await expect(page.getByLabel("Legal company name")).toBeFocused();
  await page.getByLabel("Legal company name").fill(company);
  await page.getByLabel("Legal form").fill("Test-GmbH");
  await page.getByLabel("Street and number").fill("Musterweg 12");
  await page.getByLabel("Country code (e.g. DE)").fill("DE");
  await page.getByLabel("Separate billing address").check();
  await page
    .getByRole("group", { name: "Separate billing address" })
    .getByLabel("City")
    .fill("Teststadt");
  await page.getByLabel("Tax number", { exact: true }).fill("SYNTH-TAX-87654");
  await page.getByRole("button", { name: "Add bank account" }).click();
  await page.getByLabel("Account holder").fill(company);
  await page.getByLabel("Bank", { exact: true }).fill("Fictional bank");
  await page.getByLabel("IBAN", { exact: true }).fill(iban);
  await page
    .getByLabel("Default account")
    .selectOption({ label: "Bank account 1 · Fictional bank" });

  for (const width of [320, 390, 760, 761, 1280, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("button", { name: "Save company data" }),
    ).toBeVisible();
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits, `Company data editor fits at ${width}px`).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Save company data" }).click();
  await expect(page.getByText("Company data saved.")).toBeVisible();
  await expect(page.getByText("•••• 3000")).toBeVisible();
  await expect(page.getByText("•••• 7654")).toBeVisible();
  await expect(page.getByText(iban)).toHaveCount(0);
  await expect(page.getByText("Teststadt")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await page.getByLabel("Applies to").selectOption(`p:${comparison}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    comparisonName,
  );
  await page.goto(path(comparison));
  await expect(
    page.getByText("No company data has been saved for this project."),
  ).toBeVisible();
  await expect(page.getByText(company)).toHaveCount(0);

  await page.goto(path(pilot));
  await page.getByRole("button", { name: "Edit company data" }).click();
  await expect(page.getByLabel("IBAN", { exact: true })).toHaveValue(iban);
  await page.getByLabel("Tax number", { exact: true }).clear();
  await page.getByRole("button", { name: "Remove bank account" }).click();
  await page.getByRole("button", { name: "Save company data" }).click();
  await expect(page.getByText("No bank accounts saved.")).toBeVisible();
  await expect(page.getByText("•••• 7654")).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Firmendaten", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Keine Bankverbindungen hinterlegt."),
  ).toBeVisible();
});
