import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  PrintAck,
  PrintDocumentKind,
  PrintJobView,
} from "../../../../../packages/schemas/src/erp-document-output.ts";
import { DomainError } from "../shared.ts";

export type PackPrintDevice = {
  stationId: string;
  deviceId: string;
  site: string;
  routes: Record<string, string>;
};

export type PackPrintPort = {
  requireDocumentOutput(): void;
  hasStationPrintWork(tx: DbTx, s: Scope, location: { site: string; workplace: string }): Promise<boolean>;
  listStationPrintStatus(
    tx: DbTx,
    s: Scope,
    location: { site: string; workplace: string },
    sources: {
      kind: "label" | "delivery";
      sourceId: string;
      labelFileId?: string;
    }[],
  ): Promise<
    {
      kind: "label" | "delivery";
      sourceId: string;
      id: string;
      state: PrintJobView["state"];
    }[]
  >;
  queuePrint(
    tx: DbTx,
    s: Scope,
    key: string,
    location: { site: string; workplace?: string },
    sources: { kind: PrintDocumentKind; sourceId: string }[],
  ): Promise<PrintJobView[]>;
  inspectDevicePrint(
    tx: DbTx,
    s: Scope,
    id: string,
    device: PackPrintDevice,
  ): Promise<{ job: PrintJobView; routeId: string; routeRevision: number }>;
  claimDevicePrint(
    tx: DbTx,
    s: Scope,
    id: string,
    requestId: string,
    device: PackPrintDevice,
  ): Promise<PrintJobView>;
  renewDevicePrint(
    tx: DbTx,
    s: Scope,
    id: string,
    attemptId: string,
    device: PackPrintDevice,
  ): Promise<PrintJobView>;
  readPrintPdf(
    tx: DbTx,
    s: Scope,
    id: string,
    claim: { attemptId: string; device: PackPrintDevice },
  ): Promise<{ bytes: Buffer; filename: string }>;
  acknowledgePrint(
    tx: DbTx,
    s: Scope,
    id: string,
    input: PrintAck,
    device: PackPrintDevice,
  ): Promise<PrintJobView>;
  reprint(
    tx: DbTx,
    s: Scope,
    id: string,
    requestId: string,
    reason: string,
  ): Promise<PrintJobView>;
  wakePrintedRuns(tx: DbTx, s: Scope, id: string): Promise<unknown>;
};

let printer: PackPrintPort | undefined;
export function bindPackPrint(port: PackPrintPort) {
  printer = port;
}
export function packPrintPort() {
  if (!printer) throw new DomainError("ERP_PRINT_EXECUTOR_UNAVAILABLE", 503);
  return printer;
}
