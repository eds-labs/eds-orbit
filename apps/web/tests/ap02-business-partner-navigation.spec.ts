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
  const workspaceEntry = page
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("link", { name: "ERP dashboard", exact: true });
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
  await page
    .getByRole("button", { name: "Back to ERP navigation", exact: true })
    .click();
  await expect(workspaceEntry).toHaveCount(1);
  await expect(workspaceEntry).toHaveAttribute("href", `${project}/erp`);
  await expect(workspaceEntry).toHaveAttribute("aria-current", "page");
  await expect(link("All business partners")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(link("Suppliers")).toHaveAttribute(
    "href",
    `${project}/purchasing?erpView=suppliers`,
  );
  await expect(link("Contacts & documents")).toHaveAttribute(
    "href",
    `${project}/crm?erpView=contacts-documents`,
  );

  for (const width of [320, 390, 760, 761, 1280, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    if (width <= 1020) {
      const chooser = page.getByRole("button", {
        name: "ERP navigation",
        exact: true,
      });
      await expect(chooser).toBeVisible();
      await chooser.focus();
      if ((await chooser.getAttribute("aria-expanded")) === "false")
        await chooser.press("Enter");
      await expect(chooser).toBeFocused();
    } else {
      await expect(
        page.getByRole("button", { name: "ERP navigation", exact: true }),
      ).toBeHidden();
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
  }

  await link("Suppliers").click();
  await expect(
    page.getByRole("heading", { name: "Suppliers", exact: true }),
  ).toBeVisible();
  await expect(link("Suppliers")).toHaveAttribute("aria-current", "page");
  await expect(workspaceEntry).toHaveAttribute("aria-current", "page");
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
  const entry = page
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("link", { name: "ERP dashboard", exact: true });

  const partners = page.getByRole("navigation", {
    name: "ERP navigation",
    exact: true,
  });
  const target = (name: string) =>
    partners.getByRole("link", { name, exact: true });
  try {
    await activate("purchasing", false);
    await activate("crm", false);
    await page.goto(path + "/sales/customers");
    await page
      .getByRole("button", { name: "Back to ERP navigation", exact: true })
      .click();
    await expect(entry).toHaveAttribute("href", path + "/erp");
    await expect(target("Customers")).toHaveAttribute("aria-current", "page");
    await expect(target("Suppliers")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Customers", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Create (?:the first )?customer$/ }),
    ).toBeVisible();

    await activate("sales", false);
    await activate("purchasing", true);
    await page.goto(path + "/purchasing");
    await page
      .getByRole("button", { name: "Back to ERP navigation", exact: true })
      .click();
    await expect(entry).toHaveAttribute("href", path + "/erp");
    await expect(target("Suppliers")).toHaveAttribute("aria-current", "page");
    await expect(target("Customers")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Create (?:the first )?supplier$/ }),
    ).toBeVisible();

    await activate("purchasing", false);
    await activate("crm", true);
    await page.goto(path + "/crm/partners");
    await page
      .getByRole("button", { name: "Back to ERP navigation", exact: true })
      .click();
    await expect(entry).toHaveAttribute("href", path + "/erp");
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
