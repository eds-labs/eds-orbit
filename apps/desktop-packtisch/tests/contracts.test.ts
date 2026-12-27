import { describe, expect, it } from "vitest";
import { browserMockStation } from "@orbit/desktop-core";
import {
  canComplete,
  demoScope,
  mockOrbit,
  newDraft,
  observe,
} from "../src/mock-orbit";

describe("synthetic station contracts", () => {
  it("denies wrong scope and distinguishes unavailable and occupied", async () => {
    await expect(
      mockOrbit({ ...demoScope, project: "other" }, false).listOrders(),
    ).rejects.toMatchObject({ code: "SCOPE_DENIED", status: 403 });
    await expect(mockOrbit(demoScope, true).listOrders()).rejects.toMatchObject(
      { code: "CORE_OFFLINE", status: 503 },
    );
    await expect(
      mockOrbit(demoScope, false).claimOrder("DEMO-103"),
    ).rejects.toMatchObject({ code: "ORDER_OCCUPIED", status: 409 });
  });

  it("keeps exact mock observations and rejects an unknown piece or overscan", async () => {
    const order = await mockOrbit(demoScope, false).claimOrder("DEMO-102");
    const initial = newDraft();
    expect(() =>
      observe(order, initial, { code: "0040202", pieceId: 3 }),
    ).toThrow("PIECE UNKNOWN");
    const packed = observe(order, initial, { code: "0040202", pieceId: 1 });
    expect(initial.observations).toEqual([]);
    expect(() =>
      observe(order, packed, { code: "0040202", pieceId: 1 }),
    ).toThrow("QUANTITY EXCEEDED");
    expect(canComplete(order, packed)).toBe(false);
    expect(
      canComplete(order, { ...packed, pieces: [{ id: 1, grams: 840 }] }),
    ).toBe(true);
  });

  it("models device faults and uses fixed fixture outputs", async () => {
    const ports = browserMockStation();
    await expect(ports.secureStore.status(false)).resolves.toBe("ready");
    await expect(ports.scan("widget", false)).resolves.toEqual({
      code: "0040101",
    });
    await expect(ports.weigh(true)).rejects.toMatchObject({
      code: "DEVICE_UNAVAILABLE",
    });
    await expect(ports.print("order101", false)).resolves.toEqual({
      jobId: "demo-label-101",
      state: "simulated",
    });
  });
});
