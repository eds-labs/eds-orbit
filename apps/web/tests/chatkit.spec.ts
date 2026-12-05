import { test, expect, type Page } from "./fixtures";
import { readFileSync } from "node:fs";

// Explicitly opt in with scripts/chatkit-e2e.mjs. This account belongs only
// to the isolated worktree DB; its API completes synthetic runs without AI.
test.skip(
  process.env.CHATKIT_E2E !== "true",
  "Requires the isolated ChatKit fixture API",
);
const account = () =>
  JSON.parse(readFileSync(".runtime/chatkit-e2e-user.json", "utf8")) as {
    email: string;
    password: string;
    projectId: string;
    personalId: string;
    conversations: { project: string; personal: string };
  };
async function login(page: Page) {
  const a = account();
  let response = await page.request.post("/api/auth/sign-in/email", {
    headers: { Origin: "http://localhost:4340" },
    data: { email: a.email, password: a.password },
  });
  if (response.status() === 429) {
    await page.waitForTimeout(10_500);
    response = await page.request.post("/api/auth/sign-in/email", {
      headers: { Origin: "http://localhost:4340" },
      data: { email: a.email, password: a.password },
    });
  }
  expect(response.status()).toBe(200);
  return a;
}
async function kit(page: Page) {
  const element = page.locator("openai-chatkit");
  await expect(element).toBeVisible();
  const frame = element.frameLocator("iframe");
  await expect(frame.getByRole("textbox")).toBeVisible();
  return frame;
}

