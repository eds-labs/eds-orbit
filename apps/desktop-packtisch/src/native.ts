import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  browserMockStation,
  browserHardware,
  diagnosticReport,
  diagnosticSample,
  deviceCandidates,
  hardwareError,
  hardwareSnapshot,
  HardwareError,
  printAttempt,
  scanEvent,
  stationConfig,
  type HardwarePorts,
  printReceipt,
  scaleReading,
  scanReading,
  StationError,
  stationStatus,
  type StationPorts,
} from "@orbit/desktop-core";
import { z, type ZodType } from "zod";

type MockCommand = "station_status" | "mock_scan" | "mock_scale" | "mock_print";

async function readMock<T>(
  command: MockCommand,
  response: ZodType<T>,
  args: Record<string, unknown>,
): Promise<T> {
  const result = await invoke<unknown>(command, args).catch(
    (error: unknown) => {
      throw new StationError(
        error === "DEVICE_UNAVAILABLE" ? error : "NATIVE_RESPONSE_INVALID",
      );
    },
  );
  const parsed = response.safeParse(result);
  if (!parsed.success) throw new StationError("NATIVE_RESPONSE_INVALID");
  return parsed.data;
}

export function stationPorts(): StationPorts {
  if (!isTauri()) return browserMockStation();

  const status: StationPorts["status"] = (disconnected) =>
    readMock("station_status", stationStatus, { disconnected });

  return {
    status,
    secureStore: {
      async status(disconnected) {
        return (await status(disconnected)).secureStore;
      },
    },
    scan: (fixture, disconnected) =>
      readMock("mock_scan", scanReading, { fixture, disconnected }),
    weigh: (disconnected) =>
      readMock("mock_scale", scaleReading, { disconnected }),
    print: (fixture, disconnected) =>
      readMock("mock_print", printReceipt, { fixture, disconnected }),
  };
}

export function hardwarePorts(): HardwarePorts {
  if (!isTauri()) return browserHardware();

  async function request<T>(
    type: string,
    schema: ZodType<T>,
    args: Record<string, unknown> = {},
  ) {
    const body = await invoke<unknown>("hardware_request", {
      request: { type, ...args },
    }).catch((error: unknown) => {
      const status = hardwareError.safeParse(error);
      throw new HardwareError(
        status.success ? status.data : "NATIVE_RESPONSE_INVALID",
      );
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new HardwareError("NATIVE_RESPONSE_INVALID");
    return parsed.data;
  }

  return {
    snapshot: (after) => request("snapshot", hardwareSnapshot, { after }),
    discover: () => request("discover", deviceCandidates),
    configure: (revision, change) =>
      request("configure", stationConfig, { revision, change }),
    wedge: (deviceId, input, observationId) =>
      request("wedge", scanEvent, { deviceId, input, observationId }),
    sample: (deviceId) => request("sample", diagnosticSample, { deviceId }),
    async simulate(deviceId, input, fault) {
      await request("simulate", z.null(), { deviceId, input, fault });
    },
    async reconnect(deviceId) {
      await request("reconnect", z.null(), { deviceId });
    },
    testPrint: (requestId, documentType, deviceId, fault) =>
      request("testPrint", printAttempt, {
        requestId,
        documentType,
        deviceId,
        fault,
      }),
    reprint: (attemptId, requestId, reason) =>
      request("reprint", printAttempt, { attemptId, requestId, reason }),
    resolve: (attemptId, reason) =>
      request("resolve", printAttempt, { attemptId, reason }),
    reconcile: (attemptId) => request("reconcile", printAttempt, { attemptId }),
    report: () => request("report", diagnosticReport),
  };
}
