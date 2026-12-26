import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { chromium, webkit, type Page } from "@playwright/test";
import ts from "typescript";
import { expect, it } from "vitest";
import type { AnalyticsEvent, createAnalytics } from "./index";

const clockStart = Date.UTC(2026, 11, 28);
const thirtyMinutes = 30 * 60 * 1000;
const thirtyDays = 30 * 24 * 60 * 60 * 1000;
const sdk = ts.transpileModule(readFileSync(new URL("./index.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ES2020 },
}).outputText;

type FixtureWindow = Window & {
  analytics: ReturnType<typeof createAnalytics>;
  setChoice: (choice: string) => void;
  setTime: (time: number) => void;
  stop: () => void;
};

async function fixture() {
  const events: AnalyticsEvent[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/sdk.js") {
      response.setHeader("content-type", "application/javascript");
      response.end(sdk);
      return;
    }
    if (request.method === "POST" && request.url === "/v1/events") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      events.push(...body.events);
      response.writeHead(202).end();
      return;
    }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><script type=module>
      import { createAnalytics } from "/sdk.js";
      const choice = () => localStorage.getItem("test-choice");
      let clock = ${clockStart};
      Date.now = () => clock;
      window.setTime = (time) => { clock = time; };
      const analytics = window.analytics = createAnalytics({
        endpoint: location.origin,
        trackingId: "oa_shared_browser_test",
        observationVersion: 2,
        automaticPageviews: false,
        identityConsent: choice,
        conversionConsent: () => localStorage.getItem("conversion-choice"),
        captureAllowed: () => localStorage.getItem("test-base") !== "no"
      });
      window.setChoice = (value) => {
        localStorage.setItem("test-choice", value);
        analytics.resetIdentity();
      };
      window.stop = () => {
        localStorage.setItem("test-base", "no");
        localStorage.removeItem("test-choice");
        analytics.revokeConsent();
      };
      addEventListener("storage", (event) => {
        if (event.key === "test-base" && event.newValue === "no") analytics.revokeConsent();
        if (event.key === "test-choice") analytics.resetIdentity();
      });
      analytics.grantConsent();
      </script><body>Orbit SDK browser fixture</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    events,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); },
  };
}

async function emit(page: Page, name: string, time = clockStart) {
  await page.evaluate(async ({ name, time }) => {
    const browser = window as unknown as FixtureWindow;
    browser.setTime(time);
    browser.analytics.event(name);
    await browser.analytics.flush();
  }, { name, time });
}

