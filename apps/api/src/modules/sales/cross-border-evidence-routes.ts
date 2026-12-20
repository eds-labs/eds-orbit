import { z } from "zod";
import {
  crossBorderEvidenceInput,
  crossBorderEvidenceResult,
  crossBorderVatInput,
} from "../../../../../packages/schemas/src/sales-cross-border-evidence.ts";
import { readFile } from "../../platform/files/files.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import {
  evidenceFileId,
  planViesCheck,
  recordOfficialEvidence,
  recordViesCheck,
} from "./invoice-cross-border.ts";
import { READ, WRITE } from "./permissions.ts";
import { checkVies } from "./vies.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...contract } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return contract;
}

export const crossBorderEvidenceRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  const base = "/api/projects/:projectId/finance/sales";
  const id = (value: unknown) => z.uuid().parse(value).toLowerCase();
  app.post(
    base + "/deliveries/:id/cross-border-evidence",
    {
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
      bodyLimit: 5_601_024,
      schema: {
        body: schema(crossBorderEvidenceInput, "input"),
        response: { 200: schema(crossBorderEvidenceResult, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, scope, params) =>
        recordOfficialEvidence(tx, scope, id(params.id), req.body),
      );
    },
  );

  app.post(
    base + "/deliveries/:id/vies-check",
    {
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 8, timeWindow: "1 minute" },
      },
      schema: {
        body: schema(crossBorderVatInput, "input"),
        response: { 200: schema(crossBorderEvidenceResult, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { issuerReleaseId } = crossBorderVatInput.parse(req.body);
      // No DB transaction spans the external request. Recheck scope, issuer
      // and current partner VAT record before persisting the evidence.
      const expected = (await inModule(auth, req, WRITE, (tx, scope, params) =>
        planViesCheck(tx, scope, id(params.id), issuerReleaseId),
      )) as Awaited<ReturnType<typeof planViesCheck>>;
      const result = await checkVies(expected.vat, expected.issuerVat);
      return inModule(auth, req, WRITE, (tx, scope, params) =>
        recordViesCheck(
          tx,
          scope,
          id(params.id),
          issuerReleaseId,
          expected,
          result,
        ),
      );
    },
  );

  app.get(
    base + "/cross-border-evidence/:id/file",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: { type: "string", format: "binary" } } },
    },
    async (req, reply) => {
      const file = (await inModule(auth, req, READ, (tx, scope, params) =>
        evidenceFileId(tx, scope, id(params.id)),
      )) as Awaited<ReturnType<typeof evidenceFileId>>;
      const stored = await readFile(file.scope, file.id);
      return reply
        .header("Cache-Control", "private, no-store")
        .header(
          "Content-Disposition",
          contentDisposition("attachment", stored.file.name ?? "evidence.pdf"),
        )
        .type("application/pdf")
        .send(Buffer.from(stored.bytes));
    },
  );
};
