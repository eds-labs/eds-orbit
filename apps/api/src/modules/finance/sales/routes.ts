import { reconcilePaymentNotice } from "../payment-notices.ts";
import { z } from "zod";
import type { RoutesContribution } from "../../../platform/http/routes.ts";
import { scopeFor } from "../../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../../platform/tenancy/permissions.ts";
import { scoped } from "../../../../../../packages/db/src/index.ts";
import { DomainError } from "../../../shared.ts";
import { requireFinance } from "../gate.ts";
import { inFinance } from "../routes.ts";
import { FINANCE_READ, FINANCE_WRITE } from "../permissions.ts";
import * as sales from "./service.ts";
import * as contracts from "../contracts.ts";
export const salesRoutes: RoutesContribution = ({ app, auth }) => {
  const b = "/api/projects/:projectId/finance";
  const id = (p: { id?: string }) => z.uuid().parse(p.id);
  app.get(b + "/sales", (req) =>
    inFinance(auth, req, FINANCE_READ, sales.salesOverview),
  );
  app.post(b + "/sales/issuer-releases", async (req) => {
    const s = await scopeFor(
      auth,
      req,
      (req.params as { projectId: string }).projectId,
      PROJECT_OWN,
    );
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireFinance(tx, s);
      return sales.releaseIssuer(tx, s, req.body);
    });
  });
  app.post(b + "/sales/offers", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      sales.createOffer(tx, s, req.body),
    ),
  );
  app.post(b + "/sales/offers/:id/accept", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.acceptOffer(tx, s, id(p)),
    ),
  );
  app.post(b + "/sales/offers/:id/order", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.createOrder(tx, s, id(p)),
    ),
  );
  app.post(b + "/sales/items", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      sales.createStockItem(tx, s, req.body),
    ),
  );
  app.post(b + "/sales/items/:id/movements", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.moveStock(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/sales/orders/:id", (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      sales.orderView(tx, s, id(p)),
    ),
  );
  app.post(b + "/sales/orders/:id/reserve", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.reserve(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/sales/orders/:id/deliver", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.deliver(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/sales/orders/:id/cancel", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.cancelRemainder(tx, s, id(p)),
    ),
  );
  app.post(b + "/sales/deliveries/:id/issue", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.issueDelivery(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/sales/invoices/:id", (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      sales.issuedView(tx, s, id(p)),
    ),
  );
  app.get(b + "/sales/invoices/:id/pdf", async (req, reply) => {
    const row = (await inFinance(auth, req, FINANCE_READ, async (tx, s, p) => {
      const row = await tx.financeIssuedInvoice.findFirst({
        where: { id: id(p), projectId: s.projectId },
      });
      if (!row) throw new DomainError("NOT_FOUND", 404);
      return {
        base64: Buffer.from(row.pdf).toString("base64"),
        number: row.number,
      };
    })) as { base64: string; number: string };
    return reply
      .header("Cache-Control", "no-store")
      .header("Content-Disposition", `attachment; filename="${row.number}.pdf"`)
      .type("application/pdf")
      .send(Buffer.from(row.base64, "base64"));
  });
  app.get(b + "/contracts", (req) =>
    inFinance(auth, req, FINANCE_READ, contracts.contractOverview),
  );
  app.post(b + "/contracts", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      contracts.createContract(tx, s, req.body),
    ),
  );
  app.post(b + "/contracts/:id/revisions", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      contracts.approveContractRevision(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/contracts/:id", (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      contracts.contractView(tx, s, id(p)),
    ),
  );
  app.post(b + "/subscriptions/:id/payment-notices", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      reconcilePaymentNotice(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/subscriptions", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      contracts.createSubscription(tx, s, req.body),
    ),
  );
  app.post(b + "/subscriptions/:id/terms", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      contracts.scheduleSubscriptionTerms(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/subscriptions/:id/seats", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      contracts.assignSeat(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/subscriptions/:id/return", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      contracts.returnSeat(
        tx,
        s,
        id(p),
        z.object({ seatId: z.uuid() }).strict().parse(req.body).seatId,
      ),
    ),
  );
  app.post(b + "/subscriptions/:id/periods", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      contracts.draftPeriod(tx, s, id(p), req.body),
    ),
  );
};
