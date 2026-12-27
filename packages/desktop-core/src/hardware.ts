import { z } from "zod";

export const deviceClasses = ["scanner", "scale", "printer"] as const;
const deviceClass = z.enum(deviceClasses);
const id = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const transport = z.enum([
  "keyboardWedge",
  "serial",
  "osQueue",
  "simulated",
  "rawHid",
  "tcp",
]);
const version = z.number().int().min(1).max(65535);
const integer = z.number().int();
const time = integer.nonnegative();
const unit = z.enum(["g", "kg"]);
const nullableText = z.string().max(96).nullable();

export const hardwareError = z.enum([
  "INVALID_INPUT",
  "CONFLICT",
  "NOT_FOUND",
  "TARGET_UNAVAILABLE",
  "UNSUPPORTED",
  "STORAGE_UNAVAILABLE",
  "INVALID_FRAME",
  "FRAME_TIMEOUT",
  "FRAME_OVERFLOW",
  "CONNECTION_LOST",
  "DEVICE_BUSY",
  "INVALID_WEIGHT",
  "UNSUPPORTED_MEDIA",
  "SPOOL_REJECTED",
  "SPOOL_UNKNOWN",
  "RECONCILIATION_REQUIRED",
]);

export class HardwareError extends Error {
  constructor(
    public readonly code:
      z.infer<typeof hardwareError> | "NATIVE_RESPONSE_INVALID",
  ) {
    super(code);
  }
}

export const frameOptions = z.strictObject({
  prefix: z.string().max(32),
  terminator: z.enum(["enter", "tab", "crLf", "lf"]),
  encoding: z.enum(["ascii", "utf8"]),
  maxBytes: integer.min(1).max(1024),
  timeoutMs: integer.min(50).max(5000),
  gs1Escape: z.string().min(2).max(12).nullable(),
});
const serialOptions = z.strictObject({
  baudRate: integer.min(300).max(1_000_000),
  dataBits: integer.min(5).max(8),
  parity: z.enum(["none", "even", "odd"]),
  stopBits: integer.min(1).max(2),
  handshake: z.enum(["none", "hardware", "software"]),
});
const scaleOptions = z.strictObject({
  defaultUnit: unit,
  stabilitySamples: integer.min(2).max(30),
  stabilityWindowMs: integer.min(100).max(10000),
  stabilityDeltaMg: integer.min(0).max(100000),
  staleAfterMs: integer.min(250).max(30000),
  pollIntervalMs: integer.min(100).max(10000),
});
export const deviceProfile = z.strictObject({
  schemaVersion: z.literal(1),
  id,
  version,
  name: z.string().min(1).max(96),
  manufacturer: nullableText,
  model: nullableText,
  class: deviceClass,
  transport,
  protocol: z.enum(["barcode", "weightStream", "weightQueryW", "pdf", "zpl"]),
  frame: frameOptions.nullable(),
  serial: serialOptions.nullable(),
  scale: scaleOptions.nullable(),
});
export const deviceProfiles = z.array(deviceProfile).max(64);

const installedDevice = z.strictObject({
  id,
  name: z.string().min(1).max(96),
  profileId: id,
  profileVersion: version,
  targetId: id.nullable(),
  enabled: z.boolean(),
});
export const deviceCandidate = z.strictObject({
  id,
  transport,
  name: z.string(),
});
export const deviceCandidates = z.array(deviceCandidate).max(512);

export const documentTypes = [
  "shippingLabel",
  "deliveryNote",
  "invoice",
  "itemLabel",
  "binLabel",
  "packingList",
  "returnLabel",
  "otherA4",
] as const;
const documentType = z.enum(documentTypes);
const parameters = z.strictObject({
  format: z.enum(["pdf", "zpl"]),
  widthMm: integer.min(20).max(500),
  heightMm: integer.min(20).max(500),
  landscape: z.boolean(),
  scaling: z.enum(["actualSize", "fit"]),
  copies: integer.min(1).max(5),
  dpi: integer.nullable(),
});
const printRoute = z.strictObject({ documentType, deviceId: id, parameters });
export const portableSettings = z.strictObject({
  schemaVersion: z.literal(1),
  profiles: deviceProfiles,
  documents: z.array(z.strictObject({ documentType, parameters })).max(8),
});
export type PortableSettings = z.infer<typeof portableSettings>;