test("sends, projects streaming results and opens existing card review", async ({
  page,
}) => {
  const a = await login(page);
  await page.goto(
    `/p/${a.projectId}/assistant?conversation=${a.conversations.project}`,
  );
  const frame = await kit(page);
  await expect(
    frame.getByRole("heading", { name: "Klarer Überblick" }),
  ).toBeVisible();
  const before = await frame
    .getByText("Der Test ist abgeschlossen.", { exact: false })
    .count();
  const prompt = `Browser acceptance ${Date.now()}`;
  await frame.getByRole("textbox").fill(prompt);
  await frame
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await expect(frame.getByText(prompt, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await expect(
    frame.getByText("Der Test ist abgeschlossen.", { exact: false }),
  ).toHaveCount(before + 1, { timeout: 30000 });
  await frame
    .getByRole("button", { name: "Details and actions", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("dialog", { name: "Details and actions" }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByText("Synthetische Quelle"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.reload();
  await expect(
    (await kit(page)).getByText(prompt, { exact: true }),
  ).toBeVisible();
});

test("keeps a personal draft through settings loading, panel reopen and full page", async ({
  page,
}) => {
  const a = await login(page);
  await page.goto(`/assistant?conversation=${a.conversations.personal}`);
  const frame = await kit(page);
  await expect(
    frame.getByRole("heading", { name: "Klarer Überblick" }),
  ).toBeVisible();
  await frame.getByRole("textbox").fill("Preserved personal draft");
  await page.getByRole("link", { name: "My context", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Orbit Assistant", exact: true })
    .click();
  await expect(frame.getByRole("textbox")).toHaveText(
    "Preserved personal draft",
  );
  await page
    .getByRole("button", { name: "Close assistant", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Orbit Assistant", exact: true })
    .click();
  await expect(frame.getByRole("textbox")).toHaveText(
    "Preserved personal draft",
  );
  await page
    .getByRole("link", { name: "Open as full page", exact: true })
    .click();
  await expect(frame.getByRole("textbox")).toHaveText(
    "Preserved personal draft",
  );
});

test("cancel uses the existing run endpoint and flag off restores the existing UI", async ({
  page,
}) => {
  const a = await login(page);
  await page.goto(
    `/p/${a.projectId}/assistant?conversation=${a.conversations.project}`,
  );
  const frame = await kit(page);
  await expect(
    frame.getByRole("heading", { name: "Klarer Überblick" }),
  ).toBeVisible();
  await frame.getByRole("textbox").fill(`Cancel fixture ${Date.now()}`);
  await frame
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  const canceled = page.waitForResponse(
    (r) => r.url().includes("/chat/runs/") && r.url().endsWith("/cancel"),
  );
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await canceled).ok()).toBe(true);
  await expect(
    page.getByText("The answer was canceled.", { exact: false }),
  ).toBeVisible();
  await page.route("**/chatkit/config", (route) =>
    route.fulfill({ json: { enabled: false } }),
  );
  await page.reload();
  await expect(page.locator("openai-chatkit")).toHaveCount(0);
  await expect(page.getByLabel("Message Orbit", { exact: true })).toBeVisible();
});

test("keeps typed drafts readable in light and dark mode", async ({ page }) => {
  const a = await login(page);
  await page.goto(`/p/${a.projectId}/assistant`);
  const project = page
    .locator("main openai-chatkit")
    .frameLocator("iframe")
    .getByRole("textbox");
  const personal = page
    .locator("#orbit-personal-chatkit openai-chatkit")
    .frameLocator("iframe")
    .getByRole("textbox");

  for (const [surface, composer] of [
    ["project", project],
    ["personal", personal],
  ] as const) {
    if (surface === "personal") {
      await page
        .getByRole("button", { name: "Open Orbit Assistant", exact: true })
        .click();
    }
    await composer.fill(`${surface} draft`);
    for (const scheme of ["light", "dark"]) {
      await page.evaluate((mode) => {
        document.documentElement.dataset.appearance = mode;
      }, scheme);
      await composer.click();
      await expect(composer).toHaveText(`${surface} draft`);
      await expect(composer).toBeFocused();
      await expect
        .poll(
          () =>
            composer.evaluate((input, mode) => {
              const style = getComputedStyle(input);
              if (style.colorScheme !== mode) return 0;

              // Paint ancestor backgrounds under the transparent editor.
              const canvas = document.createElement("canvas");
              canvas.width = canvas.height = 1;
              const pixel = canvas.getContext("2d")!;
              const backgrounds: string[] = [];
              for (
                let node: Element | null = input;
                node;
                node = node.parentElement
              ) {
                backgrounds.unshift(getComputedStyle(node).backgroundColor);
              }
              const luminance = () => {
                const [r, g, b] = Array.from(
                  pixel.getImageData(0, 0, 1, 1).data,
                )
                  .slice(0, 3)
                  .map((channel) => {
                    const srgb = channel / 255;
                    return srgb <= 0.04045
                      ? srgb / 12.92
                      : ((srgb + 0.055) / 1.055) ** 2.4;
                  });
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
              };
              for (const color of backgrounds) {
                pixel.fillStyle = color;
                pixel.fillRect(0, 0, 1, 1);
              }
              const background = luminance();
              pixel.fillStyle = style.color;
              pixel.fillRect(0, 0, 1, 1);
              const foreground = luminance();
              return (
                (Math.max(foreground, background) + 0.05) /
                (Math.min(foreground, background) + 0.05)
              );
            }, scheme),
          { message: `${surface} composer contrast in ${scheme} mode` },
        )
        .toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("fits small screens and follows Orbit appearance", async ({ page }) => {
  const a = await login(page);
  await page.goto(`/assistant?conversation=${a.conversations.personal}`);
  const frame = await kit(page);
  await expect(
    frame.getByRole("heading", { name: "Klarer Überblick" }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await expect(frame.getByRole("textbox")).toBeVisible();
  }
  await page.evaluate(() => {
    document.documentElement.dataset.appearance = "dark";
  });
  await expect
    .poll(() =>
      frame
        .locator("html")
        .evaluate((html) => getComputedStyle(html).colorScheme),
    )
    .toBe("dark");
});

test("creates one first turn and recovers saved output after a disconnected stream", async ({
  page,
  context,
}) => {
  const a = await login(page);
  await page.goto(`/p/${a.projectId}/assistant`);
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const frame = await kit(page);
  const prompt = `Reconnect fixture ${Date.now()}`;
  await frame.getByRole("textbox").fill(prompt);
  await frame
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.waitForTimeout(600);
  await context.setOffline(false);
  await expect(
    frame.getByText("Der Test ist abgeschlossen.", { exact: false }),
  ).toHaveCount(1, { timeout: 30000 });
  await expect(frame.getByText(prompt, { exact: true })).toHaveCount(1);
  const history = await page.request.get(
    `/api/projects/${a.projectId}/chat/conversations`,
  );
  const rows = (await history.json()).items as Array<{
    id: string;
    title: string;
  }>;
  const row = rows.find((item) => item.title === prompt);
  expect(row).toBeDefined();
  const detail = await (
    await page.request.get(
      `/api/projects/${a.projectId}/chat/conversations/${row!.id}`,
    )
  ).json();
  expect(detail.runs).toHaveLength(1);
  expect(
    detail.messages.filter(
      (message: { role: string }) => message.role === "user",
    ),
  ).toHaveLength(1);
});

test("offers the existing chat when the SDK cannot load", async ({ page }) => {
  const a = await login(page);
  await page.route(
    "https://cdn.platform.openai.com/deployments/chatkit/chatkit.js",
    (route) => route.abort(),
  );
  await page.goto(
    `/p/${a.projectId}/assistant?conversation=${a.conversations.project}`,
  );
  await page
    .getByRole("button", { name: "Previous chat view", exact: true })
    .click();
  await expect(page.locator("openai-chatkit")).toHaveCount(0);
  await expect(page.getByLabel("Message Orbit", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Klarer Überblick" }),
  ).toBeVisible();
});

test("keeps the personal budget guidance and disabled composer", async ({
  page,
}) => {
  const a = await login(page);
  await page.route(
    (url) => url.pathname === "/api/assistant",
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ json: { ...body, capMicros: 0 } });
    },
  );
  await page.goto(`/assistant?conversation=${a.conversations.personal}`);
  await expect(
    page.getByLabel("Message the assistant", { exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("The assistant budget per member is set to USD 0", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator("openai-chatkit")).toHaveCount(0);
});
