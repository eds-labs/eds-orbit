import { readFile, stat } from "node:fs/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { analyticsGeographySchema } from "../../../packages/analytics-store/src/index.ts";

type GeoMode = "off" | "direct" | "proxy";
type Geography = z.output<typeof analyticsGeographySchema>;
export type LocalGeographyLookup = (
  peer: string | undefined,
  proxyAddress: unknown,
  now: Date,
) => Geography | undefined;

const maxAgeMs = 45 * 24 * 60 * 60 * 1000;
const maxFileBytes = 64 * 1024 * 1024;
const networkSchema = z
  .strictObject({
    cidr: z.string().max(50),
    country: analyticsGeographySchema.shape.country,
    region: analyticsGeographySchema.shape.region,
  })
  .refine(({ country, region }) => !region || region.startsWith(country + "-"));

const datasetSchema = z.strictObject({
  version: analyticsGeographySchema.shape.databaseVersion.unwrap(),
  generatedAt: z.iso.datetime({ offset: true }),
  networks: z.array(networkSchema).min(1).max(1_000_000),
});

function address(value: unknown) {
  if (typeof value !== "string" || value.includes("%") || !isIP(value))
    return undefined;
  return ipaddr.process(value);
}

function addressNumber(value: ipaddr.IPv4 | ipaddr.IPv6) {
  return value
    .toByteArray()
    .reduce((result, byte) => (result << 8n) | BigInt(byte), 0n);
}

function fresh(generatedAt: number, now: number) {
  return generatedAt <= now && now - generatedAt <= maxAgeMs;
}

export function localGeographyLookup(
  input: unknown,
  {
    mode,
    trustedPeers = [],
  }: { mode: GeoMode; trustedPeers?: readonly string[] },
  now: Date,
): LocalGeographyLookup | undefined {
  if (mode === "off") return undefined;
  const dataset = datasetSchema.safeParse(input);
  if (!dataset.success) return undefined;
  const generatedAt = Date.parse(dataset.data.generatedAt);
  if (!fresh(generatedAt, now.getTime())) return undefined;

  const peers = trustedPeers.map((peer) => address(peer)?.toString());
  if (mode === "proxy" && (!peers.length || peers.some((peer) => !peer)))
    return undefined;
  const peerSet = new Set(peers);
  const tables = {
    ipv4: new Map<number, Map<bigint, Geography>>(),
    ipv6: new Map<number, Map<bigint, Geography>>(),
  };
  for (const { cidr, country, region } of dataset.data.networks) {
    const [host, prefix, extra] = cidr.split("/");
    const network = address(host);
    if (!network || !prefix || !/^\d{1,3}$/.test(prefix) || extra !== undefined)
      return undefined;
    const family = network.kind();
    const length = Number(prefix);
    const bits = family === "ipv4" ? 32 : 128;
    if (length < 1 || length > bits || (isIP(host) === 6 && family === "ipv4"))
      return undefined;
    const hostBits = BigInt(bits - length);
    const value = addressNumber(network);
    const key = value >> hostBits;
    if (key << hostBits !== value) return undefined;
    const rows = tables[family].get(length) ?? new Map<bigint, Geography>();
    if (rows.has(key)) return undefined;
    rows.set(key, {
      country,
      ...(region ? { region } : {}),
      source: "local_geoip",
      databaseVersion: dataset.data.version,
    });
    tables[family].set(length, rows);
  }
  const lengths = {
    ipv4: [...tables.ipv4.keys()].sort((a, b) => b - a),
    ipv6: [...tables.ipv6.keys()].sort((a, b) => b - a),
  };

  return (peer, proxyAddress, currentTime) => {
    if (!fresh(generatedAt, currentTime.getTime())) return undefined;
    const socketAddress = address(peer);
    if (!socketAddress) return undefined;
    const client =
      mode === "direct"
        ? socketAddress
        : peerSet.has(socketAddress.toString())
          ? address(proxyAddress)
          : undefined;
    if (!client || client.range() !== "unicast") return undefined;
    const family = client.kind();
    const bits = family === "ipv4" ? 32 : 128;
    const value = addressNumber(client);
    for (const length of lengths[family]) {
      const match = tables[family]
        .get(length)
        ?.get(value >> BigInt(bits - length));
      if (match) return match;
    }
  };
}

export async function loadLocalGeography(
  mode: GeoMode,
  file?: string,
  peers = "",
  now = new Date(),
): Promise<LocalGeographyLookup | undefined> {
  if (mode === "off" || !file) return undefined;
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > maxFileBytes) return undefined;
    const bytes = await readFile(file);
    if (bytes.length > maxFileBytes) return undefined;
    return localGeographyLookup(
      JSON.parse(bytes.toString("utf8")),
      {
        mode,
        trustedPeers: peers ? peers.split(",").map((peer) => peer.trim()) : [],
      },
      now,
    );
  } catch {
    // Missing or unreadable local data must never block collection or reveal the path.
    return undefined;
  }
}