export const stationConfig = z.strictObject({
  schemaVersion: z.literal(1),
  stationId: id,
  revision: integer.positive(),
  profiles: deviceProfiles,
  devices: z.array(installedDevice).max(32),
  defaults: z.partialRecord(deviceClass, id),
  routes: z.array(printRoute).max(8),
});
const connection = z.enum([
  "notConfigured",
  "ready",
  "connected",
  "disconnected",
  "busy",
  "error",
  "unsupported",
]);
const deviceState = z.strictObject({
  deviceId: id,
  class: deviceClass,
  simulated: z.boolean(),
  connection,
  generation: time,
  error: hardwareError.nullable(),
});
export const scanEvent = z.strictObject({
  id,
  code: z.string().min(1).max(1024),
});
const weightReading = z.strictObject({
  id,
  milligrams: integer.nullable(),
  unit,
  status: z.enum([
    "stable",
    "unstable",
    "negative",
    "overload",
    "invalid",
    "stale",
  ]),
  atMs: time,
});
const observation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("scan"), data: scanEvent }),
  z.strictObject({ type: z.literal("weight"), data: weightReading }),
  z.strictObject({ type: z.literal("error"), data: hardwareError }),
]);
const hardwareEvent = z.strictObject({
  sequence: time,
  deviceId: id,
  generation: time,
  atMs: time,
  observation,
});
export const printAttempt = z.strictObject({
  id,
  jobId: id,
  deviceId: id,
  documentType,
  artifactSha256: z.string().regex(/^[0-9a-f]{64}$/),
  parameters,
  requestId: id,
  state: z.enum([
    "waiting",
    "submitting",
    "submitted",
    "accepted",
    "simulated",
    "failed",
    "unknown",
  ]),
  spoolId: z.string().nullable(),
  error: hardwareError.nullable(),
  reason: z.string().nullable(),
  resolution: z.string().nullable(),
  createdMs: time,
  updatedMs: time,
});
export const hardwareSnapshot = z.strictObject({
  config: stationConfig,
  states: z.array(deviceState).max(32),
  events: z.array(hardwareEvent).max(512),
  weights: z.record(id, weightReading),
  cursor: time,
  gap: z.boolean(),
  recoveredConfig: z.boolean(),
  attempts: z.array(printAttempt).max(40),
});
export const diagnosticSample = z
  .strictObject({
    raw: z.string(),
    framing: frameOptions.nullable(),
    atMs: time,
  })
  .nullable();
export const diagnosticReport = z.strictObject({
  schemaVersion: z.literal(1),
  runtime: z.string(),
  architecture: z.string(),
  version: z.string(),
  devices: z
    .array(
      z.strictObject({
        class: deviceClass,
        transport,
        profileVersion: version,
        simulated: z.boolean(),
        connection,
        error: hardwareError.nullable(),
      }),
    )
    .max(32),
  interfaces: z.strictObject({ serial: time, printer: time }),
});

export type DeviceClass = z.infer<typeof deviceClass>;
export type DeviceProfile = z.infer<typeof deviceProfile>;
export type InstalledDevice = z.infer<typeof installedDevice>;
export type DeviceCandidate = z.infer<typeof deviceCandidate>;
export type DeviceState = z.infer<typeof deviceState>;
export type StationConfig = z.infer<typeof stationConfig>;
export type FrameOptions = z.infer<typeof frameOptions>;
export type ScanEvent = z.infer<typeof scanEvent>;
export type WeightReading = z.infer<typeof weightReading>;
export type HardwareEvent = z.infer<typeof hardwareEvent>;
export type HardwareSnapshot = z.infer<typeof hardwareSnapshot>;
export type DocumentType = z.infer<typeof documentType>;
export type PrintParameters = z.infer<typeof parameters>;
export type PrintRoute = z.infer<typeof printRoute>;
export type PrintAttempt = z.infer<typeof printAttempt>;
export type DiagnosticSample = z.infer<typeof diagnosticSample>;
export type DiagnosticReport = z.infer<typeof diagnosticReport>;

export type ConfigChange =
  | { type: "profile"; profile: DeviceProfile }
  | { type: "import"; profiles: DeviceProfile[] }
  | { type: "importSettings"; settings: PortableSettings }
  | { type: "device"; device: InstalledDevice }
  | { type: "remove"; id: string }
  | { type: "default"; class: DeviceClass; id: string | null }
  | { type: "route"; route: PrintRoute }
  | { type: "reset" | "restore" };

export type SimulatedPrintFault = "rejected" | "unknown";

export interface HardwarePorts {
  snapshot(after?: number): Promise<HardwareSnapshot>;
  discover(): Promise<DeviceCandidate[]>;
  configure(revision: number, change: ConfigChange): Promise<StationConfig>;
  wedge(
    deviceId: string,
    input: string,
    observationId: string,
  ): Promise<ScanEvent>;
  sample(deviceId: string): Promise<DiagnosticSample>;
  simulate(
    deviceId: string,
    input: string | null,
    fault: boolean,
  ): Promise<void>;
  reconnect(deviceId: string): Promise<void>;
  testPrint(
    requestId: string,
    documentType: DocumentType,
    deviceId?: string,
    fault?: SimulatedPrintFault,
  ): Promise<PrintAttempt>;
  reprint(
    attemptId: string,
    requestId: string,
    reason: string,
  ): Promise<PrintAttempt>;
  resolve(attemptId: string, reason: string): Promise<PrintAttempt>;
  reconcile(attemptId: string): Promise<PrintAttempt>;
  report(): Promise<DiagnosticReport>;
}

export function printDefaults(document: DocumentType): PrintParameters {
  const label = [
    "shippingLabel",
    "itemLabel",
    "binLabel",
    "returnLabel",
  ].includes(document);
  return {
    format: "pdf",
    widthMm: label ? 100 : 210,
    heightMm: label ? 150 : 297,
    landscape: false,
    scaling: "actualSize",
    copies: 1,
    dpi: null,
  };
}

export function newDeviceRequestId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
