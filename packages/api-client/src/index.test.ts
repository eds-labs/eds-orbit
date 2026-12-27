import { afterEach, expect, it, vi } from "vitest";
import { createApiClient, request } from "./index";

afterEach(() => vi.unstubAllGlobals());

it("preserves relative paths, fetch options and the web session defaults", async () => {
  const fetcher = vi.fn(async () => Response.json({ accepted: true }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    request("/api/test", { method: "POST", headers: { "X-Test": "yes" } }),
  ).resolves.toEqual({ accepted: true });
  expect(fetcher).toHaveBeenCalledWith("/api/test", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Test": "yes" },
  });
});

it("preserves status, code and detail on injected transport errors", async () => {
  const client = createApiClient(async () =>
    Response.json(
      { error: { code: "STALE_REVISION", detail: { revision: 3 } } },
      { status: 409 },
    ),
  );
  await expect(client("operation")).rejects.toMatchObject({
    code: "STALE_REVISION",
    status: 409,
    detail: { revision: 3 },
  });
});
