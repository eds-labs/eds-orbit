import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { deleteFile, fileRow, storeFile } from "../../platform/files/files.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import { provisionalOfferCompanyKey } from "./offer-company.ts";

const cell = z.string().trim().min(1).max(160);
const contactInput = z
  .object({
    externalKey: cell,
    company: cell,
    counterpartyId: z.uuid(),
    contact: cell,
    email: z.email().max(254).toLowerCase(),
  })
  .strict();

// Validate identities across the entire batch before previewing or writing.
function distinctRecords(rows: unknown) {
  const records = z.array(contactInput).min(1).max(100).parse(rows);
  const companies = new Map<string, (typeof records)[number]>();
  const partnerKeys = new Map<string, string>();
  const contacts = new Map<string, (typeof records)[number]>();
  for (const row of records) {
    const previous = companies.get(row.externalKey);
    const partnerKey = partnerKeys.get(row.counterpartyId);
    if (
      (previous &&
        (previous.company !== row.company ||
          previous.counterpartyId !== row.counterpartyId)) ||
      (partnerKey && partnerKey !== row.externalKey)
    )
      throw new DomainError("CRM_COMPANY_CONFLICT", 409);
    companies.set(row.externalKey, row);
    partnerKeys.set(row.counterpartyId, row.externalKey);
    const identity = JSON.stringify([row.externalKey, row.email]);
    const contact = contacts.get(identity);
    if (contact && contact.contact !== row.contact)
      throw new DomainError("CRM_CONTACT_CONFLICT", 409);
    contacts.set(identity, row);
  }
  return contacts.values();
}

export async function importContacts(tx: DbTx, scope: Scope, raw: unknown) {
  const { csv, confirm } = z
    .object({ csv: z.string().min(1).max(64_000), confirm: z.boolean() })
    .strict()
    .parse(raw);
  let rows: unknown;
  try {
    rows = parse(csv, {
      columns: true,
      bom: true,
      skip_empty_lines: true,
      trim: true,
    });
  } catch {
    throw new DomainError("CRM_CSV_INVALID", 422);
  }
  const records = distinctRecords(rows);
  const ids = { projectId: scope.projectId, workspaceId: scope.workspaceId };
  const items = [];
  for (const record of records) {
    const partner = await tx.financeCounterparty.findFirst({
      where: { projectId: scope.projectId, id: record.counterpartyId },
    });
    if (!partner) throw new DomainError("CRM_COUNTERPARTY_UNKNOWN", 422);
    const matches = await tx.crmCompany.findMany({
      where: {
        ...ids,
        OR: [
          { externalKey: record.externalKey },
          { counterpartyId: partner.id },
        ],
      },
    });
    const existing = matches.find(
      (company) => company.counterpartyId === partner.id,
    );
    const provisional =
      existing?.externalKey === provisionalOfferCompanyKey(partner.id);
    if (
      matches.some((company) => company.counterpartyId !== partner.id) ||
      (existing &&
        !provisional &&
        (existing.externalKey !== record.externalKey ||
          existing.name !== record.company))
    )
      throw new DomainError("CRM_COMPANY_CONFLICT", 409);
    let company = existing ?? null;
    if (confirm && existing && provisional) {
      // Claim the reference in place: offers and published CRM documents keep its ID.
      company = await tx.crmCompany.update({
        where: { id: existing.id },
        data: { externalKey: record.externalKey, name: record.company },
      });
    } else if (confirm && !existing) {
      company = await tx.crmCompany.create({
        data: {
          ...ids,
          id: randomUUID(),
          name: record.company,
          externalKey: record.externalKey,
          counterpartyId: partner.id,
        },
      });
    }
    const contact =
      company &&
      (await tx.crmContact.findFirst({
        where: {
          projectId: scope.projectId,
          companyId: company.id,
          email: record.email,
        },
      }));
    if (contact && contact.name !== record.contact)
      throw new DomainError("CRM_CONTACT_CONFLICT", 409);
    if (confirm && company && !contact) {
      const added = await tx.crmContact.create({
        data: {
          ...ids,
          id: randomUUID(),
          companyId: company.id,
          name: record.contact,
          email: record.email,
        },
      });
      await audit(tx, scope, "crm.contact.imported", added.id, {
        companyId: company.id,
      });
    }
    items.push({
      ...record,
      companyId: company?.id ?? null,
      existingCompany: !!existing,
      existingContact: !!contact,
    });
  }
  return { items };
}

