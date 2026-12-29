import { createHash } from "node:crypto";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import { compareSalesQuantities } from "../../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type {
  PrintDocumentKind,
  PrintRouteInput,
} from "../../../../../../packages/schemas/src/erp-document-output.ts";
import {
  maxFileBytes,
  readFileForScopedRecord,
} from "../../../platform/files/files.ts";
import { DomainError } from "../../../platform/shared.ts";
import { moduleScope } from "../../../platform/tenancy/module-roles.ts";
import { assertSalesPickStockAccess } from "../../inventory/contract.ts";
import {
  assertDispatchTransportRead,
  shipmentLabel,
} from "../../logistics/contract.ts";
import { readSalesDocumentOutput } from "../../sales/document-output.ts";
import {
  activeOrderPickLock,
  latestSalesPickConfirmation,
  readConfirmedPickPlan,
} from "../../sales/pick-lock.ts";
import { previewSalesPickList } from "../../sales/pick-list.ts";
import { salesPickListPdf } from "../../sales/pdf.ts";
import { tenant } from "../action-contract.ts";

export type PrintSource = {
  kind: PrintDocumentKind;
  sourceId: string;
  expectedLabelId?: string;
};

export async function assertPrintSourceAccess(
  tx: DbTx,
  scope: Scope,
  kind: PrintDocumentKind,
) {
  if (kind === "label")
    await assertDispatchTransportRead(tx, moduleScope(scope, "logistics"));
  if (kind === "pick_list") await assertSalesPickStockAccess(tx, scope);
}

export async function readCurrentLabel(
  tx: DbTx,
  scope: Scope,
  source: PrintSource,
) {
  await assertPrintSourceAccess(tx, scope, "label");
  const row = await shipmentLabel(
    tx,
    moduleScope(scope, "logistics"),
    source.sourceId,
  );
  if (
    !row.labelFileId ||
    (source.expectedLabelId && source.expectedLabelId !== row.labelFileId)
  ) {
    throw new DomainError("ERP_PRINT_LABEL_CHANGED", 409);
  }
  return row;
}

export async function resolvePrintArtifact(
  tx: DbTx,
  scope: Scope,
  source: PrintSource,
  template: PrintRouteInput["template"],
): Promise<{
  reference: string;
  filename: string;
  bytes: Buffer;
  sourceVersion: string;
  documentLanguage?: string;
  pickState?: "preview" | "confirmed";
  labelFileId?: string;
}> {
  const { kind, sourceId } = source;
  if (kind === "label") {
    const row = await readCurrentLabel(tx, scope, source);
    const { bytes } = await readFileForScopedRecord(
      tx,
      scope,
      row.labelFileId!,
    );
    return {
      reference: row.trackingNumber ?? sourceId,
      filename: "shipping-label.pdf",
      bytes: Buffer.from(bytes),
      labelFileId: row.labelFileId!,
      sourceVersion: row.labelFileId!,
    };
  }
  if (kind === "pick_list") {
    const order = await tx.financeSaleOrder.findFirst({
      where: { ...tenant(scope), id: sourceId },
      select: { externalKey: true },
    });
    if (!order) throw new DomainError("NOT_FOUND", 404);
    await assertPrintSourceAccess(tx, scope, kind);
    const lock = await activeOrderPickLock(tx, scope, sourceId);
    const latest =
      lock && (await latestSalesPickConfirmation(tx, scope, sourceId));
    const retained = latest && readConfirmedPickPlan(latest.payload);
    const intact =
      lock &&
      latest &&
      retained &&
      retained.lines.length === lock.lines.length &&
      retained.lines.every((line) =>
        lock.lines.some(
          (active) =>
            active.lineId === line.lineId &&
            compareSalesQuantities(active.quantity, line.quantity) === 0,
        ),
      );
    const plan = intact
      ? retained
      : await previewSalesPickList(tx, scope, sourceId, {});
    if (!plan?.groups.length)
      throw new DomainError("ERP_PRINT_PICK_LIST_EMPTY", 409);
    const pickState = intact ? "confirmed" : "preview";
    return {
      reference: order.externalKey,
      filename: "pick-list.pdf",
      sourceVersion: intact ? latest!.id : plan.previewToken,
      documentLanguage: "mul",
      pickState,
      bytes: salesPickListPdf(
        order.externalKey,
        plan,
        template === "pick_compact",
        pickState,
        sourceId,
      ),
    };
  }
  const output = await readSalesDocumentOutput(tx, scope, kind, sourceId);
  return {
    ...output,
    sourceVersion:
      output.revision === null ? output.sha256 : String(output.revision),
    documentLanguage: output.language,
  };
}

export function printPdfHash(bytes: Buffer) {
  if (
    bytes.length > maxFileBytes() ||
    bytes.subarray(0, 5).toString("ascii") !== "%PDF-"
  ) {
    throw new DomainError("ERP_PRINT_PDF_UNAVAILABLE", 409);
  }
  return createHash("sha256").update(bytes).digest("hex");
}
