import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  cleanFileName,
  fileBytesMatchType,
  maxFileBytes,
} from "../files/files.ts";
import { registeredEmailSourceAttachment } from "../modules/contributions.ts";
import { DomainError } from "../shared.ts";
import { actorScope } from "../tenancy/member-scope.ts";
import type { EmailAttachment } from "./transport.ts";

const emailSourceAttachment = z.strictObject({
  kind: z.string().regex(/^[a-z][a-z0-9._-]{0,40}$/u),
  id: z.uuid(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  automation: z
    .strictObject({
      ruleId: z.uuid(),
      workflowRunId: z.uuid().optional(),
      revision: z.int().positive(),
      recipient: z.email(),
      deliveryId: z.uuid().optional(),
      orderId: z.uuid().optional(),
    })
    .optional(),
});

export type EmailSourceAttachment = z.input<typeof emailSourceAttachment>;
export const retainedEmailSourceAttachment = emailSourceAttachment.extend({
  actorId: z.string().min(1).max(200),
});

/** Runs in the worker's project transaction and must check current source rights. */
export type EmailSourceAttachmentResolver = (
  tx: DbTx,
  actor: Scope,
  source: EmailSourceAttachment,
) => Promise<{
  filename: string;
  bytes: Uint8Array;
  contentType?: EmailAttachment["contentType"];
}>;

export async function resolveEmailSourceAttachment(
  tx: DbTx,
  scope: Scope,
  moduleId: string,
  raw: unknown,
): Promise<EmailAttachment> {
  const retained = retainedEmailSourceAttachment.safeParse(raw);
  if (!retained.success)
    throw new DomainError("EMAIL_SOURCE_ATTACHMENT_INVALID", 409);
  const resolver = registeredEmailSourceAttachment(moduleId);
  if (!resolver)
    throw new DomainError("EMAIL_SOURCE_ATTACHMENT_UNAVAILABLE", 409);
  const { actorId, ...source } = retained.data;
  const actor = await actorScope(scope.workspaceId, scope.projectId, actorId);
  if (!actor) throw new DomainError("EMAIL_SOURCE_ACTOR_UNAVAILABLE", 404);

  const {
    filename: rawFilename,
    bytes,
    contentType = "application/pdf",
  } = await resolver(tx, actor, source);
  const filename = cleanFileName(rawFilename, contentType);
  if (
    !filename ||
    bytes.byteLength > maxFileBytes() ||
    !fileBytesMatchType(contentType, bytes)
  )
    throw new DomainError("EMAIL_SOURCE_ATTACHMENT_INVALID", 409);
  const content = Buffer.from(bytes);
  if (createHash("sha256").update(content).digest("hex") !== source.sha256)
    throw new DomainError("EMAIL_SOURCE_ATTACHMENT_CHANGED", 409);
  return { filename, content, contentType };
}
