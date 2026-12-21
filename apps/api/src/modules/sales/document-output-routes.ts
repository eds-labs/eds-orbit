import { z } from "zod";
import {
  salesOutputParams,
  salesOutputPdfQuery,
  salesOutputReconcileParams,
  salesOutputSendInput,
  salesOutputSendView,
  salesOutputSendPreviewInput,
  salesOutputSendPreviewView,
  salesOutputView,
} from "../../../../../packages/schemas/src/sales-document-output.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { DomainError } from "../../shared.ts";
import {
  planSalesOutputSend,
  previewSalesOutputSend,
  readSalesOutput,
  reconcileSalesOutputSend,
} from "./document-dispatch.ts";
import { readSalesDocumentOutput } from "./document-output.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...contract } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return contract;
}

export const documentOutputRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/sales/output/:kind/:id";
  const params = schema(salesOutputParams, "input");
  app.get(
    base,
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: { params, response: { 200: schema(salesOutputView, "output") } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => {
          const { kind, id } = salesOutputParams.parse(req.params);
          return readSalesOutput(tx, s, kind, id);
        },
        { readOnly: true },
      );
    },
  );
  app.get(
    base + "/pdf",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params,
        querystring: schema(salesOutputPdfQuery, "input"),
        produces: ["application/pdf"],
        response: { 200: { type: "string", format: "binary" } },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const file = await inModule(
        auth,
        req,
        READ,
        async (tx, s) => {
          const { kind, id } = salesOutputParams.parse(req.params);
          const { sha256, disposition } = salesOutputPdfQuery.parse(req.query);
          const output = await readSalesDocumentOutput(tx, s, kind, id);
          if (sha256 !== undefined && output.sha256 !== sha256)
            throw new DomainError("SALES_DOCUMENT_OUTPUT_CHANGED", 409);
          return {
            disposition: disposition ?? "inline",
            filename: output.filename,
            sha256: output.sha256,
            base64: output.bytes.toString("base64"),
          };
        },
        { readOnly: true },
      ) as {
        disposition: "inline" | "attachment";
        filename: string;
        sha256: string;
        base64: string;
      };
      return reply
        .header("X-Content-Type-Options", "nosniff")
        .header("ETag", `"${file.sha256}"`)
        .header(
          "Content-Disposition",
          contentDisposition(file.disposition, file.filename),
        )
        .type("application/pdf")
        .send(Buffer.from(file.base64, "base64"));
    },
  );
  app.post(
    base + "/sends/preview",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params,
        body: schema(salesOutputSendPreviewInput, "input"),
        response: { 200: schema(salesOutputSendPreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s) => {
        const { kind, id } = salesOutputParams.parse(req.params);
        return previewSalesOutputSend(tx, s, kind, id, salesOutputSendPreviewInput.parse(req.body));
      }, { readOnly: true });
    },
  );
  app.post(
    base + "/sends",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params,
        body: schema(salesOutputSendInput, "input"),
        response: { 200: schema(salesOutputSendView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s) => {
        const { kind, id } = salesOutputParams.parse(req.params);
        return planSalesOutputSend(
          tx,
          s,
          kind,
          id,
          salesOutputSendInput.parse(req.body),
        );
      });
    },
  );
  app.post(
    base + "/sends/:sendId/reconcile",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: schema(salesOutputReconcileParams, "input"),
        response: { 200: schema(salesOutputSendView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s) => {
        const { kind, id, sendId } = salesOutputReconcileParams.parse(
          req.params,
        );
        return reconcileSalesOutputSend(tx, s, kind, id, sendId);
      });
    },
  );
};
