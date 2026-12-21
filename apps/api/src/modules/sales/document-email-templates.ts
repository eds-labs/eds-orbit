import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { type SalesOutputKind, salesOutputSendPreviewInput } from "../../../../../packages/schemas/src/sales-document-output.ts";
import {
  salesEmailTemplateList,
  salesEmailTemplateSettings,
  salesEmailTemplateVariable,
  salesEmailTemplateWrite,
} from "../../../../../packages/schemas/src/sales-email-templates.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { readModuleSettings, writeModuleSettings } from "../../platform/modules/settings.ts";
import { inModule } from "./http.ts";
import { SETTINGS } from "./permissions.ts";

const settingsSchema = z.looseObject({
  documentEmailTemplates: salesEmailTemplateList.catch([]),
});
const defaults = () => ({ documentEmailTemplates: [] });
const moduleSettings = (tx: DbTx, s: Scope) =>
  readModuleSettings(tx, s, "sales", settingsSchema, defaults);

export async function readSalesEmailTemplate(
  tx: DbTx,
  s: Scope,
  kind: SalesOutputKind,
  language: string,
  reference: string,
  recipient: string,
) {
  const { settings, version } = await moduleSettings(tx, s);
  const primaryLanguage = language.split("-")[0]?.toLowerCase();
  const template = settings.documentEmailTemplates.find(
    (entry) => entry.kind === kind && entry.language === primaryLanguage,
  );
  if (!template) return { version: `system-${version}` };
  const insert = (value: string) => value.replace(/[<>{}\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
  const render = (value: string) => value.replace(
    salesEmailTemplateVariable,
    (_, key: string) => insert(key === "reference" ? reference : recipient),
  );
  const subject = salesOutputSendPreviewInput.shape.subject.safeParse(render(template.subject));
  const text = salesOutputSendPreviewInput.shape.text.safeParse(render(template.text));
  return subject.success && text.success
    ? { subject: subject.data, text: text.data, version: `custom-${version}` }
    : { version: `system-${version}` };
}

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...contract } = z.toJSONSchema(value, { target: "draft-7", io });
  return contract;
}

export const documentEmailTemplateRoutes: RoutesContribution = ({ app, auth }) => {
  const path = "/api/projects/:projectId/finance/sales/document-email-templates";
  const response = { 200: schema(salesEmailTemplateSettings, "output") };
  app.get(path, {
    config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
    schema: { response },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, async (tx, s) => {
      const { settings, version } = await moduleSettings(tx, s);
      return { version, templates: settings.documentEmailTemplates };
    }, { readOnly: true });
  });
  app.put(path, {
    config: { openApiResponse: "declared" },
    schema: { body: schema(salesEmailTemplateWrite, "input"), response },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, async (tx, s) => {
      const { expectedVersion, templates } = salesEmailTemplateWrite.parse(req.body);
      const where = {
        workspaceId_projectId_moduleId: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          moduleId: "sales",
        },
      };
      const existing = await tx.projectModule.findUnique({ where, select: { id: true } });
      const { settings } = await moduleSettings(tx, s);
      const { version } = await writeModuleSettings(
        tx, s, "sales", settingsSchema, { ...settings, documentEmailTemplates: templates }, expectedVersion,
      );
      // inModule already confirmed effective activation. A legacy Finance
      // project may have no explicit Sales row before its first settings save.
      if (!existing) await tx.projectModule.update({ where, data: { enabled: true } });
      return { version, templates };
    });
  });
};
