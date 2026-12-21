import { z } from "zod";
import { salesOutputKind, salesOutputSendPreviewInput } from "./sales-document-output.ts";

export const salesEmailLanguage = z.enum(["de", "en"]);
export const salesEmailTemplateVariable = /\{\{(reference|recipient)\}\}/gu;
const validationSample = (value: string) => value.replace(salesEmailTemplateVariable, "sample");

export const salesEmailTemplate = z.strictObject({
  kind: salesOutputKind,
  language: salesEmailLanguage,
  subject: z.string().max(200).refine((value) =>
    salesOutputSendPreviewInput.shape.subject.safeParse(validationSample(value)).success,
  "Use one plain-text subject line and only supported variables"),
  text: z.string().max(20_000).refine((value) =>
    salesOutputSendPreviewInput.shape.text.safeParse(validationSample(value)).success,
  "Use plain text and only supported variables"),
});

export const salesEmailTemplateList = z.array(salesEmailTemplate)
  .max(8)
  .refine((items) => new Set(items.map(({ kind, language }) => `${kind}:${language}`)).size === items.length);

const version = z.int().positive().max(2_147_483_646);
export const salesEmailTemplateSettings = z.strictObject({
  version,
  templates: salesEmailTemplateList,
});

export const salesEmailTemplateWrite = z.strictObject({
  expectedVersion: version,
  templates: salesEmailTemplateList,
});

export type SalesEmailTemplate = z.output<typeof salesEmailTemplate>;
export type SalesEmailTemplateSettings = z.output<typeof salesEmailTemplateSettings>;
