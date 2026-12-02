import { z } from "zod";
import {
  languageCode,
  MAX_CONTENT_LANGUAGES,
} from "../../../../../packages/schemas/src/project-settings.ts";

export const mediaOwnerKind = z.enum([
  "articles",
  "categories",
  "manufacturers",
  "brands",
  "variant-groups",
]);
export const mediaKind = z.enum(["image", "document", "video"]);
export const imageMediaRoles = [
  "product",
  "detail",
  "packaging",
  "application",
  "technical_drawing",
  "dimension_drawing",
  "logo",
  "other_image",
] as const;
export const documentMediaRoles = [
  "datasheet",
  "manual",
  "installation",
  "safety_datasheet",
  "certificate",
  "conformity",
  "warranty",
  "maintenance",
  "catalog",
  "spare_parts",
  "other_document",
] as const;
export const mediaDocumentRole = z.enum(documentMediaRoles);
export const mediaRole = z.enum([
  ...imageMediaRoles,
  ...documentMediaRoles,
  "product_video",
]);
const uuid = z.uuid();
const version = z.int().positive().max(2147483647);
const numberQuery = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(version);
const date = z.iso.date();
const dateTime = z.iso.datetime();
const inlineText = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]*$/u);
const boundedText = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/u);
const visibility = z.enum(["internal", "external"]);
const releaseScope = z.literal("public");

export const mediaOwnerParams = z.strictObject({
  projectId: uuid,
  ownerKind: mediaOwnerKind,
  id: uuid,
});
export const mediaAssignmentParams = mediaOwnerParams.extend({
  assignmentId: uuid,
});
export const mediaVersionParams = mediaAssignmentParams.extend({
  versionId: uuid,
});

export const metadataRow = z
  .strictObject({
    locale: languageCode,
    title: inlineText(500).nullish(),
    alt: inlineText(500).nullish(),
    description: boundedText(2000).nullish(),
    decorative: z.boolean().optional(),
  })
  .refine(
    ({ decorative, alt }) => !(decorative && alt != null && alt !== ""),
    "Decorative images may not also have alt text",
  )
  .refine(
    ({ alt, decorative }) => alt !== "" || decorative === true,
    "Choose decorative for deliberately empty alt text",
  );

const metadata = z
  .array(metadataRow)
  .max(MAX_CONTENT_LANGUAGES)
  .refine(
    (rows) => new Set(rows.map(({ locale }) => locale)).size === rows.length,
    "Send each language once",
  );
const assetAssignment = {
  role: mediaRole.optional(),
  metadata: metadata.optional(),
};
export const attachMediaInput = z.union([
  z.strictObject({ ...assetAssignment, assetId: uuid }),
  z.strictObject({ ...assetAssignment, externalUrl: z.string().max(500) }),
]);
export const patchMediaInput = z
  .strictObject({
    ...assetAssignment,
    version,
    main: z.boolean().optional(),
    visibility: visibility.optional(),
    posterAssetId: uuid.nullable().optional(),
  })
  .refine(
    (input) => Object.keys(input).length > 1,
    "Supply at least one editable field",
  );
export const detachMediaQuery = z.strictObject({ version: numberQuery });
export const orderMediaInput = z.strictObject({
  items: z
    .array(z.strictObject({ id: uuid, version }))
    .max(250)
    .refine(
      (items) => new Set(items.map(({ id }) => id)).size === items.length,
      "Supply each assignment once",
    ),
});
const versionUploadFields = {
  title: inlineText(500).trim().min(1).optional(),
  language: languageCode.optional(),
  versionLabel: inlineText(120).trim().min(1).optional(),
  issuedOn: date.optional(),
  validFrom: date.optional(),
  validUntil: date.optional(),
  issuer: inlineText(500).trim().min(1).optional(),
  changeNote: boundedText(2000).optional(),
};
const datesAreValid = ({
  validFrom,
  validUntil,
}: {
  validFrom?: string;
  validUntil?: string;
}) => !validFrom || !validUntil || validFrom <= validUntil;
export const mediaVersionUploadQuery = z
  .strictObject({
    ...versionUploadFields,
    version: numberQuery,
  })
  .refine(datesAreValid, "Invalid validity interval");
export const mediaUploadQuery = z
  .strictObject({
    ...versionUploadFields,
    kind: mediaKind,
    role: mediaRole.optional(),
  })
  .refine(datesAreValid, "Invalid validity interval");
export const restoreMediaInput = z.strictObject({ version, versionId: uuid });
export const releaseMediaInput = restoreMediaInput.extend({
  scope: releaseScope,
  confirmed: z.literal(true),
});
export const revokeMediaInput = z.strictObject({
  version,
  releaseId: uuid,
  confirmed: z.literal(true),
});

const file = z.strictObject({
  id: uuid,
  name: z.string().nullable(),
  mime: z.string(),
  size: z.int().nonnegative(),
  sha256: z.string(),
});
export const mediaVersionView = z.strictObject({
  id: uuid,
  number: version,
  label: z.string(),
  title: z.string().nullable(),
  language: languageCode.nullable(),
  file: file.nullable(),
  externalUrl: z.string().nullable(),
  issuedOn: date.nullable(),
  validFrom: date.nullable(),
  validUntil: date.nullable(),
  issuer: z.string().nullable(),
  changeNote: z.string().nullable(),
  predecessorId: uuid.nullable(),
  createdAt: dateTime,
  createdBy: z.string(),
  generated: z.boolean(),
  distributionSafe: z.boolean(),
});
export const mediaReleaseView = z.strictObject({
  id: uuid,
  versionId: uuid,
  scope: releaseScope,
  releasedAt: dateTime,
});
export const mediaAssignmentView = z.strictObject({
  id: uuid,
  assetId: uuid,
  kind: mediaKind,
  role: mediaRole,
  sortOrder: z.int().nonnegative(),
  main: z.boolean(),
  visibility,
  metadata,
  version,
  currentVersion: mediaVersionView,
  release: mediaReleaseView.nullable(),
  poster: z.strictObject({ assetId: uuid, versionId: uuid }).nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export const mediaListView = z.strictObject({
  items: z.array(mediaAssignmentView),
  filesAvailable: z.boolean(),
});
export const mediaVersionsView = z.strictObject({
  items: z.array(mediaVersionView),
});
export const mediaLibraryView = z.strictObject({
  items: z.array(
    z.strictObject({
      id: uuid,
      kind: mediaKind,
      role: mediaRole,
      currentVersion: mediaVersionView,
    }),
  ),
});
export const detachedMediaView = z.strictObject({
  id: uuid,
  detached: z.literal(true),
});

export type MediaOwner = { kind: z.infer<typeof mediaOwnerKind>; id: string };
export type MediaKind = z.infer<typeof mediaKind>;
export type MediaRole = z.infer<typeof mediaRole>;
export type MediaVersionView = z.infer<typeof mediaVersionView>;
export type MediaAssignmentView = z.infer<typeof mediaAssignmentView>;
