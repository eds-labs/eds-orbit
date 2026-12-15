import { z } from "zod";
import {
  salesXRechnungArtifact,
  salesXRechnungDocumentParams,
  salesXRechnungExportInput,
  salesXRechnungInvoiceParams,
  salesXRechnungView,
  type SalesXRechnungDocumentParams,
} from "../../../../../packages/schemas/src/sales-xrechnung.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  archiveXRechnung,
  checkXRechnung,
  downloadXRechnung,
  prepareXRechnungExport,
  readXRechnungStatus,
} from "./xrechnung.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...contract } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return contract;
}

export const xrechnungRoutes: RoutesContribution = ({ app, auth }) => {
  const path = "/api/projects/:projectId/finance/sales/invoices/:id/xrechnung";
  const document = path + "/:kind/:documentId";
  const params = schema(salesXRechnungDocumentParams, "input");
  app.get(
    path,
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params: schema(salesXRechnungInvoiceParams, "input"),
        response: { 200: schema(salesXRechnungView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, scope) => {
          const { id } = salesXRechnungInvoiceParams.parse(req.params);
          return readXRechnungStatus(tx, scope, id);
        },
        { readOnly: true },
      );
    },
  );

  app.post(
    document,
    {
      config: { openApiResponse: "declared" },
      schema: {
        params,
        body: schema(salesXRechnungExportInput, "input"),
        response: { 200: schema(salesXRechnungArtifact, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      // Run the local process outside database transactions. The commit rechecks
      // current role, project, pilot configuration and the exact immutable input.
      const { prepared, key } = (await inModule(
        auth,
        req,
        WRITE,
        async (tx, scope) => {
          const key = salesXRechnungDocumentParams.parse(req.params);
          salesXRechnungExportInput.parse(req.body);
          return {
            key,
            prepared: await prepareXRechnungExport(tx, scope, key),
          };
        },
        { readOnly: true },
      )) as {
        key: SalesXRechnungDocumentParams;
        prepared: Awaited<ReturnType<typeof prepareXRechnungExport>>;
      };
      if (prepared.kind === "existing") return prepared.artifact;
      const result = await checkXRechnung(prepared.xml);
      return inModule(auth, req, WRITE, (tx, scope) =>
        archiveXRechnung(tx, scope, key, prepared, result),
      );
    },
  );

  app.get(
    document + "/xml",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params,
        produces: ["application/xml"],
        response: { 200: { type: "string", format: "binary" } },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      const file = (await inModule(
        auth,
        req,
        READ,
        (tx, scope) =>
          downloadXRechnung(
            tx,
            scope,
            salesXRechnungDocumentParams.parse(req.params),
          ),
        { readOnly: true },
      )) as Awaited<ReturnType<typeof downloadXRechnung>>;
      return reply
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("ETag", `"${file.sha256}"`)
        .header(
          "Content-Disposition",
          contentDisposition("attachment", file.filename),
        )
        .type("application/xml; charset=utf-8")
        .send(Buffer.from(file.xml, "utf8"));
    },
  );
};
