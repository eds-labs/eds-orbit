import type { CustomerObjectProvider } from "../../platform/modules/customer-objects.ts";
import { DomainError } from "../../shared.ts";
const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
export const documentProvider: CustomerObjectProvider = {
  kind: "document",
  async resolve(tx, s, companyId, id, grantorId) {
    const v =
      (await tx.clientDocumentVersion.findFirst({
        where: {
          projectId: s.projectId,
          id: id,
          released: true,
        },
      })) ?? missing();
    const d =
      (await tx.clientDocument.findFirst({
        where: {
          projectId: s.projectId,
          id: v.documentId,
          companyId,
          OR: [
            { readerIds: { isEmpty: true } },
            { readerIds: { has: grantorId } },
          ],
        },
      })) ?? missing();
    const f =
      (await tx.file.findFirst({
        where: { projectId: s.projectId, id: v.fileId, deletedAt: null },
      })) ?? missing();
    return {
      kind: "document" as const,
      title: d.title,
      version: v.number,
      fileId: f.id,
      sha256: f.sha256,
    };
  },
  async list(tx, s) {
    const documents = await tx.clientDocument.findMany({
      where: {
        projectId: s.projectId,
        createdBy: s.userId,
        OR: [
          { readerIds: { isEmpty: true } },
          { readerIds: { has: s.userId } },
        ],
      },
      take: 200,
    });
    const versions = await tx.clientDocumentVersion.findMany({
      where: {
        projectId: s.projectId,
        released: true,
        documentId: { in: documents.map((d) => d.id) },
      },
      take: 500,
    });
    return versions.map((v) => ({
      kind: "document",
      id: v.id,
      companyId: documents.find((d) => d.id === v.documentId)!.companyId,
      title: `${documents.find((d) => d.id === v.documentId)!.title} · V${v.number}`,
    }));
  },
  async assertGrantable(tx, s, id) {
    const version = await tx.clientDocumentVersion.findFirst({
      where: { projectId: s.projectId, id },
    });
    if (
      !version ||
      !(await tx.clientDocument.findFirst({
        where: {
          projectId: s.projectId,
          id: version.documentId,
          createdBy: s.userId,
        },
      }))
    )
      throw new DomainError("DOCUMENT_OWNER_REQUIRED", 403);
  },
};
