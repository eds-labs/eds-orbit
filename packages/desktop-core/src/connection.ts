import { z } from "zod";

export const workstationProfile = z.object({
  id: z.uuid(),
  server: z.string(),
  projectId: z.uuid().nullable(),
  stationId: z.uuid().nullable(),
  deviceId: z.uuid().nullable(),
  stationName: z.string().nullable(),
  hardwareReady: z.boolean(),
  revokePending: z.boolean(),
  appearance: z.enum(["system", "light", "dark"]).default("system"),
});

export const desktopInformation = z.object({
  profile: workstationProfile.nullable(),
  version: z.string(),
  bundleId: z.string(),
  channel: z.enum(["development", "beta", "stable"]),
  commit: z.string().nullable(),
  build: z.string().nullable(),
  platform: z.string(),
  architecture: z.string(),
});

export const orbitCompatibility = z.object({
  product: z.literal("Orbit ERP"),
  serverVersion: z.string(),
  protocol: z.object({ min: z.int(), max: z.int() }),
  minDesktopVersion: z.string(),
});
