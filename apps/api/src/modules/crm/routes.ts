import { withModuleRecovery } from "../../platform/modules/recovery.ts";
import { z } from "zod";
import {
  crmPartnerChangeHistory,
  crmPartnerChangeQuery,
} from "../../../../../packages/schemas/src/crm-partner-history.ts";
import {
  crmPartnerTaxIdentifiers,
  crmPartnerTaxIdentifiersPatch,
} from "../../../../../packages/schemas/src/crm-partner-tax-identifiers.ts";
import {
  readPartnerTaxIdentifiers,
  updatePartnerTaxIdentifiers,
} from "./partner-tax-identifiers.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { readFile } from "../../platform/files/files.ts";
import { contentDisposition } from "../../platform/files/routes.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { DomainError } from "../../shared.ts";
import { inModule } from "./http.ts";
import { requireModule } from "./gate.ts";
import {
  crmPartnerNote,
  crmPartnerNoteCreate,
  crmPartnerNotes,
  crmPartnerNotesQuery,
} from "../../../../../packages/schemas/src/crm-partner-notes.ts";
import {
  PARTNER_AUDIT_READ,
  PARTNER_NOTE_READ,
  PARTNER_NOTE_WRITE,
  PARTNER_TAX_MANAGE,
  READ,
  WRITE,
} from "./permissions.ts";
import {
  createPartnerNote,
  listPartnerNotes,
  redactPartnerNote,
} from "./partner-notes.ts";
import { listPartnerChanges } from "./partner-change-history.ts";
import * as clients from "./client-records.ts";
import * as partners from "./counterparties.ts";
import {
  changePartnerMaster,
  createPartnerMaster,
  listPartnerMaster,
  partnerMasterDetail,
  partnerSort,
} from "./partner-master.ts";
import {
  directoryPreferenceSchema,
  readListPreference,
  writeListPreference,
} from "../../platform/modules/record-list-preference.ts";
const partnerPreference = directoryPreferenceSchema(partnerSort);
const partnerListId = "crm.partner_master";

