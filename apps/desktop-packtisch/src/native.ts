import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  browserMockStation,
  printReceipt,
  scaleReading,
  scanReading,
  StationError,
  stationStatus,
  type StationPorts,
} from "@orbit/desktop-core";
import type { ZodType } from "zod";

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
