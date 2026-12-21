import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesOutputSendView,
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
