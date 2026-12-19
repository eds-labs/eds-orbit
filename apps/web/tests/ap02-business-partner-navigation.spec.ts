import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM, Sales and Purchasing fixtures",
);

test("switches between registered partner views and preserves the CRM client bookmarks", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const project = `/p/${projectId}`;
  const workspaceLinks = page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
  const workspaceEntry = workspaceLinks.getByRole("link", {
    name: "Dashboard",
    exact: true,
  });
  const link = (name: string) =>
    workspaceLinks.getByRole("link", { name, exact: true });
  const partnerTitle = page.getByRole("heading", {
    name: "Business partners",
    exact: true,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`${project}/crm/partners`);
  await expect(partnerTitle).toBeVisible();
  await expect(workspaceEntry).toHaveCount(1);
  await expect(workspaceEntry).toHaveAttribute("href", `${project}/erp`);
  await expect(
    workspaceLinks.getByRole("button", { name: "CRM", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(link("All business partners")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await workspaceLinks
    .getByRole("button", { name: "Procurement & suppliers", exact: true })
    .click();
  await expect(link("Suppliers")).toHaveAttribute(
    "href",
    `${project}/purchasing?erpView=suppliers`,
  );
  await expect(link("Contacts & documents")).toHaveAttribute(
    "href",
    `${project}/crm?erpView=contacts-documents`,
  );

  for (const width of [320, 390, 760, 761, 900, 901, 1280, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    const chooser = page.getByRole("button", { name: "ERP menu", exact: true });
    if (width <= 900) {
      await expect(workspaceLinks).toBeHidden();
      await chooser.press("Enter");
      await expect(
        page.getByRole("dialog", { name: "ERP navigation", exact: true }),
      ).toBeVisible();
    } else {
      await expect(chooser).toBeHidden();
    }
    await expect(link("Suppliers")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`partners-${width}.png`),
    });
    if (width <= 900) {
      await page.keyboard.press("Escape");
      await expect(chooser).toBeFocused();
    }
  }

  await link("Suppliers").click();
  await expect(
    page.getByRole("heading", { name: "Suppliers", exact: true }),
  ).toBeVisible();
  await expect(link("Suppliers")).toHaveAttribute("aria-current", "page");
  await link("Contacts & documents").click();
  const records = page.getByRole("heading", {
    name: "Contacts & documents",
    exact: true,
  });
  await expect(records).toBeVisible();
  await expect(
    page.getByText("Import companies and contacts", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open business partner" }).first(),
  ).toBeVisible();

  for (const legacy of ["/finance/clients", `${project}/finance/clients`]) {
    await page.goto(`${legacy}?view=contacts#record`);
    await expect(page).toHaveURL(
      (url) =>
        `${url.pathname}${url.search}${url.hash}` ===
        `${project}/crm?view=contacts#record`,
    );
    await expect(records).toBeVisible();
  }
});

test("shows only the authorized partner views with one contributing module", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const activate = async (module: string, enabled: boolean) => {
    const response = await page.request.put(
      `/api/projects/${projectId}/modules/${module}`,
      { headers, data: { enabled } },
    );
    expect(response.status(), await response.text()).toBe(200);
  };
  const partners = page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
  const target = (name: string) =>
    partners.getByRole("link", { name, exact: true });
  const entry = target("Dashboard");
  try {
    await activate("purchasing", false);
    await activate("crm", false);
    await page.goto(path + "/sales/customers");
    await expect(entry).toHaveAttribute("href", path + "/erp");
    await expect(target("Customer management")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(target("Suppliers")).toHaveCount(0);
    await expect(
      partners.getByRole("button", { name: "CRM", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Customers", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Create (?:the first )?customer$/ }),
    ).toBeVisible();

    await activate("sales", false);
    await activate("purchasing", true);
    await page.goto(path + "/purchasing");
    await expect(entry).toHaveAttribute("href", path + "/erp");
    await expect(target("Suppliers")).toHaveAttribute("aria-current", "page");
    await expect(target("Customer management")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Create (?:the first )?supplier$/ }),
    ).toBeVisible();

    await activate("purchasing", false);
    await activate("crm", true);
    await page.goto(path + "/crm/partners");
    await expect(entry).toHaveAttribute("href", path + "/erp");
    await expect(
      partners.getByRole("button", { name: "Customers", exact: true }),
    ).toHaveCount(0);
    await expect(target("All business partners")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByRole("link", { name: "Contacts & documents", exact: true }),
    ).toBeVisible();
  } finally {
    for (const id of ["sales", "purchasing", "crm"]) await activate(id, true);
  }
});
