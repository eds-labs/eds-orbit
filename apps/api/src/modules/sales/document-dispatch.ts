import { createHmac } from "node:crypto";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { MailSettings } from "../../../../../packages/schemas/src/erp-document-output.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOutputKind,
  type SalesOutput,
  type SalesOutputKind,
  type SalesOutputSend,
  type SalesOutputSendInput,
  type SalesOutputSendPreview,
  type SalesOutputSendPreviewInput,
} from "../../../../../packages/schemas/src/sales-document-output.ts";
import { connectionVerified } from "../../platform/connections/connections.ts";
import {
  emailEnabled,
  emailMailboxes,
} from "../../platform/email/connection.ts";
import { mailboxOwner } from "../../platform/email/ownership.ts";
import { EMAIL_KIND, queueEmail } from "../../platform/email/send.ts";
import type { EmailSourceAttachment, EmailSourceAttachmentResolver } from "../../platform/email/source-attachment.ts";
import {
  audit, canonical, constantEqual, create, data, entity, hash, update,
} from "../../platform/shared.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { approvedOutputRule } from "../erp-workflows/output/rules.ts";
import { downloadXRechnung } from "./xrechnung.ts";
import { readSalesDocumentOutput } from "./document-output.ts";
import { requireModule } from "./gate.ts";
import { suggestSalesOutputRecipient } from "./document-recipient.ts";
import { readSalesEmailTemplate } from "./document-email-templates.ts";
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
    senderId: asString(m.connectionId),
    senderAddress: asString(d.senderAddress),
    subject: asString(m.subject),
    documentSha256: asString(d.sha256),
    actorId: asString(d.actorId),
    filename: asString(d.filename),
    templateVersion: asString(d.templateVersion),
    ...(typeof d.revision === "number" || d.revision === null
      ? { revision: d.revision } : {}),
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

async function salesMailboxes(tx: DbTx, s: Scope) {
  if (!emailEnabled()) return [];
  return (await emailMailboxes(tx, s)).flatMap((row) => {
    const d = data(row);
    const owner = mailboxOwner(d);
    const address = asString(d.fromAddress);
    if (!connectionVerified(d.status) || (owner && owner !== "sales") || !address)
      return [];
    return [{
      sender: { id: row.id, address, label: asString(d.fromName) },
      version: row.updatedAt.toISOString(),
    }];
  });
}

export async function listSalesDocumentSenders(tx: DbTx, s: Scope) {
  return (await salesMailboxes(tx, s)).map(({ sender }) => sender);
}

type Mailbox = Awaited<ReturnType<typeof salesMailboxes>>[number];

function mailCopy(kind: SalesOutputKind, reference: string, language: string) {
  const german = language.split("-")[0]?.toLowerCase() === "de";
  const headline = documentTitles[kind][german ? 0 : 1];
  const subject = `${headline} ${reference}`
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/[<>{}]/gu, " ")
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
  const allowed = can(s, WRITE);
  const mailboxes = allowed ? await salesMailboxes(tx, s) : [];
  const canSend = mailboxes.length > 0;
  const recipient = canSend ? await suggestSalesOutputRecipient(tx, s, kind, id) : undefined;
  const copy = canSend ? await composerCopy(tx, s, kind, document) : mailCopy(kind, document.reference, document.language);
  return {
    document,
    canSend,
    composer: {
      senders: mailboxes.map(({ sender }) => sender),
      recipient,
      ...copy,
      ...(!canSend && {
        unavailableReason: !allowed ? "FORBIDDEN" : !emailEnabled() ? "EMAIL_NOT_ENABLED" : "EMAIL_NOT_CONNECTED",
      }),
    },
    sends: intents.map((intent) =>
      view(intent, byId.get(String(data(intent).resultRef)) ?? null),
    ),
  };
}

type Automation = NonNullable<EmailSourceAttachment["automation"]>;
type WorkflowMail = { settings: MailSettings; automation: Automation; xmlSha?: string };

