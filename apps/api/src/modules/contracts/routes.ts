import {
  companyDirectory,
  documentBindingReferences,
} from "../crm/contract.ts";
import {
  accountingReferenceOptions,
  CURRENCY_DECIMALS,
} from "../finance/contract.ts";
import { z } from "zod";
import {
  contractsPartnerHistoryQuery,
  contractsPartnerHistoryView,
} from "../../../../../packages/schemas/src/contracts-partner-history.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import { inModule as inFinance } from "./http.ts";
import { READ as FINANCE_READ, WRITE as FINANCE_WRITE } from "./permissions.ts";
import * as contracts from "./service.ts";
import { listContractsPartnerHistory } from "./partner-history.ts";
import { reconcilePaymentNotice } from "./payment-notices.ts";
const { $schema: _historyQueryDraft, ...historyQuery } = z.toJSONSchema(
  contractsPartnerHistoryQuery,
  { target: "draft-7", io: "input" },
);
const { $schema: _historyViewDraft, ...historyView } = z.toJSONSchema(
  contractsPartnerHistoryView,
  { target: "draft-7" },
);

export const routes: RoutesContribution = ({ app, auth }) => {
  const b = "/api/projects/:projectId/finance";
  const id = (p: { id?: string }) => z.uuid().parse(p.id);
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
  app.get(
    b + "/contracts/partners/:id/history",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring: historyQuery, response: { 200: historyView } },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        listContractsPartnerHistory(tx, s, id(p), req.query),
      );
    },
  );
  app.get(b + "/contracts/:id", (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      contracts.contractView(tx, s, id(p)),
    );
  });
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
  app.get(b + "/contracts/context", (req) =>
    inFinance(auth, req, FINANCE_READ, async (tx, s) => ({
      companies: await companyDirectory(tx, s),
      documents: await documentBindingReferences(tx, s).catch((error) => {
        if (error instanceof DomainError && [403, 404].includes(error.status))
          return [];
        throw error;
      }),
      categories: await accountingReferenceOptions(tx, s),
      settings: { currencies: Object.keys(CURRENCY_DECIMALS) },
    })),
  );
};
