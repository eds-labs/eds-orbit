import { z } from "zod";
import { languageCode } from "../../../../../packages/schemas/src/project-settings.ts";

export const datasheetTemplate = z.literal("standard-v1");
const uuid = z.uuid().toLowerCase();
const version = z.int().positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.iso.datetime();
const fields = z.strictObject({
  language: languageCode,
  template: datasheetTemplate,
  assignmentId: uuid.optional(),
  version: version.optional(),
  attributeIds: z
    .array(uuid)
    .max(100)
    .refine((ids) => ids.length === new Set(ids).size)
    .default([]),
  companyLogoAssignmentId: uuid.optional(),
});
const targetPresent = ({ assignmentId, version }: z.output<typeof fields>) =>
  Boolean(assignmentId) === Boolean(version);

export const datasheetSourceQuery = z.strictObject({ language: languageCode });
export const datasheetPreviewInput = fields.refine(targetPresent, {
  path: ["version"],
});
export const datasheetSaveInput = fields
  .extend({
    previewHash: hash,
    generatedAt: date,
  })
  .refine(targetPresent, { path: ["version"] });
export type DatasheetInput = z.output<typeof datasheetPreviewInput>;

const caption = z.string().nullable();
const versionReference = z.strictObject({
  assignmentId: uuid,
  versionId: uuid,
  sha256: hash,
  releaseId: uuid.optional(),
  source: z.enum(["child", "option", "group"]).optional(),
  ownerId: uuid.optional(),
  definitionId: uuid.nullable().optional(),
  optionId: uuid.nullable().optional(),
});
const image = versionReference.extend({ alt: caption });
const attributeRow = z.strictObject({
  id: uuid,
  label: z.string(),
  value: z.string(),
  valueVersion: version,
  definitionVersion: version.optional(),
  origin: z.enum(["fixed", "own", "group"]).optional(),
  sourceGroupVersion: version.nullable().optional(),
});
export const datasheetSnapshot = z.strictObject({
  articleId: uuid,
  articleVersion: version,
  variant: z
    .strictObject({
      groupId: uuid,
      groupVersion: version,
      mediaRevision: hash,
      groupContentRevisions: z.array(
        z.strictObject({ locale: languageCode, version }),
      ),
      textSources: z.strictObject({
        name: z.string(),
        shortDescription: z.string(),
        technicalDescription: z.string(),
      }),
    })
    .optional(),
  language: languageCode,
  template: datasheetTemplate,
  templateLanguage: languageCode,
  generatedAt: date,
  createdBy: z.string(),
  documentVersion: version,
  companyName: z.string(),
  mainImage: image.nullable(),
  companyLogo: image.nullable(),
  product: z.strictObject({
    name: z.string(),
    sku: z.string(),
    unit: z.string(),
    manufacturer: caption,
    brand: caption,
    manufacturerPartNumber: caption,
    gtin: caption,
    shortDescription: caption,
    technicalDescription: caption,
  }),
  groups: z.array(
    z.strictObject({ id: uuid, name: z.string(), rows: z.array(attributeRow) }),
  ),
  documents: z.array(
    versionReference.extend({
      role: z.string(),
      title: z.string(),
      versionLabel: z.string(),
      language: caption,
    }),
  ),
});
export type DatasheetSnapshot = z.output<typeof datasheetSnapshot>;
export const datasheetPreviewView = z.strictObject({
  snapshot: datasheetSnapshot,
  pdfBase64: z.string(),
  previewHash: hash,
});
export const datasheetSourcesView = z.strictObject({
  snapshot: datasheetSnapshot,
  attributeOptions: z.array(attributeRow.extend({ group: z.string() })),
  logoOptions: z.array(z.strictObject({ id: uuid, label: z.string() })),
});