for (const engine of [chromium, webkit]) {
  it.skipIf(process.env.ORBIT_ANALYTICS_ACCEPTANCE !== "1")(
    `reuses and revokes permitted identities in real ${engine.name()} IndexedDB`,
    async () => {
      const website = await fixture();
      const differentOrigin = await fixture();
      const browser = await engine.launch({ headless: true });
      try {
        const context = await browser.newContext();
        const first = await context.newPage();
        const second = await context.newPage();
        await Promise.all([first.goto(website.url), second.goto(website.url)]);
        await emit(first, "anonymous");
        expect(website.events[0]).toMatchObject({ observationVersion: 2, name: "anonymous" });
        expect(website.events[0].visitorId).toBeUndefined();
        expect(await first.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name))).toEqual([]);

        await first.evaluate(() => (window as unknown as FixtureWindow).setChoice("initial-consent"));
        await Promise.all([emit(first, "first"), emit(second, "second")]);
        const [one, two] = website.events.slice(1);
        expect(one.visitorId).toBeTruthy();
        expect(two.visitorId).toBe(one.visitorId);
        expect(two.sessionId).toBe(one.sessionId);
        expect([one.sessionSequence, two.sessionSequence].sort()).toEqual([1, 2]);
        expect(JSON.stringify(website.events)).not.toContain("initial-consent");

        await first.reload();
        await emit(first, "reload", clockStart + 10_000);
        expect(website.events.at(-1)).toMatchObject({ sessionId: one.sessionId, sessionSequence: 3 });
        await emit(second, "expired_session", clockStart + 10_000 + thirtyMinutes);
        const refreshed = website.events.at(-1)!;
        expect(refreshed.visitorId).toBe(one.visitorId);
        expect(refreshed.sessionId).not.toBe(one.sessionId);
        expect(refreshed.sessionSequence).toBe(1);

        const crossOrigin = await context.newPage();
        await crossOrigin.goto(differentOrigin.url);
        await crossOrigin.evaluate(() => (window as unknown as FixtureWindow).setChoice("initial-consent"));
        await emit(crossOrigin, "isolated");
        expect(differentOrigin.events[0].visitorId).toBeTruthy();
        expect(differentOrigin.events[0].visitorId).not.toBe(one.visitorId);
        await emit(first, "expired_visitor", clockStart + thirtyDays);
        expect(website.events.at(-1)!.visitorId).toBeTruthy();
        expect(website.events.at(-1)!.visitorId).not.toBe(one.visitorId);

        await first.evaluate(() => (window as unknown as FixtureWindow).stop());
        await emit(second, "revoked", clockStart + thirtyDays);
        expect(website.events.some((event) => event.name === "revoked")).toBe(false);
        await first.waitForFunction(async () => {
          return await new Promise<boolean>((resolve, reject) => {
            const request = indexedDB.open("orbit-analytics", 1);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const read = db.transaction("identities").objectStore("identities").get(JSON.stringify([location.origin, "oa_shared_browser_test"]));
              read.onsuccess = () => { db.close(); resolve(!read.result); };
              read.onerror = () => { db.close(); reject(read.error); };
            };
          });
        });
        await first.evaluate(() => {
          localStorage.removeItem("test-base");
          const fixture = window as unknown as FixtureWindow;
          fixture.setChoice("new-consent");
          fixture.analytics.grantConsent();
        });
        await emit(first, "granted_again", clockStart + thirtyDays + 1000);
        const newVisitor = website.events.at(-1)!.visitorId;
        expect(newVisitor).toBeTruthy();
        expect(newVisitor).not.toBe(one.visitorId);
        expect(newVisitor).not.toBe(website.events.at(-2)!.visitorId);
      } finally {
        await browser.close();
        await Promise.all([website.close(), differentOrigin.close()]);
      }
    },
    30_000,
  );
  it.skipIf(process.env.ORBIT_ANALYTICS_ACCEPTANCE !== "1")(
    `returns a conversion reference only for a durable eligible ${engine.name()} observation`,
    async () => {
      const website = await fixture();
      const browser = await engine.launch({ headless: true });
      try {
        const page = await browser.newPage();
        await page.goto(website.url);
        const capture = () => page.evaluate(() => (window as unknown as FixtureWindow).analytics.captureConversionContext("registration_intent"));
        await page.evaluate(() => localStorage.setItem("conversion-choice", "private-conversion-grant"));
        expect(await capture()).toBeNull();
        expect(website.events).toHaveLength(0);
        await page.evaluate(() => (window as unknown as FixtureWindow).setChoice("private-identity-grant"));
        const reference = await capture();
        expect(reference).toEqual({ eventId: website.events[0].id, origin: new URL(website.url).origin });
        expect(website.events[0]).toMatchObject({ observationVersion: 2, conversionEligible: true });
        expect(website.events[0].sessionId).toBeTruthy();
        expect(JSON.stringify(website.events)).not.toContain("private-conversion-grant");
        const concurrent = await page.evaluate(async () => {
          const analytics = (window as unknown as FixtureWindow).analytics;
          return Promise.all(["registration_intent", "subscription_intent"].map((name) => analytics.captureConversionContext(name)));
        });
        expect(concurrent.map((item) => item?.eventId)).toEqual(website.events.slice(-2).map((event) => event.id));
        await page.evaluate(() => localStorage.removeItem("conversion-choice"));
        expect(await capture()).toBeNull();
        await emit(page, "ordinary_event");
        expect(website.events.at(-1)).toMatchObject({ name: "ordinary_event" });
        expect(website.events.at(-1)?.conversionEligible).toBeUndefined();
      } finally {
        await browser.close();
        await website.close();
      }
    },
    30_000,
  );
}
