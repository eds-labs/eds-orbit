import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOutputKind,
  type SalesOutput,
  type SalesOutputKind,
  type SalesOutputSend,
  type SalesOutputSendInput,
} from "../../../../../packages/schemas/src/sales-document-output.ts";
import { connectionVerified } from "../../platform/connections/connections.ts";
import {
  emailEnabled,
  emailMailboxes,
} from "../../platform/email/connection.ts";
import { mailboxOwner } from "../../platform/email/ownership.ts";
import { EMAIL_KIND, queueEmail } from "../../platform/email/send.ts";
import type { EmailSourceAttachmentResolver } from "../../platform/email/source-attachment.ts";
import { audit, create, data, entity, update } from "../../platform/shared.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { readSalesDocumentOutput } from "./document-output.ts";
import { requireModule } from "./gate.ts";
import { SALES_DOCUMENT_DISPATCH_KIND } from "./manifest.ts";
import { READ, WRITE } from "./permissions.ts";

const historyLimit = 25;
const documentTitles: Record<SalesOutputKind, [string, string]> = {
  offer: ["Angebot", "Offer"],
  confirmation: ["Auftragsbestätigung", "Order confirmation"],
  delivery: ["Lieferschein", "Delivery note"],
  invoice: ["Rechnung", "Invoice"],
};

function whereIntent(
  s: Scope,
  ...filters: [string, string][]
): Prisma.EntityWhereInput {
  return {
    workspaceId: s.workspaceId,
    projectId: s.projectId,
    kind: SALES_DOCUMENT_DISPATCH_KIND,
    AND: filters.map(([key, value]) => ({
      data: { path: [key], equals: value },
    })),
  };
}

async function intentForKey(tx: DbTx, s: Scope, key: string) {
  const request = await tx.entity.findFirst({
    where: whereIntent(s, ["key", key]),
  });
  if (!request) return null;
  const alias = data(request).aliasOf;
  const original =
    typeof alias === "string"
      ? await entity(tx, s, SALES_DOCUMENT_DISPATCH_KIND, alias)
      : request;
  return { request, original };
}

function mailWhere(s: Scope) {
  return {
    workspaceId: s.workspaceId,
    projectId: s.projectId,
    kind: EMAIL_KIND,
  };
}

type Intent = { data: unknown; createdAt: Date };
type Mail = { data: unknown } | null;

function asString(value: unknown) {
  return typeof value === "string" && value ? value : undefined;
}

function view(intent: Intent, message: Mail): SalesOutputSend {
  const d = data(intent);
  const m = message ? data(message) : {};
  const code =
    m.deliveryState === "bounced" ? "EMAIL_BOUNCED" : asString(m.code);
  let status: SalesOutputSend["status"];
  if (m.deliveryState === "bounced") {
    status = "failed";
  } else {
    switch (m.status) {
      case "queued":
      case "sending":
      case "retry":
        status = "planned";
        break;
      case "sent":
        status = "sent";
        break;
      case "failed":
      case "rejected":
      case "skipped":
        status = "failed";
        break;
      case "test_receipt":
        status = "test";
        break;
      default:
        status = "unknown";
    }
  }
  return {
    id: String(d.key),
    recipient: String(d.recipient),
    resultRef: String(d.resultRef),
    status,
    createdAt: intent.createdAt.toISOString(),
    messageId: asString(m.messageId) ?? asString(m.receipt?.messageId),
    code,
    reconciledAt: asString(d.reconciledAt),
  };
}

function projection(tx: DbTx, s: Scope, intent: Intent) {
  return tx.entity
    .findFirst({
      where: { ...mailWhere(s), id: String(data(intent).resultRef) },
      select: { data: true },
    })
    .then((message) => view(intent, message));
}

async function salesMailbox(tx: DbTx, s: Scope) {
  if (!emailEnabled()) return null;
  return (
    (await emailMailboxes(tx, s)).find((row) => {
      const d = data(row);
      const owner = mailboxOwner(d);
      return connectionVerified(d.status) && (!owner || owner === "sales");
    }) ?? null
  );
}

function mailCopy(kind: SalesOutputKind, reference: string, language: string) {
  const german = language.split("-")[0]?.toLowerCase() === "de";
  const headline = documentTitles[kind][german ? 0 : 1];
  const subject = `${headline} ${reference}`
    .replace(/[\p{Cc}]/gu, " ")
    .slice(0, 200);
  return {
    subject,
    text: german
      ? `Guten Tag,\n\nanbei erhalten Sie den Beleg „${subject}“ als PDF.\n`
      : `Hello,\n\nPlease find the document “${subject}” attached as a PDF.\n`,
  };
}

