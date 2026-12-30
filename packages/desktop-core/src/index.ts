import { z } from "zod";

export const deviceStatus = z.enum(["ready", "disconnected"]);
export const stationStatus = z.object({
  core: deviceStatus,
  scanner: deviceStatus,
  scale: deviceStatus,
  printer: deviceStatus,
  secureStore: deviceStatus,
});
export const scanReading = z.object({ code: z.string().min(1).max(1024) });
export const scaleReading = z.object({ grams: z.number().int().positive() });
export const printReceipt = z.object({
  jobId: z.enum(["demo-label-101", "demo-label-102"]),
  state: z.literal("simulated"),
});
export type ScanFixture = "widget" | "cable" | "unknown";
export type LabelFixture = "order101" | "order102";
export type StationStatus = z.infer<typeof stationStatus>;
export type ScanReading = z.infer<typeof scanReading>;
export type ScaleReading = z.infer<typeof scaleReading>;
export type PrintReceipt = z.infer<typeof printReceipt>;

export interface ScannerPort {
  scan(fixture: ScanFixture, disconnected: boolean): Promise<ScanReading>;
}

export interface ScalePort {
  weigh(disconnected: boolean): Promise<ScaleReading>;
}

export interface PrinterPort {
  print(fixture: LabelFixture, disconnected: boolean): Promise<PrintReceipt>;
}

export interface SecureStorePort {
  status(disconnected: boolean): Promise<StationStatus["secureStore"]>;
}

export interface CoreConnectionPort {
  status(disconnected: boolean): Promise<StationStatus>;
}

export type StationPorts = ScannerPort &
  ScalePort &
  PrinterPort &
  CoreConnectionPort & { secureStore: SecureStorePort };

export class StationError extends Error {
  constructor(
    public readonly code: "DEVICE_UNAVAILABLE" | "NATIVE_RESPONSE_INVALID",
  ) {
    super(code);
  }
}

export function browserMockStation(): StationPorts {
  function requireDevice(disconnected: boolean) {
    if (disconnected) throw new StationError("DEVICE_UNAVAILABLE");
  }

  return {
    async status(disconnected) {
      const status = disconnected ? "disconnected" : "ready";
      return {
        core: status,
        scanner: status,
        scale: status,
        printer: status,
        secureStore: status,
      };
    },
    secureStore: {
      async status(disconnected) {
        return disconnected ? "disconnected" : "ready";
      },
    },
    async scan(fixture, disconnected) {
      requireDevice(disconnected);
      return {
        code: { widget: "0040101", cable: "0040202", unknown: "0000000" }[
          fixture
        ],
      };
    },
    async weigh(disconnected) {
      requireDevice(disconnected);
      return { grams: 840 };
    },
    async print(fixture, disconnected) {
      requireDevice(disconnected);
      return {
        jobId: fixture === "order101" ? "demo-label-101" : "demo-label-102",
        state: "simulated",
      };
    },
  };
}

export * from "./hardware";
export { browserHardware } from "./hardware-fixtures";

export * from "./connection";