export async function clientRecords(tx: DbTx, scope: Scope) {
  const where = { projectId: scope.projectId };
  const [companies, contacts, documents] = await Promise.all([
    tx.crmCompany.findMany({ where, orderBy: { name: "asc" } }),
    tx.crmContact.findMany({ where, orderBy: { name: "asc" } }),
    tx.clientDocument.findMany({
      where: {
        ...where,
        OR: [
          { readerIds: { isEmpty: true } },
          { readerIds: { has: scope.userId } },
        ],
      },
      orderBy: { title: "asc" },
    }),
  ]);
  const versions = await tx.clientDocumentVersion.findMany({
    where: {
      ...where,
      OR: [
        { released: true },
        {
          documentId: {
            in: documents
              .filter((d) => d.createdBy === scope.userId)
              .map((d) => d.id),
          },
        },
      ],
    },
    orderBy: { number: "desc" },
  });
  const files = await tx.file.findMany({
    where: {
      ...where,
      id: { in: versions.map((v) => v.fileId) },
      deletedAt: null,
    },
    select: { id: true, sha256: true },
  });
  const digests = new Map(files.map((file) => [file.id, file.sha256]));
  return {
    companies,
    contacts,
    documents: documents
      .filter(
        (d) =>
          d.createdBy === scope.userId ||
          versions.some((v) => v.documentId === d.id),
      )
      .map((d) => ({
        ...d,
        manage: d.createdBy === scope.userId,
        versions: versions
          .filter((v) => v.documentId === d.id)
          .map((v) => ({
            number: v.number,
            released: v.released,
            sha256: digests.get(v.fileId),
            href: versionHref(scope.projectId, d.id, v.number),
          })),
      })),
  };
}

export const versionHref = (
  projectId: string,
  documentId: string,
  number: number,
) =>
  `/api/projects/${projectId}/finance/client-documents/${documentId}/versions/${number}/file`;

export async function createClientDocument(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  const { companyId, title } = z
    .object({ companyId: z.uuid(), title: cell })
    .strict()
    .parse(raw);
  if (
    !(await tx.crmCompany.findFirst({
      where: { projectId: scope.projectId, id: companyId },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);
  return tx.clientDocument.create({
    data: {
      id: randomUUID(),
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      createdBy: scope.userId,
      companyId,
      title,
    },
  });
}

export async function ownedDocument(tx: DbTx, scope: Scope, id: string) {
  const doc = await tx.clientDocument.findFirst({
    where: { projectId: scope.projectId, id, createdBy: scope.userId },
  });
  if (!doc) throw new DomainError("NOT_FOUND", 404);
  return doc;
}

export async function appendVersion(
  scope: Scope,
  id: string,
  input: { bytes: Buffer; mime: string; name?: string },
) {
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireFinance(tx, scope);
    await ownedDocument(tx, scope, id);
  });
  const file = await storeFile(scope, { moduleId: "crm", ...input });
  try {
    return await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireFinance(tx, scope);
      await ownedDocument(tx, scope, id);
      const last = await tx.clientDocumentVersion.aggregate({
        where: { projectId: scope.projectId, documentId: id },
        _max: { number: true },
      });
      const number = (last._max.number ?? 0) + 1;
      await tx.clientDocumentVersion.create({
        data: {
          id: randomUUID(),
          projectId: scope.projectId,
          workspaceId: scope.workspaceId,
          documentId: id,
          number,
          fileId: file.id,
        },
      });
      await audit(tx, scope, "client_document.uploaded", id, { number });
      return {
        number,
        sha256: file.sha256,
        released: false,
        href: versionHref(scope.projectId, id, number),
      };
    });
  } catch (error) {
    await deleteFile(scope, file.id);
    throw error;
  }
}

export async function releaseVersion(
  tx: DbTx,
  scope: Scope,
  id: string,
  number: number,
  raw: unknown,
) {
  const { released } = z.object({ released: z.boolean() }).strict().parse(raw);
  await ownedDocument(tx, scope, id);
  const result = await tx.clientDocumentVersion.updateMany({
    where: { projectId: scope.projectId, documentId: id, number },
    data: { released },
  });
  if (!result.count) throw new DomainError("NOT_FOUND", 404);
  await audit(
    tx,
    scope,
    released ? "client_document.released" : "client_document.withdrawn",
    id,
    { number },
  );
  return { released, href: versionHref(scope.projectId, id, number) };
}

export async function versionFile(
  tx: DbTx,
  scope: Scope,
  id: string,
  number: number,
) {
  const doc = await tx.clientDocument.findFirst({
    where: {
      projectId: scope.projectId,
      id,
      OR: [
        { readerIds: { isEmpty: true } },
        { readerIds: { has: scope.userId } },
      ],
    },
  });
  const version =
    doc &&
    (await tx.clientDocumentVersion.findFirst({
      where: {
        projectId: scope.projectId,
        documentId: id,
        number,
        ...(doc.createdBy === scope.userId ? {} : { released: true }),
      },
    }));
  if (!version) throw new DomainError("NOT_FOUND", 404);
  return fileRow(tx, scope, version.fileId);
}
