import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { Connector, type Channel } from "../src/connector.ts";
import { Store } from "../src/state.ts";

const directory = mkdtempSync(join(tmpdir(), "orbit-connector-"));
const channel: Channel = {
  project: "synthetic-project", installationId: "768e181d-db0d-4c54-8cc6-ea2c2582dbf0",
  channelId: "8a25806d-45a2-42bc-bfbe-39e8d057384a", externalChannelId: "shop",
  keys: { publication: "ORBIT_SIM_TEST_KEY", stockAndIntake: "ORBIT_SIM_TEST_KEY" }, type: "b2c",
};
const json = (body: unknown, status = 200) => Response.json(body, { status });
const article = (resourceId: string) => ({ kind: "article", resourceId, data: { revision: 1 } });
let fileNumber = 0;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function open(mock: typeof fetch, file: string) {
  vi.stubEnv("ORBIT_SIM_TEST_KEY", "synthetic-fixture-key");
  const store = new Store(file);
  return { store, connector: new Connector(store, "http://127.0.0.1:49100", channel, mock) };
}

it("resumes a staged snapshot, commits checkpoints, and applies a tombstone after a filtered delta page", async () => {
  const calls: string[] = [];
  const mock: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const { pathname, searchParams } = url;
    calls.push(pathname + url.search);
    if (pathname.endsWith("/snapshots")) {
      expect(JSON.parse(String(init?.body))).toEqual({ stream: "article-listing", schemaRevision: 1 });
      return json({ id: "snapshot", baseCursor: "c1", state: "applied", schemaRevision: 1 }, 202);
    }
    if (pathname.endsWith("/snapshot/items")) {
      if (!searchParams.has("cursor")) return json({ items: [article("a")], nextCursor: "article:a" });
      expect(searchParams.get("cursor")).toBe("article:a");
      return json({ items: [article("b")], nextCursor: null });
    }
    if (pathname.endsWith("/checkpoints")) return json({ state: "applied" });
    if (pathname.endsWith("/changes")) {
      if (searchParams.get("cursor") === "c1") return json({ items: [], nextCursor: "c2", highWatermark: "c2" });
      expect(searchParams.get("cursor")).toBe("c2");
      return json({ items: [{ kind: "article", resourceId: "a", operation: "tombstone", revision: 3, eventId: "e3" }],
        nextCursor: null, highWatermark: "c3" });
    }
    throw new Error("Unexpected route");
  };
  const path = join(directory, "state-" + fileNumber++ + ".sqlite");
  let app = open(mock, path);
  try {
    expect(await app.connector.sync("article-listing", { pageBudget: 1 })).toEqual({ complete: false, pages: 1 });
    expect(app.connector.dump("article-listing")).toEqual([]);
  } finally { app.store.close(); }
  app = open(mock, path);
  try {
    expect(await app.connector.sync("article-listing")).toEqual({ complete: true, pages: 3 });
    expect(app.connector.dump("article-listing")).toEqual([{ resource: "article:b", value: article("b") }]);
    expect(calls.filter(call => call.endsWith("/snapshots"))).toHaveLength(1);
    expect(calls.filter(call => call.endsWith("/checkpoints"))).toHaveLength(3);
  } finally { app.store.close(); }
});

it("reuses the persisted idempotency key after responses are lost and the connector restarts", async () => {
  vi.useFakeTimers();
  const keys: string[] = [];
  let respond = false;
  const mock: typeof fetch = async (_input, init) => {
    keys.push(new Headers(init?.headers).get("idempotency-key")!);
    if (!respond) throw new Error("Simulated lost response");
    return json({ id: "stable-receipt" }, 202);
  };
  const path = join(directory, "state-" + fileNumber++ + ".sqlite");
  const command = { id: "order-1", role: "stockAndIntake", method: "POST", path: "/orders/imports",
    body: { externalOrderId: "order-1" } } as const;
  let app = open(mock, path);
  try {
    app.connector.enqueue(command);
    app.connector.enqueue(command);
    const rejected = expect(app.connector.drain()).rejects.toThrow("response could not be read");
    await vi.runAllTimersAsync();
    await rejected;
  } finally { app.store.close(); }
  respond = true;
  app = open(mock, path);
  try {
    expect(await app.connector.drain()).toEqual([{ id: "order-1", response: { id: "stable-receipt" } }]);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(1);
    expect(() => app.connector.enqueue({ ...command, path: "/stock/consumptions" })).toThrow("different request");
  } finally { app.store.close(); }
});

it("replaces an expired projection and hides it after authorization is withdrawn", async () => {
  let round = 0;
  let revoked = false;
  const mock: typeof fetch = async input => {
    const url = new URL(String(input));
    if (revoked) return json({ error: { code: "NOT_FOUND" } }, 404);
    if (url.pathname.endsWith("/snapshots")) {
      round++;
      return json({ id: "s" + round, baseCursor: "c" + round, state: "applied", schemaRevision: 1 }, 202);
    }
    if (url.pathname.endsWith("/items")) return json({ items: [article("a" + round)], nextCursor: null });
    if (url.pathname.endsWith("/checkpoints")) return json({ state: "applied" });
    if (url.pathname.endsWith("/changes")) {
      if (round === 1) return json({ error: { code: "CURSOR_EXPIRED" } }, 410);
      return json({ items: [], nextCursor: null, highWatermark: "c" + round });
    }
    throw new Error("Unexpected route");
  };
  const app = open(mock, join(directory, "state-" + fileNumber++ + ".sqlite"));
  try {
    await app.connector.sync("article-listing");
    expect(app.connector.dump("article-listing")).toEqual([{ resource: "article:a2", value: article("a2") }]);
    revoked = true;
    await expect(app.connector.sync("article-listing")).rejects.toMatchObject({ status: 404 });
    expect(app.connector.dump("article-listing")).toEqual([]);
  } finally { app.store.close(); }
});

afterEach(() => {
  // All handles close before teardown, including after a failing assertion.
  const path = join(directory, "state-" + (fileNumber - 1) + ".sqlite");
  for (const suffix of ["", "-shm", "-wal"]) rmSync(path + suffix, { force: true });
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));
