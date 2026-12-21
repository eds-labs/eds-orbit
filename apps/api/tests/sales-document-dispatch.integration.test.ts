import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  salesOutputSendView,
  salesOutputSendPreviewView,
  salesOutputView,
} from "../../../packages/schemas/src/sales-document-output.ts";
import { createOffer } from "../src/modules/sales/service.ts";
import { connectEmail } from "../src/platform/email/connection.ts";
import { EMAIL_KIND, sendQueuedEmail } from "../src/platform/email/send.ts";
import {
  MailSendError,
  setMailFactoriesForTests,
  type MailFactories,
  type OutgoingMail,
} from "../src/platform/email/transport.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { registeredConnectionProvider } from "../src/platform/modules/contributions.ts";
import { buildServer } from "../src/server.ts";
import { data, entity, update } from "../src/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const address = (local: string) => `${local}@example.invalid`;
const account = {
  smtpHost: "smtp.example.invalid",
  imapHost: "imap.example.invalid",
  username: address("sales"),
  fromAddress: address("sales"),
  password: "synthetic-sales-mailbox",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.36 native Sales output and dispatch",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let outputPath: string;
    let digest: string;
    let originalPdf: Buffer;
    const actors = ["owner", "editor", "viewer", "outsider"] as const;
    const cookies = new Map<(typeof actors)[number], string>();
    const captured: OutgoingMail[] = [];
    let transportError: MailSendError | undefined;
    const factories: MailFactories = {
      checkHost: async () => {},
      transport: () => ({
        verify: async () => {},
        send: async (mail) => {
          captured.push(mail);
          if (transportError) throw transportError;
          return { accepted: mail.to, rejected: [] };
        },
        close: () => {},
      }),
      mailbox: () => ({
        verify: async () => {},
        scan: async () => ({ uidValidity: "1", top: 0, unseen: [] }),
        fetchUids: async () => ({ messages: [], skipped: [] }),
        fetchNew: async () => ({ uidValidity: "1", messages: [], skipped: [] }),
        move: async () => "missing",
      }),
    };

    function call(
      method: "GET" | "POST" | "PUT",
      path: string,
      options: {
        actor?: (typeof actors)[number];
        payload?: object;
        projectId?: string;
        projectPath?: boolean;
      } = {},
    ) {
      const projectId = options.projectId ?? fixture.projectId;
      return app.inject({
        method,
        url: `/api/projects/${projectId}${options.projectPath ? "" : "/finance/sales"}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(options.actor ?? "owner")!,
        },
        payload: options.payload,
      });
    }

    async function okay<T>(
      request: ReturnType<typeof call>,
      shape: z.ZodType<T>,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return shape.parse(response.json());
    }

    function approval(recipient: string, idempotencyKey = randomUUID()) {
      return { idempotencyKey, recipient, sha256: digest, confirmed: true };
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_EMAIL: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ADMINISTRATION: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_CRM: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      setMailFactoriesForTests(factories);
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [i, actor] of actors.entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${220 + i}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(header) ? header : [header])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
      const offer = await fixture.run((tx, s) =>
        createOffer(tx, s, fixture.offerInput),
      );
      outputPath = `/output/offer/${offer.id}`;
      const initial = await okay(call("GET", outputPath), salesOutputView);
      expect(initial.canSend).toBe(false);
      const pdf = await call("GET", outputPath + "/pdf");
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(pdf.headers["content-disposition"]).toMatch(/^inline; filename=/u);
      expect(pdf.headers["cache-control"]).toContain("no-store");
      originalPdf = pdf.rawPayload;
      digest = createHash("sha256").update(originalPdf).digest("hex");
      expect(initial.document.sha256).toBe(digest);
      const withoutMailbox = await call(
        "GET",
        `${outputPath}/pdf?sha256=${digest}&disposition=attachment`,
        { actor: "editor" },
      );
      expect(withoutMailbox.statusCode, withoutMailbox.body).toBe(200);
      expect(withoutMailbox.rawPayload).toEqual(originalPdf);

      await fixture.run(async (tx, s) => {
        const created = await connectEmail(tx, s, account);
        const checked = await registeredConnectionProvider("email")!.check!(
          { ...created.data },
          account.password,
        );
        const row = await entity(tx, s, "connectors", created.id);
        await update(tx, s, row, { ...data(row), ...checked });
        await tx.crmCompany.update({
          where: { id: fixture.companies.customerA!.id },
          data: { name: "Changed after the offer release" },
        });
      });
      vi.stubEnv("EXECUTION_MODE", "live");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "true");
    });

    afterAll(async () => {
      setMailFactoriesForTests(null);
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    it("downloads exact bytes only when the reviewed PDF digest matches", async () => {
      const current = await okay(call("GET", outputPath), salesOutputView);
      const query = new URLSearchParams({ sha256: digest, disposition: "attachment" });
      const path = `${outputPath}/pdf?${query}`;
      const downloaded = await call("GET", path, { actor: "editor" });
      expect(downloaded.statusCode, downloaded.body).toBe(200);
      expect(downloaded.headers).toMatchObject({
        "content-type": "application/pdf",
        "content-disposition": expect.stringContaining(`attachment; filename="${current.document.filename}"`),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        etag: `"${digest}"`,
      });
      expect(downloaded.rawPayload).toEqual(originalPdf);
      const stale = await call(
        "GET",
        `${outputPath}/pdf?sha256=${"0".repeat(64)}`,
      );
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "SALES_DOCUMENT_OUTPUT_CHANGED" },
      });
      expect(stale.headers["content-type"]).not.toContain("application/pdf");
      expect((await call("GET", outputPath + "/pdf?sha256=invalid")).statusCode).toBe(400);
      expect((await call("GET", outputPath + "/pdf?disposition=invalid")).statusCode).toBe(400);
      expect((await call("GET", path, { projectId: fixture.otherProjectId })).statusCode).toBe(404);
      expect((await call("GET", `/output/offer/${randomUUID()}/pdf?${query}`)).statusCode).toBe(404);
      expect([403, 404]).toContain((await call("GET", path, { actor: "viewer" })).statusCode);
      vi.stubEnv("ORBIT_SALES", "false");
      try {
        const disabled = await call("GET", path);
        expect(disabled.statusCode).toBe(404);
        expect(disabled.headers["content-type"]).not.toContain("application/pdf");
      } finally {
        vi.stubEnv("ORBIT_SALES", "true");
      }
      expect((await okay(call("GET", outputPath), salesOutputView)).sends).toEqual(current.sends);
    });

    it("pins the historic PDF and one native queue reference across parallel and repeated approvals", async () => {
      const current = await okay(call("GET", outputPath), salesOutputView);
      expect(current.canSend).toBe(true);
      expect(current.document.sha256).toBe(digest);
      expect(current.document.recipient).toBe(
        fixture.offerInput.snapshot.recipient.name,
      );
      expect((await call("GET", outputPath + "/pdf")).rawPayload).toEqual(
        originalPdf,
      );
      const input = approval(address("success"));
      const request = () =>
        okay(
          call("POST", outputPath + "/sends", { payload: input }),
          salesOutputSendView,
        );
      const [approved, repeat] = await Promise.all([request(), request()]);
      expect(approved).toEqual(repeat);
      expect(approved).toMatchObject({
        id: input.idempotencyKey,
        status: "planned",
      });
      const newKey = await okay(
        call("POST", outputPath + "/sends", {
          payload: approval(input.recipient),
        }),
        salesOutputSendView,
      );
      expect(newKey).toEqual(approved);
      await sendQueuedEmail(fixture.scope(), approved.resultRef);
      await sendQueuedEmail(fixture.scope(), approved.resultRef);
      expect(
        captured.filter(({ to }) => to.includes(input.recipient)),
      ).toHaveLength(1);
      const attachment = captured.at(-1)?.attachment;
      expect(attachment).toMatchObject({
        filename: current.document.filename,
        contentType: "application/pdf",
      });
      expect(attachment?.content.equals(originalPdf)).toBe(true);
      const sent = await okay(
        call("POST", `${outputPath}/sends/${approved.id}/reconcile`),
        salesOutputSendView,
      );
      expect(sent).toMatchObject({
        status: "sent",
        resultRef: approved.resultRef,
        messageId: expect.stringContaining(approved.resultRef),
        reconciledAt: expect.any(String),
      });
      expect((await request()).status).toBe("sent");
      const collision = await call("POST", outputPath + "/sends", {
        payload: { ...input, recipient: address("different") },
      });
      expect(collision.statusCode).toBe(409);
      const exported = await call("GET", "/export", {
        actor: "viewer",
        projectPath: true,
      });
      expect(exported.statusCode, exported.body).toBe(200);
      expect(exported.body).not.toContain(input.recipient);
      expect(
        exported.json().entities.map(({ kind }: { kind: string }) => kind),
      ).not.toEqual(expect.arrayContaining(["sales_document_dispatch"]));
      expect(
        exported.json().entities.map(({ kind }: { kind: string }) => kind),
      ).not.toEqual(expect.arrayContaining(["email_messages"]));
    });

    it("reconciles an ambiguous transport without resending and distinguishes a definite refusal", async () => {
      const endpoint = outputPath + "/sends";
      const uncertain = approval(address("unknown"));
      const queued = await okay(
        call("POST", endpoint, { payload: uncertain }),
        salesOutputSendView,
      );
      try {
        transportError = new MailSendError("SMTP_TIMEOUT", "DATA");
        await sendQueuedEmail(fixture.scope(), queued.resultRef);
        expect(
          await okay(
            call("POST", `${endpoint}/${queued.id}/reconcile`),
            salesOutputSendView,
          ),
        ).toMatchObject({ status: "unknown", messageId: expect.any(String) });
        const aliasInput = approval(uncertain.recipient);
        const duplicate = await okay(
          call("POST", endpoint, { payload: aliasInput }),
          salesOutputSendView,
        );
        expect(duplicate.resultRef).toBe(queued.resultRef);
        expect(
          await okay(
            call("POST", `${endpoint}/${aliasInput.idempotencyKey}/reconcile`),
            salesOutputSendView,
          ),
        ).toMatchObject({ status: "unknown", resultRef: queued.resultRef });
        await sendQueuedEmail(fixture.scope(), duplicate.resultRef);
        expect(
          captured.filter(({ to }) => to.includes(uncertain.recipient)),
        ).toHaveLength(1);

        const refused = approval(address("refused"));
        const message = await okay(
          call("POST", endpoint, { payload: refused }),
          salesOutputSendView,
        );
        transportError = new MailSendError("SMTP_ERROR", "RCPT TO", 550);
        await sendQueuedEmail(fixture.scope(), message.resultRef);
        const checked = await okay(
          call("POST", `${endpoint}/${message.id}/reconcile`),
          salesOutputSendView,
        );
        expect(checked).toMatchObject({
          status: "failed",
          code: "SMTP_ERROR",
          resultRef: message.resultRef,
        });
        expect(
          captured.filter(({ to }) => to.includes(refused.recipient)),
        ).toHaveLength(1);
      } finally {
        transportError = undefined;
      }
    });

    it("executes only the exact reviewed sender, recipient, message and attachment", async () => {
      const second = { ...account, fromAddress: address("invoices"), username: address("invoices") };
      const senderId = await fixture.run(async (tx, scope) => {
        const created = await connectEmail(tx, scope, second);
        const checked = await registeredConnectionProvider("email")!.check!(
          { ...created.data }, second.password,
        );
        const row = await entity(tx, scope, "connectors", created.id);
        await update(tx, scope, row, { ...data(row), ...checked });
        return row.id;
      });
      const endpoint = outputPath + "/sends";
      const metadata = await okay(call("GET", outputPath), salesOutputView);
      expect(metadata.composer).toMatchObject({
        senders: expect.arrayContaining([{ id: senderId, address: second.fromAddress }]),
        subject: expect.stringContaining(metadata.document.reference),
      });
      const fields = {
        senderId, recipient: address("edited-recipient"),
        subject: "Reviewed subject", text: "Hello, edited message.\nPlease review.",
        sha256: digest,
      };
      const preview = await okay(call("POST", endpoint + "/preview", { payload: fields }), salesOutputSendPreviewView);
      expect(preview).toMatchObject({
        ...fields, document: metadata.document, sender: { id: senderId, address: second.fromAddress },
      });
      expect((await okay(call("GET", outputPath), salesOutputView)).sends)
        .not.toEqual(expect.arrayContaining([expect.objectContaining({ recipient: fields.recipient })]));
      const request = { ...fields, ...approval(fields.recipient), approvalHash: preview.approvalHash };
      const stale = await call("POST", endpoint, { payload: { ...request, subject: "Changed after review" } });
      expect(stale.json()).toMatchObject({ error: { code: "SALES_DISPATCH_REVIEW_CHANGED" } });
      const first = () => okay(call("POST", endpoint, { payload: request }), salesOutputSendView);
      const [queued, retried] = await Promise.all([first(), first()]);
      expect(queued).toEqual(retried);
      expect(queued).toMatchObject({
        status: "planned", senderId, senderAddress: second.fromAddress,
        subject: fields.subject, documentSha256: digest, filename: metadata.document.filename,
        actorId: fixture.people.owner!.id,
      });
      for (const change of [
        { recipient: address("other") }, { senderId: randomUUID() }, { subject: "Changed" },
        { text: "Changed" }, { sha256: "f".repeat(64) }, { sendAgain: true },
      ]) {
        const conflict = await call("POST", endpoint, { payload: { ...request, ...change } });
        expect(conflict.json()).toMatchObject({ error: { code: "SALES_DISPATCH_REQUEST_CONFLICT" } });
      }
      const repeat = { ...fields, sendAgain: true };
      expect((await call("POST", endpoint + "/preview", { payload: repeat })).statusCode).toBe(409);
      await sendQueuedEmail(fixture.scope(), queued.resultRef);
      expect(captured.at(-1)).toMatchObject({
        from: { address: second.fromAddress },
        to: [fields.recipient], subject: fields.subject, text: fields.text,
        attachment: { content: originalPdf, filename: metadata.document.filename },
      });
      const resend = await okay(
        call("POST", endpoint + "/preview", { payload: repeat }),
        salesOutputSendPreviewView,
      );
      const once = await okay(call("POST", endpoint, {
        payload: { ...repeat, ...approval(fields.recipient), approvalHash: resend.approvalHash },
      }), salesOutputSendView);
      expect(once.resultRef).not.toBe(queued.resultRef);
      expect((await call("POST", endpoint, {
        payload: { ...repeat, ...approval(fields.recipient), approvalHash: resend.approvalHash },
      })).statusCode).toBe(409);
      await sendQueuedEmail(fixture.scope(), once.resultRef);
      expect(captured.filter((mail) => mail.to.includes(fields.recipient))).toHaveLength(2);
    });

    it("rejects malformed, unauthorized and stale composer previews", async () => {
      const endpoint = outputPath + "/sends";
      const { composer } = await okay(call("GET", outputPath), salesOutputView);
      const fields = {
        senderId: composer!.senders[0]!.id,
        recipient: address("stale-preview"), subject: "Plain review",
        text: "Review this document.", sha256: digest,
      };
      for (const invalid of [
        { recipient: "not-an-address" }, { subject: "Subject\r\nBcc: other@example.invalid" },
        { text: "<script>alert(1)</script>" }, { text: "{{unknown}}" },
        { text: "a".repeat(100_001) },
      ]) {
        expect((await call("POST", endpoint + "/preview", { payload: { ...fields, ...invalid } })).statusCode).toBe(400);
      }
      expect((await call("POST", endpoint + "/preview", { payload: { ...fields, senderId: randomUUID() } })).statusCode).toBe(409);
      expect([403, 404]).toContain((await call("POST", endpoint + "/preview", { actor: "viewer", payload: fields })).statusCode);
      expect((await call("POST", endpoint + "/preview", { projectId: fixture.otherProjectId, payload: fields })).statusCode).toBe(404);

      const preview = await okay(call("POST", endpoint + "/preview", { payload: fields }), salesOutputSendPreviewView);
      await fixture.run(async (tx, scope) => {
        const row = await entity(tx, scope, "connectors", fields.senderId);
        await update(tx, scope, row, { ...data(row), fromName: "Changed after review" });
      });
      const stale = await call("POST", endpoint, {
        payload: { ...fields, ...approval(fields.recipient), approvalHash: preview.approvalHash },
      });
      expect(stale.json()).toMatchObject({ error: { code: "SALES_DISPATCH_REVIEW_CHANGED" } });

      const templates = "/document-email-templates";
      const beforeTemplate = await okay(
        call("POST", endpoint + "/preview", { payload: fields }),
        salesOutputSendPreviewView,
      );
      const versioned = (await call("GET", templates)).json() as { version: number };
      const language = beforeTemplate.document.language.split("-")[0] === "de" ? "de" : "en";
      const saved = await call("PUT", templates, {
        payload: {
          expectedVersion: versioned.version,
          templates: [{ kind: "offer", language, subject: "Reviewed {{reference}}", text: "Hello {{recipient}}." }],
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const refreshed = await okay(call("GET", outputPath), salesOutputView);
      expect(refreshed.composer?.subject).toBe(`Reviewed ${beforeTemplate.document.reference}`);
      expect(refreshed.composer?.text).toBe(`Hello ${beforeTemplate.document.recipient}.`);
      const templateStale = await call("POST", endpoint, {
        payload: { ...fields, ...approval(fields.recipient), approvalHash: beforeTemplate.approvalHash },
      });
      expect(templateStale.json()).toMatchObject({ error: { code: "SALES_DISPATCH_REVIEW_CHANGED" } });
      expect([403, 404]).toContain((await call("GET", templates, { actor: "editor" })).statusCode);

      vi.stubEnv("ORBIT_EMAIL", "false");
      try {
        expect((await okay(call("GET", outputPath), salesOutputView)).composer)
          .toMatchObject({ senders: [], unavailableReason: "EMAIL_NOT_ENABLED" });
        expect((await call("POST", endpoint + "/preview", { payload: fields })).statusCode).toBe(409);
        expect((await call("GET", outputPath + "/pdf")).rawPayload).toEqual(originalPdf);
      } finally {
        vi.stubEnv("ORBIT_EMAIL", "true");
      }
    });

    it("leaves ambiguous customer contacts for manual entry and requires CRM reader access", async () => {
      const company = fixture.companies.customerA!;
      const tenant = { workspaceId: fixture.workspaceId, projectId: fixture.projectId };
      const moduleKey = {
        workspaceId_projectId_moduleId: { ...tenant, moduleId: "crm" },
      };
      const ids = [randomUUID(), randomUUID()];
      const prior = await fixture.run(async (tx) => {
        const original = await tx.projectModule.findUnique({ where: moduleKey });
        await tx.projectModule.upsert({
          where: moduleKey,
          update: { enabled: true },
          create: { ...tenant, moduleId: "crm", enabled: true, moduleVersion: "1.0.0" },
        });
        const identity = await tx.crmCompany.findFirstOrThrow({
          where: { ...tenant, id: company.id },
          select: { counterpartyId: true },
        });
        await tx.businessPartnerContact.createMany({
          data: ids.map((id, index) => ({
            ...tenant,
            id,
            partnerId: identity.counterpartyId,
            audience: "crm",
            kind: "purchasing",
            email: address(`purchasing-${index}`),
          })),
        });
        return original;
      });
      try {
        expect((await okay(call("GET", outputPath), salesOutputView)).composer?.recipient).toBeUndefined();
        await fixture.run((tx) => tx.businessPartnerContact.updateMany({
          where: { ...tenant, id: ids[1]! },
          data: { preferred: true },
        }));
        expect((await okay(call("GET", outputPath), salesOutputView)).composer?.recipient).toBe(address("purchasing-1"));
        await fixture.run((tx) => tx.projectModule.update({ where: moduleKey, data: { enabled: false } }));
        const manual = await okay(call("GET", outputPath), salesOutputView);
        expect(manual.canSend).toBe(true);
        expect(manual.composer?.recipient).toBeUndefined();
      } finally {
        await fixture.run(async (tx) => {
          await tx.businessPartnerContact.deleteMany({ where: { ...tenant, id: { in: ids } } });
          await tx.projectModule.update({
            where: moduleKey,
            data: { enabled: prior?.enabled ?? false },
          });
        });
      }
    });

    it("keeps a document, its composer and its queued send in the owning organization", async () => {
      const ownerId = fixture.people.owner!.id;
      const foreign = await authDb.workspace.create({
        data: {
          name: "Synthetic dispatch organization",
          members: { create: { userId: ownerId, role: "owner" } },
        },
      });
      try {
        const { id: projectId } = await authDb.project.create({
          data: { workspaceId: foreign.id, name: "Synthetic Sales project" },
        });
        await scoped(foreign.id, projectId, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId: foreign.id,
              projectId,
              moduleId: "sales",
              enabled: true,
              moduleVersion: "1.0.0",
            },
          }),
        );

        const foreignSettings = await call("GET", "/document-email-templates", { projectId });
        expect(foreignSettings.statusCode, foreignSettings.body).toBe(200);

        const recipient = address("owning-organization-only");
        const sendRequest = approval(recipient);
        const sendPath = outputPath + "/sends";
        const send = await okay(
          call("POST", sendPath, { payload: sendRequest }),
          salesOutputSendView,
        );
        const ownOutput = await okay(call("GET", outputPath), salesOutputView);
        expect(ownOutput.sends).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: send.id, recipient })]),
        );

        const previewRequest = {
          senderId: ownOutput.composer!.senders[0]!.id,
          recipient,
          subject: "Organization-only subject",
          text: "Organization-only message.",
          sha256: digest,
        };
        for (const response of await Promise.all([
          call("GET", outputPath, { projectId }),
          call("GET", outputPath + "/pdf", { projectId }),
          call("POST", sendPath + "/preview", { projectId, payload: previewRequest }),
          call("POST", sendPath, { projectId, payload: sendRequest }),
          call("POST", `${sendPath}/${send.id}/reconcile`, { projectId }),
        ])) {
          expect(response.statusCode, response.body).toBe(404);
          expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
          for (const value of [recipient, digest, send.resultRef, previewRequest.senderId])
            expect(response.body).not.toContain(value);
        }

        await expect(sendQueuedEmail({
          ...fixture.scope(),
          workspaceId: foreign.id,
          projectId,
        }, send.resultRef)).rejects.toMatchObject({ status: 404 });
        expect(captured.some((mail) => mail.to.includes(recipient))).toBe(false);
        await sendQueuedEmail(fixture.scope(), send.resultRef);
        expect(captured.filter((mail) => mail.to.includes(recipient))).toHaveLength(1);
      } finally {
        await authDb.workspace.delete({ where: { id: foreign.id } });
      }
    });

    it("reevaluates the Sales license after a valid review and before a queued handover", async () => {
      const { composer } = await okay(call("GET", outputPath), salesOutputView);
      const sendPath = outputPath + "/sends";
      const fields = {
        senderId: composer!.senders[0]!.id,
        recipient: address("sales-license-removed"),
        subject: "Synthetic license check",
        text: "Synthetic document.",
        sha256: digest,
      };
      const review = await okay(
        call("POST", sendPath + "/preview", { payload: fields }),
        salesOutputSendPreviewView,
      );
      const confirm = { ...fields, ...approval(fields.recipient), approvalHash: review.approvalHash };
      const queued = await okay(call("POST", sendPath, { payload: confirm }), salesOutputSendView);

      setEntitlementsResolver((workspaceId) => {
        const grants = defaultEntitlements();
        if (workspaceId !== fixture.workspaceId) return grants;
        return {
          ...grants,
          modulesAllowed: new Set([...grants.modulesAllowed!].filter((moduleId) => moduleId !== "sales")),
        };
      });
      try {
        for (const response of await Promise.all([
          call("GET", outputPath),
          call("GET", outputPath + "/pdf"),
          call("POST", sendPath + "/preview", { payload: fields }),
          call("POST", sendPath, { payload: confirm }),
          call("POST", `${sendPath}/${queued.id}/reconcile`),
        ])) {
          expect(response.statusCode, response.body).toBe(403);
          expect(response.json()).toMatchObject({ error: { code: "MODULE_ENTITLEMENT_REQUIRED" } });
        }
        await sendQueuedEmail(fixture.scope(), queued.resultRef);
        expect(captured.some((mail) => mail.to.includes(fields.recipient))).toBe(false);
        await fixture.run(async (tx, scope) => {
          expect(data(await entity(tx, scope, EMAIL_KIND, queued.resultRef)))
            .toMatchObject({ status: "failed", code: "MODULE_ENTITLEMENT_REQUIRED" });
        });
      } finally {
        setEntitlementsResolver();
      }

      expect(await okay(
        call("POST", `${sendPath}/${queued.id}/reconcile`),
        salesOutputSendView,
      )).toMatchObject({ status: "failed", resultRef: queued.resultRef });
      expect((await call("GET", outputPath + "/pdf")).rawPayload).toEqual(originalPdf);
    });

    it("protects PDF access and rechecks the original Sales actor before handover", async () => {
      for (const actor of ["viewer", "outsider"] as const) {
        const denied = await call("GET", outputPath + "/pdf", { actor });
        expect([403, 404]).toContain(denied.statusCode);
        expect(denied.headers["content-type"]).not.toContain("application/pdf");
      }
      const foreign = await call("GET", outputPath + "/pdf", {
        projectId: fixture.otherProjectId,
      });
      expect(foreign.statusCode).toBe(404);
      const unconfirmed = await call("POST", outputPath + "/sends", {
        payload: { ...approval(address("denied")), confirmed: false },
      });
      expect(unconfirmed.statusCode).toBe(400);
      const stale = await call("POST", outputPath + "/sends", {
        payload: { ...approval(address("denied")), sha256: "f".repeat(64) },
      });
      expect(stale.statusCode).toBe(409);
      const send = await okay(
        call("POST", outputPath + "/sends", {
          actor: "editor",
          payload: approval(address("revoked")),
        }),
        salesOutputSendView,
      );
      const roles = `/members/${fixture.people.editor!.id}`;
      const changed = await call("PUT", roles, {
        projectPath: true,
        payload: { role: "editor", moduleRoles: { sales: "none" } },
      });
      expect(changed.statusCode, changed.body).toBe(200);
      await sendQueuedEmail(fixture.scope(), send.resultRef);
      expect(
        captured.filter(({ to }) => to.includes(address("revoked"))),
      ).toHaveLength(0);
      expect(
        await okay(
          call("POST", `${outputPath}/sends/${send.id}/reconcile`),
          salesOutputSendView,
        ),
      ).toMatchObject({ status: "failed" });
      expect(
        (await call("GET", outputPath + "/pdf", { actor: "editor" }))
          .statusCode,
      ).toBe(404);
      await fixture.run(async (tx, s) => {
        const sent = await entity(tx, s, EMAIL_KIND, send.resultRef);
        expect(data(sent)).toMatchObject({
          status: "failed",
          moduleId: "sales",
        });
      });
    });
  },
);
