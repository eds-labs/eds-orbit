import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { READ as FINANCE_READ } from "./permissions.ts";
import { DomainError } from "../../shared.ts";
/** A narrow registry adapter: callers receive a pinned reference, never file bytes. */
export async function releasedDocumentReference(
  tx: DbTx,
  s: Scope,
  id: string,
  number: number,
) {
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const scope = moduleScope(actor, "crm");
  authorize(scope, FINANCE_READ);

  const document = await tx.clientDocument.findFirst({
    where: {
      id,
      projectId: s.projectId,
      OR: [{ readerIds: { isEmpty: true } }, { readerIds: { has: s.userId } }],
    },
  });
  const version =
    document &&
    (await tx.clientDocumentVersion.findFirst({
      where: { projectId: s.projectId, documentId: id, number, released: true },
    }));
  const file =
    version &&
    (await tx.file.findFirst({
      where: { projectId: s.projectId, id: version.fileId, deletedAt: null },
    }));
  if (!version || !file)
    throw new DomainError("RELEASED_DOCUMENT_REQUIRED", 409);
  return { documentId: id, number, sha256: file.sha256 };
}