export async function prepareWorkflowDocumentMail(
  tx: DbTx, s: Scope, kind: Exclude<SalesOutputKind, "offer">, id: string, settings: MailSettings,
) {
  const { bytes: _bytes, ...document } = await readSalesDocumentOutput(tx, s, kind, id);
  const recipient = await suggestSalesOutputRecipient(tx, s, kind, id, true);
  if (!recipient || (settings.recipient && settings.recipient.toLowerCase() !== recipient.toLowerCase())) {
    throw new DomainError("ERP_OUTPUT_MAIL_RECIPIENT_REQUIRED", 409);
  }
  const copy = await composerCopy(tx, s, kind, document, settings);
  const xmlSha = settings.attachment === "pdf_and_xrechnung" ?
    (await downloadXRechnung(tx, s, { id, kind: "invoice", documentId: id })).sha256 : undefined;
  return {
    payload: { senderId: settings.senderId, recipient, subject: copy.subject, text: copy.text, sha256: document.sha256 },
    xmlSha,
  };
}

function documentScope(s: Scope, kind: SalesOutputKind, id: string) {
  return [s.workspaceId, s.projectId, s.userId, kind, id];
}

function normalized(input: SalesOutputSendPreviewInput) {
  return {
    senderId: input.senderId,
    recipient: input.recipient,
    subject: input.subject,
    text: input.text,
    sha256: input.sha256,
    sendAgain: input.sendAgain === true,
  };
}

function payloadDigest(input: SalesOutputSendPreviewInput, workflow?: WorkflowMail) {
  return hash(workflow ? { ...normalized(input), xmlSha: workflow.xmlSha ?? null } : normalized(input));
}

async function composerCopy(
  tx: DbTx, s: Scope, kind: SalesOutputKind, document: SalesOutput["document"], settings?: MailSettings,
) {
  const language = settings && settings.language !== "document" ? settings.language : document.language;
  const saved = settings?.template !== "standard" ? await readSalesEmailTemplate(
    tx, s, kind, language, document.reference, document.recipient,
  ) : undefined;
  const fallback = mailCopy(kind, document.reference, language);
  return {
    subject: saved?.subject ?? fallback.subject,
    text: saved?.text ?? fallback.text,
    templateVersion: saved?.version ?? "system-1",
  };
}

function approval(s: Scope, kind: SalesOutputKind, id: string, document: SalesOutput["document"],
  input: SalesOutputSendPreviewInput, mailbox: Mailbox, templateVersion: string, resendAfter: string | null, workflow?: WorkflowMail) {
  return createHmac("sha256", loadConfig().AUTH_SECRET)
    .update(canonical([
      "sales-document-composer.v1", documentScope(s, kind, id), document, payloadDigest(input, workflow),
      mailbox.sender, mailbox.version, templateVersion, resendAfter,
      ...(workflow ? [workflow.automation] : []),
    ]))
    .digest("hex");
}

