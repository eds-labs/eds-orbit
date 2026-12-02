import { z } from "zod";
import { mediaAssignmentView } from "./media-schemas.ts";

const id = z.uuid().toLowerCase();
const version = z.string().regex(/^[a-f0-9]{64}$/u);
const sortOrder = z.int().min(0).max(10000);
const link = z.strictObject({
  assignmentId: id,
  definitionId: id,
  optionId: id,
  sortOrder,
  preferredMain: z.boolean(),
});
export const optionImageIdentity = (
  row: Pick<z.infer<typeof link>, "assignmentId" | "definitionId" | "optionId">,
) => [row.assignmentId, row.definitionId, row.optionId].join(":");
const axisPriority = z.array(id).min(1).max(5);
export const variantOptionImageView = z.strictObject({
  version,
  axisPriority,
  items: z.array(link),
});
export const variantOptionImageInput = z.strictObject({
  version,
  axisPriority: axisPriority.optional(),
  items: z
    .array(link.partial({ sortOrder: true, preferredMain: true }))
    .max(2500)
    .refine(
      (rows) => new Set(rows.map(optionImageIdentity)).size === rows.length,
      "Supply each option image once",
    ),
});

const resolution = {
  source: z.enum(["child", "option", "group"]),
  definitionId: id.nullable(),
  optionId: id.nullable(),
  effectiveMain: z.boolean(),
  exclusion: z.enum(["explicit", "replaced"]).nullable(),
  reviewRequired: z.boolean(),
};
const effectiveMediaFields = {
  articleId: id,
  groupId: id.nullable(),
  version,
  replaceGallery: z.boolean(),
  noMain: z.boolean(),
  excludedAssignmentIds: z.array(id),
};
const media = z.strictObject({ ...resolution, media: mediaAssignmentView });
const image = z.strictObject({ ...resolution, image: mediaAssignmentView });
export const effectiveVariantMediaView = z.strictObject({
  ...effectiveMediaFields,
  items: z.array(media),
  excludedItems: z.array(media),
});
export const effectiveVariantImagesView = z.strictObject({
  ...effectiveMediaFields,
  items: z.array(image),
  excludedItems: z.array(image),
});
export const variantMediaExclusionsInput = z.strictObject({
  version,
  excludedAssignmentIds: z
    .array(id)
    .max(250)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Supply each media exclusion once",
    ),
  replaceGallery: z.boolean().optional(),
  noMain: z.boolean().optional(),
});
export type VariantOptionImageInput = z.infer<typeof variantOptionImageInput>;
export type VariantMediaExclusionsInput = z.infer<
  typeof variantMediaExclusionsInput
>;
