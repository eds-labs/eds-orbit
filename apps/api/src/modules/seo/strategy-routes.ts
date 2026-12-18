import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import {
  assessmentInput,
  automationPut,
  dashboardQuery,
  goalCreate,
  goalPatch,
  measureCreate,
  measurePatch,
  strategyBase,
  strategyId,
  strategyList,
} from "./strategy-contract.ts";
import {
  createStrategyGoal,
  listStrategyGoals,
  patchStrategyGoal,
  readStrategyGoal,
} from "./strategy-goals.ts";
import {
  assessStrategyMeasure,
  createStrategyMeasure,
  listStrategyMeasures,
  patchStrategyMeasure,
  loadStrategyMeasure,
} from "./strategy-measures.ts";
import {
  listStrategyAutomations,
  listStrategyReports,
  putStrategyAutomation,
} from "./strategy-automation.ts";
import { loadStrategyDashboard } from "./strategy-dashboard.ts";
import { proposeStrategyTask } from "./strategy-work.ts";

const project = z.object({ projectId: z.uuid() });
const item = (req: FastifyRequest) =>
  strategyId.parse({ id: (req.params as { id?: string }).id }).id;
const query = (req: FastifyRequest) => strategyList.parse(req.query).websiteId;
const limits = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
  bodyLimit: 16000,
});

export const strategyRoutes: RoutesContribution = ({ app, auth }) => {
  const scope = (req: FastifyRequest, permission: typeof SEO_READ) =>
    scopeFor(auth, req, project.parse(req.params).projectId, permission);
  const handler =
    <T>(
      permission: typeof SEO_READ,
      work: (tx: DbTx, actor: Scope, req: FastifyRequest) => Promise<T>,
    ) =>
    async (req: FastifyRequest) => {
      const current = await scope(req, permission);
      return scoped(current.workspaceId, current.projectId, (tx) =>
        work(tx, current, req),
      );
    };

  app.get(
    strategyBase + "/goals",
    limits(35),
    handler(SEO_READ, (tx, actor, req) =>
      listStrategyGoals(tx, actor, query(req)),
    ),
  );
  app.post(
    strategyBase + "/goals",
    limits(15),
    handler(SEO_MANAGE, (tx, actor, req) =>
      createStrategyGoal(tx, actor, goalCreate.parse(req.body)),
    ),
  );
  app.get(strategyBase + "/goals/:id", limits(25), async (req) =>
    readStrategyGoal(await scope(req, SEO_READ), item(req)),
  );
  app.patch(
    strategyBase + "/goals/:id",
    limits(20),
    handler(SEO_MANAGE, (tx, actor, req) =>
      patchStrategyGoal(tx, actor, item(req), goalPatch.parse(req.body)),
    ),
  );
  app.get(
    strategyBase + "/measures",
    limits(35),
    handler(SEO_READ, (tx, actor, req) =>
      listStrategyMeasures(tx, actor, query(req)),
    ),
  );
  app.post(
    strategyBase + "/measures",
    limits(15),
    handler(SEO_MANAGE, (tx, actor, req) =>
      createStrategyMeasure(tx, actor, measureCreate.parse(req.body)),
    ),
  );
  app.get(strategyBase + "/measures/:id", limits(35), async (req) =>
    loadStrategyMeasure(await scope(req, SEO_READ), item(req)),
  );
  app.patch(
    strategyBase + "/measures/:id",
    limits(20),
    handler(SEO_MANAGE, (tx, actor, req) =>
      patchStrategyMeasure(tx, actor, item(req), measurePatch.parse(req.body)),
    ),
  );
  app.post(
    strategyBase + "/measures/:id/task-proposal",
    limits(15),
    handler(SEO_MANAGE, (tx, actor, req) =>
      proposeStrategyTask(tx, actor, item(req)),
    ),
  );
  app.post(
    strategyBase + "/measures/:id/assessments",
    limits(15),
    async (req) =>
      assessStrategyMeasure(
        await scope(req, SEO_MANAGE),
        item(req),
        assessmentInput.parse(req.body),
      ),
  );
  app.get(
    strategyBase + "/automations",
    limits(35),
    handler(SEO_READ, (tx, actor, req) =>
      listStrategyAutomations(tx, actor, query(req)),
    ),
  );
  app.put(
    strategyBase + "/automations",
    limits(15),
    handler(SEO_MANAGE, (tx, actor, req) =>
      putStrategyAutomation(tx, actor, automationPut.parse(req.body)),
    ),
  );
  app.get(
    strategyBase + "/reports",
    limits(35),
    handler(SEO_READ, (tx, actor, req) =>
      listStrategyReports(tx, actor, query(req)),
    ),
  );
  app.get(strategyBase + "/dashboard", limits(35), async (req) => {
    const actor = await scope(req, SEO_READ);
    const { websiteId, period } = dashboardQuery.parse(req.query);
    const { widgets } = await loadStrategyDashboard(
      actor,
      websiteId,
      Number(period),
      { searchTotals: "observed" },
    );
    return { widgets };
  });
};