function priorIntent(tx: DbTx, s: Scope, kind: SalesOutputKind, id: string,
  recipient: string, sha256: string) {
  return tx.entity.findFirst({
    where: whereIntent(s, ["documentKind", kind], ["documentId", id],
      ["recipientKey", recipient.toLowerCase()], ["sha256", sha256]),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

async function resendAnchor(tx: DbTx, s: Scope, prior: Intent & { id: string } | null) {
  const view = prior ? await projection(tx, s, prior) : null;
  if (!prior || (view?.status !== "sent" && view?.status !== "test"))
    throw new DomainError("SALES_DISPATCH_RESEND_UNAVAILABLE", 409);
  return prior.id;
}

async function mailboxFor(tx: DbTx, s: Scope, senderId?: string): Promise<Mailbox> {
  const allowed = await salesMailboxes(tx, s);
  const match = senderId ? allowed.find(({ sender }) => sender.id === senderId) : allowed[0];
  if (!match) throw new DomainError(senderId && allowed.length ? "EMAIL_SENDER_UNAVAILABLE" : "EMAIL_NOT_CONNECTED", 409);
  return match;
}

export async function previewSalesOutputSend(
  tx: DbTx, s: Scope, kind: SalesOutputKind, id: string, input: SalesOutputSendPreviewInput, workflow?: WorkflowMail,
): Promise<SalesOutputSendPreview> {
  const { bytes: _bytes, ...document } = await readSalesDocumentOutput(tx, s, kind, id);
  if (document.sha256 !== input.sha256)
    throw new DomainError("SALES_OUTPUT_CHANGED", 409);
  const mailbox = await mailboxFor(tx, s, input.senderId);
  const anchor = input.sendAgain
    ? await resendAnchor(tx, s, await priorIntent(tx, s, kind, id, input.recipient, input.sha256))
    : null;
  const { templateVersion } = await composerCopy(tx, s, kind, document, workflow?.settings);
  return {
    ...normalized(input),
    document,
    sender: mailbox.sender,
    templateVersion,
    approvalHash: approval(s, kind, id, document, input, mailbox, templateVersion, anchor, workflow),
  };
}

export async function planSalesOutputSend(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  id: string,
  input: SalesOutputSendInput,
  workflow?: WorkflowMail,
): Promise<SalesOutputSend> {
  const { bytes: _bytes, ...output } = await readSalesDocumentOutput(tx, s, kind, id);
  const modern = "senderId" in input ? input : undefined;
  const payload = modern ? payloadDigest(modern, workflow) : undefined;
  const previous = await intentForKey(tx, s, input.idempotencyKey);
  if (previous) {
    const source = data(previous.original);
    const requested = data(previous.request);
    if (
      source.documentKind !== kind ||
      source.documentId !== id ||
      requested.recipient !== input.recipient ||
      requested.sha256 !== input.sha256 ||
      requested.payloadDigest !== payload ||
      requested.approvalHash !== modern?.approvalHash ||
      (modern && requested.actorId !== s.userId)
    ) {
      throw new DomainError("SALES_DISPATCH_REQUEST_CONFLICT", 409);
    }
    return projection(tx, s, previous.original);
  }
  if (output.sha256 !== input.sha256)
    throw new DomainError("SALES_OUTPUT_CHANGED", 409);

  // The project's writer lock serializes lookup of the latest attempt and enqueue.
  const prior = await priorIntent(tx, s, kind, id, input.recipient, input.sha256);
  if (workflow && !prior && await tx.entity.findFirst({
    where: whereIntent(s, ["documentKind", kind], ["documentId", id]),
    select: { id: true },
  })) throw new DomainError("SALES_DISPATCH_ALREADY_ACTIVE", 409);
  let reviewed: { mailbox: Mailbox; templateVersion: string } | undefined;
  if (modern) {
    const mailbox = await mailboxFor(tx, s, modern.senderId);
    const { templateVersion } = await composerCopy(tx, s, kind, output, workflow?.settings);
    const anchor = modern.sendAgain ? await resendAnchor(tx, s, prior) : null;
    const expected = approval(s, kind, id, output, modern, mailbox, templateVersion, anchor, workflow);
    if (!constantEqual(expected, modern.approvalHash))
      throw new DomainError("SALES_DISPATCH_REVIEW_CHANGED", 409);
    if (modern.sendAgain && await tx.entity.findFirst({
      where: whereIntent(s, ["documentKind", kind], ["documentId", id], ["approvalHash", expected]),
      select: { id: true },
    }))
      throw new DomainError("SALES_DISPATCH_REVIEW_CHANGED", 409);
    reviewed = { mailbox, templateVersion };
  }

  if (prior && !modern?.sendAgain) {
    const old = await projection(tx, s, prior);
    if (workflow || old.status !== "failed" || data(prior).reconciledStatus !== "failed") {
      if (modern && data(prior).payloadDigest !== payload)
        throw new DomainError("SALES_DISPATCH_ALREADY_ACTIVE", 409);
      // A retry under a newly generated key must still resolve to the original.
      await create(tx, s, SALES_DOCUMENT_DISPATCH_KIND, {
        key: input.idempotencyKey,
        aliasOf: prior.id,
        recipient: input.recipient,
        sha256: input.sha256,
        actorId: s.userId,
        ...(modern && { payloadDigest: payload, approvalHash: modern.approvalHash }),
      });
      return old;
    }
  }

  const sender = (reviewed?.mailbox ?? await mailboxFor(tx, s)).sender;
  const copy = modern
    ? { subject: modern.subject, text: modern.text }
    : mailCopy(kind, output.reference, output.language);
  const mail = await queueEmail(
    tx,
    s,
    { to: [input.recipient], ...copy, moduleId: "sales", connectionId: sender.id },
    {
      sourceAttachment: { kind, id, sha256: output.sha256, ...(workflow && { automation: workflow.automation }) },
      ...(workflow?.xmlSha && { additionalSourceAttachment: {
        kind: "invoice.xrechnung", id, sha256: workflow.xmlSha, automation: workflow.automation,
      } }),
      expectedFrom: { address: sender.address, ...(sender.label && { name: sender.label }) },
    },
  );
  const intent = await create(tx, s, SALES_DOCUMENT_DISPATCH_KIND, {
    key: input.idempotencyKey,
    documentKind: kind,
    documentId: id,
    recipient: input.recipient,
    recipientKey: input.recipient.toLowerCase(),
    sha256: output.sha256,
    resultRef: mail.id,
    actorId: s.userId,
    senderAddress: sender.address,
    filename: output.filename,
    revision: output.revision,
    ...(modern && { payloadDigest: payload, approvalHash: modern.approvalHash, templateVersion: reviewed?.templateVersion }),
    ...(workflow?.automation.workflowRunId && { workflowRunId: workflow.automation.workflowRunId }),
  });
  await audit(tx, s, "sales.document.dispatch_planned", intent.id, {
    documentKind: kind,
    documentId: id,
    resultRef: mail.id,
    ...(workflow && { ruleId: workflow.automation.ruleId, ruleRevision: workflow.automation.revision }),
  });
  return view(intent, mail);
}

export async function findSalesOutputSend(
  tx: DbTx, s: Scope, kind: SalesOutputKind, id: string, sendId: string,
) {
  const found = await intentForKey(tx, s, sendId);
  const intent = found?.original;
  if (!intent) return null;
  if (data(intent).documentKind !== kind || data(intent).documentId !== id)
    throw new DomainError("SALES_DISPATCH_REQUEST_CONFLICT", 409);
  return projection(tx, s, intent);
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
    const isXml = source.kind === "invoice.xrechnung";
    const kind = salesOutputKind.safeParse(isXml ? "invoice" : source.kind);
    if (!kind.success) throw new DomainError("NOT_FOUND", 404);
    if (source.automation) {
      const automation = source.automation;
      const rule = await approvedOutputRule(tx, s, automation.ruleId, `email_${kind.data}`, automation);
      if (rule.revision !== automation.revision || rule.actor.userId !== s.userId || !("mail" in rule.rule))
        throw new DomainError("ERP_OUTPUT_RULE_CHANGED", 409);
      const recipient = await suggestSalesOutputRecipient(tx, s, kind.data, source.id, true);
      if (recipient?.toLowerCase() !== automation.recipient.toLowerCase())
        throw new DomainError("ERP_OUTPUT_MAIL_RECIPIENT_REQUIRED", 409);
    }
    if (isXml) {
      if (!source.automation) throw new DomainError("NOT_FOUND", 404);
      const artifact = await downloadXRechnung(tx, s, { id: source.id, documentId: source.id, kind: "invoice" });
      return { filename: artifact.filename, bytes: Buffer.from(artifact.xml, "utf8"), contentType: "application/xml" };
    }
    return readSalesDocumentOutput(tx, s, kind.data, source.id);
  };
