import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { CalendarItem, PostStatus } from "../src/modules/social/api";

test.skip(!existsSync(SEED) || process.env.E2E_SOCIAL !== "1", "needs a seeded E2E_SOCIAL installation");

for (const mode of ["at", "now"] as const) {
  test(`reviews and approves a ${mode === "at" ? "scheduled" : "publish-now"} proposal once`, async ({ page }) => {
    const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
    await signIn(page);
    await page.addInitScript(() => localStorage.setItem("orbit.locale", "de"));
    const actionId = randomUUID();
    const postId = randomUUID();
    const mediaId = randomUUID();
    const at = "2026-12-08T17:00:00.000Z";
    const local = "2026-12-08T18:00";
    const timeZone = "Europe/Berlin";
    const title = "FamilyPlan Testfreigabe";
    const options = {};
    const altText = "Quadratisches Titelbild";
    const variants = [
      {
        accountId: randomUUID(), id: randomUUID(), platform: "facebook" as const,
        handle: "FamilyPlan Testseite", body: "Vollständiger Facebook-Text.\nZweite Zeile.",
        media: [{ mediaId, mime: "image/png", width: 1080, height: 1080, altText, rendition: "original" }],
        options,
      },
      {
        accountId: randomUUID(), id: randomUUID(), platform: "instagram" as const,
        handle: "@familyplan_test", body: "Individueller Instagram-Text",
        media: [{ mediaId, mime: "image/jpeg", width: 1080, height: 1080, altText, rendition: "jpeg" }],
        options,
      },
    ];
    const schedule = mode === "at" ? { mode, at, local, timeZone, fold: null } : {
      mode, at: null, local: null, timeZone, fold: null,
    };
    const request = {
      id: actionId, version: 1, actionType: "social.mcp.social_create_and_publish",
      riskClass: "W2", packageHash: "action-package-test", costCeilingMicros: 0,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      requestedBy: { kind: "mcp", userId: "ui-fixture", clientId: "https://orbit-client.example.invalid" },
      presentation: { module: "social", effect: "public", internal: false, mandatable: false },
      summary: { operation: {
        kind: "social_post", ...schedule, title, postId, packageHash: "social-package-test", variants,
        validation: { valid: true, warnings: [] },
      } },
    };
    const prefix = `/api/projects/${projectId}`;
    let decisions = 0;
    let status: PostStatus = mode === "at" ? "scheduled" : "approved";
    await page.route((url) => url.pathname === `${prefix}/action-requests`, (route) =>
      route.fulfill({ json: { items: decisions === 0 ? [request] : [] } }));
    await page.route((url) => url.pathname === `${prefix}/action-requests/${actionId}/decide`, async (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ version: 1, packageHash: request.packageHash, decision: "approve" });
      decisions++;
      await route.fulfill({ json: { id: actionId, version: 3, status: "consumed" } });
    });
    const accounts = variants.map(({ accountId, platform, handle }) => ({ accountId, platform, handle }));
    const counts = { total: 2, published: 0, failed: 0, unknown: 0, test: false };
    await page.route((url) => url.pathname === `${prefix}/social/calendar`, (route) => {
      const row = {
        projectId, id: postId, version: 2, title, origin: "mcp", readOnly: false, status, schedule,
        excerpt: variants[0]!.body, approvalState: "approved", accounts, publications: counts,
      } satisfies CalendarItem;
      return route.fulfill({ json: { items: decisions ? [row] : [], truncated: false } });
    });
    await page.route((url) => url.pathname === `${prefix}/social/posts/${postId}`, (route) => {
      if (!decisions) throw new Error("Requested the reserved post before approval");
      return route.fulfill({ json: {
        id: postId, title, status, schedule, variants,
        publications: variants.map(({ id, accountId, platform }) => ({
          id, accountId, platform, status: status === "publishing" ? "sending" : status === "published" ? "published" : "pending",
          test: false,
        })),
      } });
    });
    await page.route((url) => url.pathname === `${prefix}/social/media/${mediaId}/content`, (route) =>
      route.fulfill({ path: resolve("apps/web/tests/fixtures/lumora-screenshot.png") }));

    const calendar = `/p/${projectId}/social/calendar?view=week&anchor=2026-12-08`;
    if (mode === "at") {
      await page.goto(calendar);
      await expect(page.getByRole("button", { name: new RegExp(title) })).toHaveCount(0);
    }
    await page.goto(`/p/${projectId}/decisions`);
    const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: title }) });
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Validierung bestanden")).toBeVisible();
    if (mode === "at") await expect(card.getByText(`${local.replace("T", " ")} (${timeZone})`)).toBeVisible();
    else await expect(card.getByText("Sofort nach der Freigabe")).toBeVisible();
    for (const variant of variants) {
      await expect(card.getByRole("heading", { name: new RegExp(variant.handle) })).toBeVisible();
      await expect(card.getByText(variant.body, { exact: true })).toBeVisible();
    }
    const previews = card.getByRole("img", { name: altText });
    await expect(previews).toHaveCount(2);
    await expect(card.getByText("PNG · 1080 × 1080")).toBeVisible();
    await expect(card.getByText("JPEG · 1080 × 1080")).toBeVisible();
    const approve = card.getByRole("button", { name: mode === "at" ? "Freigeben & einplanen" : "Freigeben & veröffentlichen" });
    const reject = card.getByRole("button", { name: "Ablehnen" });
    for (const width of mode === "at" ? [1440, 761, 760, 390, 320] : [390]) {
      await page.setViewportSize({ width, height: 850 });
      await expect(approve).toBeVisible();
      await expect(reject).toBeVisible();
      const bounds = (await card.boundingBox())!;
      for (const button of [approve, reject]) {
        const target = (await button.boundingBox())!;
        expect(target.x).toBeGreaterThanOrEqual(bounds.x);
        expect(target.x + target.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        expect(target.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await previews.first().scrollIntoViewIfNeeded();
    await expect.poll(() => previews.first().evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await approve.focus();
    await approve.press("Enter");
    await expect(approve).toHaveCount(0);
    expect(decisions).toBe(1);

    if (mode === "at") {
      await expect(card.getByRole("status")).toHaveText("Eingeplant");
      await page.goto(calendar);
      await expect(page.getByRole("button", { name: new RegExp(`18:00.*${title}.*Eingeplant`) })).toBeVisible();
    } else {
      await expect(card.getByRole("status")).toHaveText("Freigegeben und zur Veröffentlichung eingereiht");
      status = "publishing";
      await expect(card.getByRole("status")).toHaveText("Wird veröffentlicht");
      status = "published";
      await expect(card.getByRole("status")).toHaveText("Veröffentlicht");
      await expect(card.getByRole("link", { name: "Social-Beitrag öffnen" })).toHaveAttribute("href", new RegExp(`post=${postId}$`));
    }
  });
}
