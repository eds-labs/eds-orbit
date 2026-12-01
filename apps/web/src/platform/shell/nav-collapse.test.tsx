import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collapseStorageKey,
  readOpenGroups,
  writeOpenGroups,
  type NavCollapseScope,
} from "./nav-collapse";
const scope: NavCollapseScope = {
  userId: "user-a",
  workspaceId: "org-a",
  projectId: "project-a",
};
function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}
afterEach(() => vi.unstubAllGlobals());
describe("scoped business-area preferences", () => {
  it("defaults only the active area open and ignores old module state", () => {
    vi.stubGlobal(
      "localStorage",
      memoryStorage({ "orbit.nav.collapsed": "[]" }),
    );
    expect(readOpenGroups(scope, "people")).toEqual(new Set(["people"]));
    expect(readOpenGroups(scope)).toEqual(new Set());
  });
  it("stores multiple open areas and an intentionally closed current area", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    writeOpenGroups(scope, new Set(["marketing", "system"]));
    expect(readOpenGroups(scope, "people")).toEqual(
      new Set(["marketing", "system"]),
    );
    expect(JSON.parse(storage.items.get(collapseStorageKey(scope))!)).toEqual({
      version: 1,
      open: ["marketing", "system"],
    });
  });
  it.each(["userId", "workspaceId", "projectId"] as const)(
    "isolates changes to %s",
    (field) => {
      vi.stubGlobal("localStorage", memoryStorage());
      writeOpenGroups(scope, new Set(["marketing", "system"]));
      const other = { ...scope, [field]: "different" };
      expect(readOpenGroups(other)).toEqual(new Set());
      expect(readOpenGroups(scope)).toEqual(new Set(["marketing", "system"]));
    },
  );
  it("escapes delimiters to avoid scope-key collisions", () => {
    expect(
      collapseStorageKey({ ...scope, userId: "a:b", workspaceId: "c" }),
    ).not.toBe(
      collapseStorageKey({ ...scope, userId: "a", workspaceId: "b:c" }),
    );
  });
  it("fails safely on malformed, unsupported or unavailable storage", () => {
    for (const raw of [
      "{",
      "null",
      '"marketing"',
      '{"version":2,"open":["system"]}',
      '{"version":1,"open":false}',
    ]) {
      vi.stubGlobal(
        "localStorage",
        memoryStorage({ [collapseStorageKey(scope)]: raw }),
      );
      expect(readOpenGroups(scope, "people")).toEqual(new Set(["people"]));
    }
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw Error("blocked");
      },
      setItem: () => {
        throw Error("quota");
      },
    });
    expect(readOpenGroups(scope, "people")).toEqual(new Set(["people"]));
    expect(() => writeOpenGroups(scope, new Set())).not.toThrow();
  });
  it("ignores malformed IDs and keeps newly available areas closed", () => {
    vi.stubGlobal(
      "localStorage",
      memoryStorage({
        [collapseStorageKey(scope)]:
          '{"version":1,"open":["people",7,null,""]}',
      }),
    );
    expect(readOpenGroups(scope)).toEqual(new Set(["people"]));
  });
});
