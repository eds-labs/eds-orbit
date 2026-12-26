import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadLocalGeography, localGeographyLookup } from "./geoip.ts";

const now = new Date("2026-12-16T12:00:00Z");
export const dataset = {
  version: "synthetic-1",
  generatedAt: "2026-12-15T12:00:00Z",
  networks: [
    { cidr: "8.8.0.0/16", country: "DE" },
    { cidr: "8.8.8.0/24", country: "DE", region: "DE-BY" },
    { cidr: "2001:4860::/32", country: "FR" },
  ],
};

describe("offline country and region lookup", () => {
  it("uses the longest prefix for both address families and keeps missing region absent", () => {
    const lookup = localGeographyLookup(dataset, { mode: "direct" }, now)!;
    expect(lookup("::ffff:8.8.8.8", undefined, now)).toEqual({
      source: "local_geoip",
      databaseVersion: "synthetic-1",
      country: "DE",
      region: "DE-BY",
    });
    expect(lookup("8.8.9.9", "8.8.8.8", now)).toEqual({
      source: "local_geoip",
      databaseVersion: "synthetic-1",
      country: "DE",
    });
    expect(lookup("2001:4860:0001::5", undefined, now)).toEqual({
      source: "local_geoip",
      databaseVersion: "synthetic-1",
      country: "FR",
    });
    for (const address of [
      "",
      "127.0.0.1",
      "10.10.0.1",
      "fe80::17%en0",
      "9.9.9.9",
    ])
      expect(lookup(address, "8.8.8.8", now)).toBeUndefined();
  });

  it("only accepts one dedicated client address from an exact immediate proxy peer", () => {
    const lookup = localGeographyLookup(
      dataset,
      { mode: "proxy", trustedPeers: ["10.0.1.1"] },
      now,
    )!;
    expect(lookup("::ffff:10.0.1.1", "8.8.8.8", now)).toMatchObject({
      country: "DE",
    });
    expect(lookup("10.0.1.2", "8.8.8.8", now)).toBeUndefined();
    expect(lookup("10.0.1.1", "8.8.8.8, 8.8.9.9", now)).toBeUndefined();
    expect(lookup("10.0.1.1", ["8.8.8.8"], now)).toBeUndefined();
    expect(lookup("10.0.1.1", "172.16.0.1", now)).toBeUndefined();
    expect(
      localGeographyLookup(
        dataset,
        { mode: "proxy", trustedPeers: ["10.0.1.0/24"] },
        now,
      ),
    ).toBeUndefined();
  });

  it("defaults to unknown for disabled, missing, invalid and stale data", async () => {
    expect(localGeographyLookup(dataset, { mode: "off" }, now)).toBeUndefined();
    expect(
      localGeographyLookup(
        { ...dataset, generatedAt: "2026-09-01T00:00:00Z" },
        { mode: "direct" },
        now,
      ),
    ).toBeUndefined();
    expect(
      localGeographyLookup(
        {
          ...dataset,
          networks: [{ country: "DE", region: "FR-IDF", cidr: "8.8.8.0/24" }],
        },
        { mode: "direct" },
        now,
      ),
    ).toBeUndefined();
    const path = await mkdtemp(join(tmpdir(), "orbit-local-geo-test-"));
    try {
      const file = join(path, "synthetic.json");
      expect(await loadLocalGeography("direct", file, "", now)).toBeUndefined();
      await writeFile(file, JSON.stringify(dataset));
      const lookup = await loadLocalGeography("direct", file, "", now);
      expect(lookup?.("8.8.8.8", undefined, now)).toMatchObject({
        country: "DE",
      });
      expect(
        lookup?.("8.8.8.8", undefined, new Date("2027-03-01T00:00:00Z")),
      ).toBeUndefined();
      await writeFile(file, "bad file");
      expect(await loadLocalGeography("direct", file, "", now)).toBeUndefined();
    } finally {
      await rm(path, { recursive: true, force: true });
    }
  });
});
