import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const url = z
  .string()
  .max(2_048)
  .refine((value) => {
    const parsed = URL.parse(value);
    return Boolean(
      parsed &&
      /^https?:$/.test(parsed.protocol) &&
      !parsed.username &&
      !parsed.password,
    );
  });
export const briefLocale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);
export const contentKind = z.enum(["blog", "landing_page", "refresh"]);
export const editorialStatus = z.enum([
  "backlog",
  "planned",
  "ready",
  "archived",
]);
const source = z.strictObject({
  label: text(160),
  url: url.optional(),
  reference: text(240).optional(),
});
const link = z.strictObject({ label: text(160), url });
const notes = (max: number, entry = 500) => z.array(text(entry)).max(max);

export const briefDocument = z
  .strictObject({
    topic: text(200),
    objective: text(600),
    kind: contentKind,
    locale: briefLocale,
    audience: text(500),
    intent: text(120),
    primaryKeyword: text(200),
    secondaryKeywords: notes(20, 200),
    sources: z.array(source).max(20),
    competitorInsights: notes(15),
    outline: notes(24),
    headings: notes(24, 200),
    seoTitle: text(70),
    metaDescription: text(170),
    internalLinks: z.array(link).max(20),
    questions: notes(20),
    conversionGoal: text(500),
    successCriteria: notes(20),
    clusterId: z.uuid().optional(),
    targetUrl: url.optional(),
  })
  .refine((value) => value.kind !== "refresh" || Boolean(value.targetUrl), {
    path: ["targetUrl"],
  });
export type BriefDocument = z.infer<typeof briefDocument>;

const plannedAt = z.iso.datetime({ offset: true });
const plan = z.strictObject({
  planStatus: editorialStatus,
  plannedAt: plannedAt.nullable().optional(),
});
export const createBriefInput = z.strictObject({
  document: briefDocument,
  planStatus: editorialStatus.default("backlog"),
  plannedAt: plannedAt.optional(),
});
export const reviseBriefInput = z.strictObject({
  expectedVersion: z.int().positive(),
  document: briefDocument,
});
export const planBriefInput = plan;
export const contentQuery = z.strictObject({
  query: z.string().trim().max(160).optional(),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
export const briefListQuery = contentQuery.extend({
  status: editorialStatus.optional(),
  locale: briefLocale.optional(),
});
export const cmsHandoffInput = z
  .strictObject({
    version: z.int().positive(),
    agentId: z.uuid().optional(),
    siteId: z.uuid(),
    entryId: z.uuid().optional(),
    translationOf: z.uuid().optional(),
    mode: z.enum(["draft", "revision", "metadata"]),
    scheduledAt: plannedAt.optional(),
  })
  .refine(
    (value) =>
      value.mode === "draft" ? !value.entryId : Boolean(value.entryId),
    { path: ["entryId"] },
  )
  .refine((value) => value.mode === "draft" || !value.translationOf, {
    path: ["translationOf"],
  })
  .refine(
    (value) =>
      value.mode === "metadata" ? !value.agentId : Boolean(value.agentId),
    { path: ["agentId"] },
  );
export type CmsHandoffInput = z.infer<typeof cmsHandoffInput>;
