import { afterEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/api", () => ({ api }));
import { DashboardRequests } from "./widget-requests";

function deferred() {
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("dashboard resource queue", () => {
  afterEach(() => api.mockReset());

  it("deduplicates in-flight paths inside an authorization context only", async () => {
    const data = deferred();
    api.mockReturnValue(data.promise);
    const project = new DashboardRequests();
    const otherScope = new DashboardRequests();
    const first = project.acquire<string>("/items?days=7");
    const second = project.acquire<string>("/items?days=7");
    const isolated = otherScope.acquire<string>("/items?days=7");
    await Promise.resolve();
    expect(api).toHaveBeenCalledTimes(2);
    first.release();
    expect(api.mock.calls[0]?.[1].signal.aborted).toBe(false);
    data.resolve("authorized data");
    expect(await second.promise).toBe("authorized data");
    expect(await isolated.promise).toBe("authorized data");
    second.release();
    isolated.release();
  });

  it("bounds active reads and removes outdated queued subscriptions", async () => {
    const results = Array.from({ length: 5 }, deferred);
    api.mockImplementation(
      (path: string) => results[Number(path.slice(1))]!.promise,
    );
    const grid = new DashboardRequests();
    const jobs = Array.from({ length: 5 }, (_, id) =>
      grid.acquire<string>(`/${id}`),
    );
    await Promise.resolve();
    expect(api).toHaveBeenCalledTimes(4);
    const canceled = expect(jobs[4]!.promise).rejects.toMatchObject({
      name: "AbortError",
    });
    jobs[4]!.release();
    await canceled;
    results.slice(0, 4).forEach(({ resolve }) => resolve("done"));
    await Promise.all(jobs.slice(0, 4).map(({ promise }) => promise));
    expect(api).toHaveBeenCalledTimes(4);
  });
});