export const routes: RoutesContribution = ({ app, auth }) => {
  const master = "/api/projects/:projectId/crm/partners";
  app.get(master + "/list-preference", (req) =>
    inModule(
      auth,
      req,
      READ,
      (tx, s) => readListPreference(tx, s, partnerListId, partnerPreference),
      { personal: true },
    ),
  );
  app.put(master + "/list-preference", (req) =>
    inModule(
      auth,
      req,
      READ,
      (tx, s) =>
        writeListPreference(tx, s, partnerListId, partnerPreference, req.body),
      { personal: true },
    ),
  );
  app.post(master, (req) =>
    inModule(auth, req, WRITE, (tx, s) => createPartnerMaster(tx, s, req.body)),
  );
  app.get(master, (req) =>
    inModule(auth, req, READ, (tx, s) => listPartnerMaster(tx, s, req.query)),
  );
  app.get(master + "/:id", (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      partnerMasterDetail(tx, s, z.uuid().parse(p.id)),
    ),
  );
  app.get(
    master + "/:id/changes",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: z.toJSONSchema(crmPartnerChangeQuery, {
          target: "draft-7",
          io: "input",
        }),
        response: {
          200: z.toJSONSchema(crmPartnerChangeHistory, { target: "draft-7" }),
        },
      },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_AUDIT_READ, (tx, s, p) =>
        listPartnerChanges(
          tx,
          s,
          z.uuid().toLowerCase().parse(p.id),
          req.query,
        ),
      );
    },
  );
  const taxPath = master + "/:id/tax-identifiers";
  const taxResponse = {
    200: z.toJSONSchema(crmPartnerTaxIdentifiers, { target: "draft-7" }),
  };
  app.get(
    taxPath,
    {
      config: { openApiResponse: "declared" },
      schema: { response: taxResponse },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_TAX_MANAGE, (tx, scope, p) =>
        readPartnerTaxIdentifiers(
          tx,
          scope,
          z.uuid().toLowerCase().parse(p.id),
        ),
      );
    },
  );
  app.patch(
    taxPath,
    {
      bodyLimit: 1024,
      config: { openApiResponse: "declared" },
      schema: {
        body: z.toJSONSchema(crmPartnerTaxIdentifiersPatch, {
          target: "draft-7",
          io: "input",
        }),
        response: taxResponse,
      },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_TAX_MANAGE, (tx, scope, p) =>
        updatePartnerTaxIdentifiers(
          tx,
          scope,
          z.uuid().toLowerCase().parse(p.id),
          req.body,
        ),
      );
    },
  );
  const notePath = master + "/:id/notes";
  app.get(
    notePath,
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: z.toJSONSchema(crmPartnerNotesQuery, {
          target: "draft-7",
          io: "input",
        }),
        response: {
          200: z.toJSONSchema(crmPartnerNotes, { target: "draft-7" }),
        },
      },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_NOTE_READ, (tx, s, p) =>
        listPartnerNotes(tx, s, z.uuid().toLowerCase().parse(p.id), req.query),
      );
    },
  );
  app.post(
    notePath,
    {
      bodyLimit: 26000,
      config: { openApiResponse: "declared" },
      schema: {
        body: z.toJSONSchema(crmPartnerNoteCreate, {
          target: "draft-7",
          io: "input",
        }),
        response: {
          200: z.toJSONSchema(crmPartnerNote, { target: "draft-7" }),
        },
      },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_NOTE_WRITE, (tx, s, p) =>
        createPartnerNote(tx, s, z.uuid().toLowerCase().parse(p.id), req.body),
      );
    },
  );
  app.post(
    notePath + "/:noteId/redact",
    {
      config: { openApiResponse: "declared" },
      schema: {
        response: {
          200: z.toJSONSchema(crmPartnerNote, { target: "draft-7" }),
        },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PARTNER_NOTE_WRITE, (tx, s, p) =>
        redactPartnerNote(
          tx,
          s,
          z.uuid().toLowerCase().parse(p.id),
          z
            .uuid()
            .toLowerCase()
            .parse((req.params as { noteId: string }).noteId),
        ),
      );
    },
  );
  app.patch(master + "/:id", (req) =>
    inModule(auth, req, WRITE, (tx, s, p) =>
      changePartnerMaster(tx, s, z.uuid().parse(p.id), req.body),
    ),
  );

  for (const b of [
    "/api/projects/:projectId/finance",
    "/api/projects/:projectId/crm",
  ]) {
    const id = (p: { id?: string }) => z.uuid().parse(p.id);
    app.get(b + "/clients", (req) =>
      inModule(auth, req, READ, clients.clientRecords),
    );
    app.post(b + "/clients/import", (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        clients.importContacts(tx, s, req.body),
      ),
    );
    app.post(b + "/client-documents", (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        clients.createClientDocument(tx, s, req.body),
      ),
    );
    app.put(b + "/client-documents/:id/versions/:number/release", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        clients.releaseVersion(
          tx,
          s,
          id(p),
          z.coerce.number().int().positive().parse(p.number),
          req.body,
        ),
      ),
    );
    app.get(
      b + "/client-documents/:id/versions/:number/file",
      { config: { orbitModuleRecovery: "document.read" } },
      async (req, reply) => {
        const p = req.params as {
          projectId: string;
          id: string;
          number: string;
        };
        const s = await scopeFor(auth, req, p.projectId, READ);
        const resolveTarget = async () => {
          const current = await scopeFor(auth, req, p.projectId, READ);
          return scoped(current.workspaceId, current.projectId, async (tx) => {
            let recovery = false;
            try {
              await requireModule(tx, current);
            } catch (error) {
              if (
                !(error instanceof DomainError) ||
                (![403, 404].includes(error.status) &&
                  error.code !== "MODULE_DEPENDENCY_DISABLED")
              )
                throw error;
              recovery = true;
            }
            const number = z.coerce.number().int().positive().parse(p.number);
            if (!recovery)
              return clients.versionFile(tx, current, id(p), number);
            return withModuleRecovery(
              tx,
              current,
              {
                moduleId: "crm",
                operation: "document.read",
                objectId: p.id,
                permission: READ,
              },
              async (fresh) => {
                const version = await tx.clientDocumentVersion.findFirst({
                  where: {
                    projectId: current.projectId,
                    documentId: id(p),
                    number,
                    released: true,
                  },
                });
                if (!version) throw new DomainError("NOT_FOUND", 404);
                return clients.versionFile(tx, fresh, id(p), number);
              },
            );
          });
        };
        const target = await resolveTarget();
        const file = await readFile(s, target.id);
        if (!["finance", "crm"].includes(file.file.moduleId ?? ""))
          throw new DomainError("NOT_FOUND", 404);
        // Storage IO may outlive source release, membership or entitlement changes.
        if ((await resolveTarget()).id !== target.id)
          throw new DomainError("NOT_FOUND", 404);
        return reply
          .header(
            "Content-Disposition",
            contentDisposition("attachment", file.file.name ?? "document"),
          )
          .header("Cache-Control", "private, no-store")
          .header("X-Content-Type-Options", "nosniff")
          .type(file.file.mime)
          .send(Buffer.from(file.bytes));
      },
    );
    app.register(async (child) => {
      child.addContentTypeParser(
        "application/octet-stream",
        { parseAs: "buffer", bodyLimit: loadConfig().FILES_MAX_BYTES },
        (_req, body, done) => done(null, body),
      );
      child.post(
        b + "/client-documents/:id/versions",
        {
          bodyLimit: loadConfig().FILES_MAX_BYTES,
          config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
          onRequest: async (req) => {
            const p = req.params as { projectId: string; id: string };
            const s = await scopeFor(auth, req, p.projectId, WRITE);
            await scoped(s.workspaceId, s.projectId, async (tx) => {
              await requireModule(tx, s);
              await clients.ownedDocument(tx, s, p.id);
            });
          },
        },
        async (req, reply) => {
          const p = req.params as { projectId: string; id: string };
          const s = await scopeFor(auth, req, p.projectId, WRITE);
          if (!Buffer.isBuffer(req.body))
            throw new DomainError("FILE_BODY_REQUIRED", 415);
          let name = String(req.headers["x-file-name"] ?? "");
          try {
            name = decodeURIComponent(name);
          } catch {}
          const result = await clients.appendVersion(s, z.uuid().parse(p.id), {
            bytes: req.body,
            mime: String(req.headers["x-file-type"] ?? ""),
            name,
          });
          return reply.code(201).send(result);
        },
      );
    });
    app.get(b + "/counterparties", (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
        items: await partners.listCounterparties(tx, s),
      })),
    );
    app.post(b + "/counterparties", (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        partners.createCounterparty(tx, s, req.body),
      ),
    );
    app.patch(b + "/counterparties/:id", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        partners.updateCounterparty(tx, s, id(p), req.body),
      ),
    );
    app.delete(b + "/counterparties/:id", (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await partners.deleteCounterparty(tx, s, id(p));
        return { id: id(p), deleted: true };
      }),
    );
  }
};
