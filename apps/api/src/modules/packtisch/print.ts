import { generateKeyPairSync, sign } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { packId } from "../../../../../packages/schemas/src/packtisch.ts";
import {
  printAck,
  printDocumentKind,
  printReprint,
} from "../../../../../packages/schemas/src/erp-document-output.ts";
import { packPrintPort } from "../../platform/packtisch/print-port.ts";
import { DomainError } from "../../platform/shared.ts";
import { packTenant } from "../../platform/packtisch/assignments.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import type { StationBinding } from "./stations.ts";

export const submitPackPrint = z.strictObject({
  requestId: packId,
  sourceId: packId,
  kind: printDocumentKind,
});
export const claimPackPrint = z.strictObject({ requestId: packId });
export const renewPackPrint = z.strictObject({ attemptId: packId });
export const acknowledgePackPrint = printAck.extend({
  outcome: z.enum(["accepted", "failed", "unknown"]),
});
export const reprintPackPrint = printReprint;

let key: ReturnType<typeof newKey> | undefined;
function newKey() {
  const pair = generateKeyPairSync("ed25519");
  return {
    ...pair,
    encoded: pair.publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64url"),
  };
}

function binding(station: StationBinding) {
  return {
    stationId: station.station.id,
    deviceId: station.deviceId,
    site: station.station.site,
    routes: z.record(z.string(), packId).parse(station.station.printRoutes),
  };
}

export async function submitStationPrint(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  input: z.infer<typeof submitPackPrint>,
) {
  packPrintPort().requireDocumentOutput();
  const device = binding(station);
  if (!(input.kind in device.routes))
    throw new DomainError("ERP_PRINT_ROUTE_CHANGED", 409);
  const sales = moduleScope(s, "sales");
  if (input.kind !== "label" && input.kind !== "delivery")
    throw new DomainError("ERP_PRINT_FORMAT_UNAVAILABLE", 409);
  const scope = packTenant(s);
  const shipment =
    input.kind === "label"
      ? await tx.financeShipment.findFirst({
          where: { ...scope, id: input.sourceId },
          select: { deliveryId: true },
        })
      : null;
  const deliveryId =
    input.kind === "delivery" ? input.sourceId : shipment?.deliveryId;
  if (
    !deliveryId ||
    !(await tx.packSession.findFirst({
      where: {
        ...scope,
        deliveryId,
        stationId: device.stationId,
        status: "booked",
      },
      select: { id: true },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);

  const jobs = await packPrintPort().queuePrint(
    tx,
    sales,
    `packtisch:${input.requestId}`,
    { site: device.site, workplace: device.stationId },
    [{ kind: input.kind, sourceId: input.sourceId }],
  );
  for (const job of jobs) {
    if (
      job.location.workplace !== device.stationId ||
      job.location.site !== device.site
    )
      throw new DomainError("ERP_PRINT_ROUTE_CHANGED", 409);
    if (job.state !== "blocked")
      await packPrintPort().inspectDevicePrint(tx, sales, job.id, device);
  }
  return { jobs };
}

export async function stationPrintClaim(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  request: { requestId: string } | { attemptId: string },
  issuer: string,
) {
  packPrintPort().requireDocumentOutput();
  const device = binding(station);
  const sales = moduleScope(s, "sales");
  const job =
    "requestId" in request
      ? await packPrintPort().claimDevicePrint(
          tx,
          sales,
          id,
          request.requestId,
          device,
        )
      : await packPrintPort().renewDevicePrint(
          tx,
          sales,
          id,
          request.attemptId,
          device,
        );
  const attempt = job.attempts.at(-1);
  if (!attempt || attempt.state !== "claimed" || !job.routing)
    return { job, envelope: null };
  const { routeId, routeRevision } = await packPrintPort().inspectDevicePrint(
    tx,
    sales,
    id,
    device,
  );
  key ??= newKey();
  const payload = JSON.stringify({
    issuer,
    projectId: s.projectId,
    stationId: device.stationId,
    deviceId: device.deviceId,
    jobId: id,
    attemptId: attempt.id,
    routeId,
    routeRevision,
    artifactVersion: job.sourceVersion ?? job.sha256,
    sha256: job.sha256,
    format: "pdf",
    printer: job.routing.printer,
    paper: job.routing.paper,
    kind: job.kind,
    copies: job.routing.copies,
    expiresAt: attempt.expiresAt,
  });
  return {
    job,
    envelope: {
      payload,
      publicKey: key.encoded,
      signature: sign(null, Buffer.from(payload), key.privateKey).toString(
        "base64url",
      ),
    },
  };
}

export function stationPrintPdf(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  attemptId: string,
) {
  packPrintPort().requireDocumentOutput();
  return packPrintPort().readPrintPdf(tx, moduleScope(s, "sales"), id, {
    attemptId,
    device: binding(station),
  });
}

export async function stationPrintAck(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  input: z.infer<typeof printAck>,
) {
  packPrintPort().requireDocumentOutput();
  const sales = moduleScope(s, "sales");
  const job = await packPrintPort().acknowledgePrint(
    tx,
    sales,
    id,
    input,
    binding(station),
  );
  if (job.state === "accepted" || job.state === "printed")
    await packPrintPort().wakePrintedRuns(tx, sales, id);
  return job;
}

export async function stationReprint(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  id: string,
  input: z.infer<typeof printReprint>,
) {
  packPrintPort().requireDocumentOutput();
  if (station.role !== "supervisor") throw new DomainError("FORBIDDEN", 403);
  const sales = moduleScope(s, "sales");
  await packPrintPort().inspectDevicePrint(tx, sales, id, binding(station));
  return packPrintPort().reprint(tx, sales, id, input.requestId, input.reason);
}
