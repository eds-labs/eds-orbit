import { z } from "zod";
import type { FastifyRequest } from "fastify";
import {
  authDb,
  scoped,
  jsonSafe,
  type DbTx,
} from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../../platform/http/routes.ts";
import {
  scopeFor,
  sessionFor,
  fromNodeHeaders,
} from "../../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../../platform/tenancy/permissions.ts";
import { readFile } from "../../../platform/files/files.ts";
import { DomainError } from "../../../shared.ts";
import { requireFinance } from "../gate.ts";
import { inFinance } from "../routes.ts";
import { FINANCE_READ, FINANCE_WRITE } from "../permissions.ts";
import * as ship from "./service.ts";
import * as portal from "./portal.ts";

export const customerShippingRoutes: RoutesContribution = ({ app, auth }) => {
  const b = "/api/projects/:projectId/finance",
    p = "/api/customer-portal/:projectId";
  const id = (params: { id?: string }) => z.uuid().parse(params.id);
  const projectId = (req: FastifyRequest) =>
    z.uuid().parse((req.params as { projectId: string }).projectId);
  const manage = async <T>(
    req: FastifyRequest,
    fn: (tx: DbTx, s: Scope) => Promise<T>,
  ) => {
    const s = await scopeFor(auth, req, projectId(req), PROJECT_OWN);
    await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireFinance(tx, s);
      return fn(tx, s);
    });
  };
  const customer = async (req: FastifyRequest) => {
    const session = await sessionFor(auth, req);
    const project = await authDb.project.findUnique({
      where: { id: projectId(req) },
      select: { workspaceId: true, id: true },
    });
    if (!project) throw new DomainError("NOT_FOUND", 404);
    const s: Scope = {
      workspaceId: project.workspaceId,
      projectId: project.id,
      userId: session.user.id,
      role: "viewer",
    };
    return { s, email: session.user.email };
  };
  const inCustomer = async <T>(
    req: FastifyRequest,
    fn: (tx: DbTx, s: Scope, email: string) => Promise<T>,
  ) => {
    const { s, email } = await customer(req);
    return jsonSafe(
      await scoped(s.workspaceId, s.projectId, async (tx) => {
        await portal.requirePortal(tx, s);
        return fn(tx, s, email);
      }),
    );
  };
  app.addHook("onSend", async (req, reply, payload) => {
    if (
      req.url.startsWith("/api/customer-portal/") ||
      req.url.includes("/finance/customer-access") ||
      req.url.includes("/finance/shipping")
    )
      reply
        .header("Cache-Control", "private, no-store")
        .header("Vary", "Cookie")
        .header("Referrer-Policy", "no-referrer");
    return payload;
  });
  app.get(b + "/shipping", (req) =>
    inFinance(auth, req, FINANCE_READ, ship.shippingOverview),
  );
  app.post(b + "/shipping", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      ship.createShipment(tx, s, req.body),
    ),
  );
  app.post(b + "/shipping/:id/book", async (req) => {
    const s = await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
    return jsonSafe(
      await ship.bookShipment(s, id(req.params as { id: string })),
    );
  });
  app.post(b + "/shipping/:id/tracking", async (req) => {
    const s = await scopeFor(auth, req, projectId(req), FINANCE_WRITE);
    return jsonSafe(
      await ship.syncTracking(s, id(req.params as { id: string })),
    );
  });
  app.get(b + "/shipping/:id/label", async (req, reply) => {
    const s = await scopeFor(auth, req, projectId(req), FINANCE_READ);
    const row = await scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireFinance(tx, s);
      return ship.shipment(tx, s, id(req.params as { id: string }));
    });
    if (!row.labelFileId) throw new DomainError("NOT_FOUND", 404);
    const file = await readFile(s, row.labelFileId);
    return reply
      .type("application/pdf")
      .header(
        "Content-Disposition",
        'attachment; filename="shipping-label.pdf"',
      )
      .send(Buffer.from(file.bytes));
  });
  app.post(b + "/shipping/:id/returns", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      ship.createReturn(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/returns/:id/receive", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      ship.receiveReturn(tx, s, id(p)),
    ),
  );
  app.get(b + "/customer-access", (req) =>
    manage(req, portal.portalManagement),
  );
  app.post(b + "/customer-access/invitations", (req) =>
    manage(req, (tx, s) => portal.inviteCustomer(tx, s, req.body)),
  );
  app.post(b + "/customer-access/members/:id/revoke", (req) =>
    manage(req, (tx, s) =>
      portal.revokeMember(tx, s, id(req.params as { id: string })),
    ),
  );
  app.post(b + "/customer-access/grants", (req) =>
    manage(req, (tx, s) => portal.grantCustomerObject(tx, s, req.body)),
  );
  app.post(b + "/customer-access/grants/:id/revoke", (req) =>
    manage(req, (tx, s) =>
      portal.revokeGrant(tx, s, id(req.params as { id: string })),
    ),
  );
  // Invitation-bound sign-up reuses Better Auth; generic sign-up stays disabled.
  app.post(
    p + "/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const input = z
        .object({
          token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          email: z.email().max(254),
          name: z.string().trim().min(1).max(100),
          password: z.string().min(12).max(128),
        })
        .strict()
        .parse(req.body);
      const project = await authDb.project.findUnique({
        where: { id: projectId(req) },
        select: { id: true, workspaceId: true },
      });
      if (!project) throw new DomainError("NOT_FOUND", 404);
      const s: Scope = {
        projectId: project.id,
        workspaceId: project.workspaceId,
        userId: "customer-invitation",
        role: "viewer",
      };
      const email = await scoped(s.workspaceId, s.projectId, (tx) =>
        portal.pendingInviteEmail(tx, s, input.token),
      );
      if (email !== input.email.toLowerCase())
        throw new DomainError("NOT_FOUND", 404);
      let userId: string;
      try {
        userId = (
          await auth.api.signUpEmail({
            body: { email, name: input.name, password: input.password },
          })
        ).user.id;
      } catch {
        throw new DomainError("ACCOUNT_EXISTS", 409);
      }
      s.userId = userId;
      try {
        await scoped(s.workspaceId, s.projectId, (tx) =>
          portal.redeemInvite(tx, s, email, { token: input.token }),
        );
      } catch (error) {
        await authDb.user.delete({ where: { id: userId } }).catch(() => null);
        throw error;
      }
      const result = await auth.api.signInEmail({
        body: { email, password: input.password },
        headers: fromNodeHeaders(req.headers),
        returnHeaders: true,
      });
      const cookies = result.headers?.getSetCookie() ?? [];
      if (cookies.length) reply.header("set-cookie", cookies);
      return { redeemed: true };
    },
  );
  app.post(
    p + "/redeem",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    (req) =>
      inCustomer(req, (tx, s, email) =>
        portal.redeemInvite(tx, s, email, req.body),
      ),
  );
  app.get(p, (req) => inCustomer(req, portal.customerOverview));
  app.get(p + "/objects/:id", (req) =>
    inCustomer(req, (tx, s) =>
      portal.customerItem(tx, s, id(req.params as { id: string })),
    ),
  );
  app.post(p + "/objects/:id/accept", (req) =>
    inCustomer(req, (tx, s) =>
      portal.acceptCustomerOffer(tx, s, id(req.params as { id: string })),
    ),
  );
  app.get(p + "/objects/:id/file", async (req, reply) => {
    const { s } = await customer(req),
      grantId = id(req.params as { id: string });
    const authorized = () =>
      scoped(s.workspaceId, s.projectId, async (tx) => {
        const { item } = await portal.authorizedGrant(tx, s, grantId);
        if (item.kind !== "document") throw new DomainError("NOT_FOUND", 404);
        return item.fileId;
      });
    const fileId = await authorized(),
      file = await readFile(s, fileId);
    // Storage IO may be slow. A revocation committed during it must also win.
    if ((await authorized()) !== fileId)
      throw new DomainError("NOT_FOUND", 404);
    return reply
      .type(file.file.mime)
      .header("Content-Disposition", 'attachment; filename="customer-document"')
      .send(Buffer.from(file.bytes));
  });
};
