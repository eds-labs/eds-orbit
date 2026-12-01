import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inWork } from "./http-scope.ts";
import { WORK_READ, WORK_WRITE, WORK_SETTINGS } from "./permissions.ts";
import * as time from "./project-time.ts";
export const projectTimeRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/work";
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get(base + "/time/reconciliation", (req) =>
    inWork(auth, req, WORK_READ, (tx, s) =>
      time.reconcileTime(tx, s, req.query),
    ),
  );
  app.get(base + "/tasks/:id/time", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s, p) => ({
      items: await time.taskTimes(tx, s, id(p)),
    })),
  );
  app.post(base + "/tasks/:id/timer", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) => time.startTimer(tx, s, id(p))),
  );
  app.post(base + "/tasks/:id/time", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      time.manualTime(tx, s, id(p), req.body),
    ),
  );
  for (const action of ["stop", "correct", "approve"] as const)
    app.post(base + "/time/:id/" + action, (req) =>
      inWork(
        auth,
        req,
        action === "approve" ? WORK_SETTINGS : WORK_WRITE,
        (tx, s, p) => time.changeTime(tx, s, id(p), action, req.body),
      ),
    );
  app.get(base + "/time.csv", async (req, reply) =>
    reply
      .type("text/csv")
      .header("Content-Disposition", 'attachment; filename="project-time.csv"')
      .send(await inWork(auth, req, WORK_READ, time.timeExport)),
  );
};