export async function readSalesOutput(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
): Promise<SalesOutput> {
  const { bytes: _bytes, ...document } = await readSalesDocumentOutput(
    tx,
    s,
    kind,
    id,
  );
  const intents = await tx.entity.findMany({
    where: whereIntent(s, ["documentKind", kind], ["documentId", id]),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: historyLimit,
  });
  const resultIds = intents.map((intent) => String(data(intent).resultRef));
  const messages = resultIds.length
    ? await tx.entity.findMany({
        where: { ...mailWhere(s), id: { in: resultIds } },
        select: { id: true, data: true },
      })
    : [];
  const byId = new Map(messages.map((message) => [message.id, message]));
  return {
    document,
    canSend: can(s, WRITE) && Boolean(await salesMailbox(tx, s)),
    sends: intents.map((intent) =>
      view(intent, byId.get(String(data(intent).resultRef)) ?? null),
    ),
  };
}

export async function planSalesOutputSend(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
  input: SalesOutputSendInput,
): Promise<SalesOutputSend> {
  const output = await readSalesDocumentOutput(tx, s, kind, id);
  const previous = await intentForKey(tx, s, input.idempotencyKey);
  if (previous) {
    const source = data(previous.original);
    const requested = data(previous.request);
    if (
      source.documentKind !== kind ||
      source.documentId !== id ||
      requested.recipient !== input.recipient ||
      requested.sha256 !== input.sha256
    ) {
      throw new DomainError("SALES_DISPATCH_REQUEST_CONFLICT", 409);
    }
    return projection(tx, s, previous.original);
  }
  if (output.sha256 !== input.sha256)
    throw new DomainError("SALES_OUTPUT_CHANGED", 409);
  const recipientKey = input.recipient.toLowerCase();
  // Writers enter through the serialized project transaction. A second key
  // cannot bypass an active, accepted or ambiguous attempt for this revision.
  const prior = await tx.entity.findFirst({
    where: whereIntent(
      s,
      ["documentKind", kind],
      ["documentId", id],
      ["recipientKey", recipientKey],
    ),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (prior) {
    const old = await projection(tx, s, prior);
    if (old.status !== "failed" || data(prior).reconciledStatus !== "failed") {
      // Retain every acknowledged key, including a deduplicated request whose
      // HTTP response might be lost. An alias never appears in document history.
      await create(tx, s, SALES_DOCUMENT_DISPATCH_KIND, {
        key: input.idempotencyKey,
        aliasOf: prior.id,
        recipient: input.recipient,
        sha256: input.sha256,
      });
      return old;
    }
  }
  const mailbox = await salesMailbox(tx, s);
  if (!mailbox) throw new DomainError("EMAIL_NOT_CONNECTED", 409);
  const mail = await queueEmail(
    tx,
    s,
    {
      to: [input.recipient],
      ...mailCopy(kind, output.reference, output.language),
      moduleId: "sales",
      connectionId: mailbox.id,
    },
    { sourceAttachment: { kind, id, sha256: output.sha256 } },
  );
  const intent = await create(tx, s, SALES_DOCUMENT_DISPATCH_KIND, {
    key: input.idempotencyKey,
    documentKind: kind,
    documentId: id,
    recipient: input.recipient,
    recipientKey,
    sha256: output.sha256,
    resultRef: mail.id,
  });
  await audit(tx, s, "sales.document.dispatch_planned", intent.id, {
    documentKind: kind,
    documentId: id,
    resultRef: mail.id,
  });
  return view(intent, mail);
}

export async function reconcileSalesOutputSend(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
  sendId: string,
): Promise<SalesOutputSend> {
  await readSalesDocumentOutput(tx, s, kind, id);
  const found = await intentForKey(tx, s, sendId);
  const intent = found?.original;
  if (
    !intent ||
    data(intent).documentKind !== kind ||
    data(intent).documentId !== id
  )
    throw new DomainError("NOT_FOUND", 404);
  const checked = await projection(tx, s, intent);
  const reconciledAt = new Date().toISOString();
  await update(tx, s, intent, {
    ...data(intent),
    reconciledAt,
    reconciledStatus: checked.status,
  });
  await audit(tx, s, "sales.document.dispatch_checked", intent.id, {
    resultRef: checked.resultRef,
    status: checked.status,
  });
  return { ...checked, reconciledAt };
}

export const resolveSalesEmailAttachment: EmailSourceAttachmentResolver =
  async (tx, actor, source) => {
    const s = moduleScope(actor, "sales");
    authorize(s, READ);
    authorize(s, WRITE);
    await requireModule(tx, s);
    const kind = salesOutputKind.safeParse(source.kind);
    if (!kind.success) throw new DomainError("NOT_FOUND", 404);
    return readSalesDocumentOutput(tx, s, kind.data, source.id);
  };
