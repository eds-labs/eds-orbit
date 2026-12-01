import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http-scope.ts";
import { READ } from "./permissions.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import * as hr from "./personnel.ts";
export const routes: RoutesContribution = ({ app, auth }) => {
  app.addHook("onSend", (req, reply, payload, done) => {
    if (
      req.routeOptions.url?.includes("/hr") ||
      req.routeOptions.url?.includes("/work/personnel")
    )
      reply.header("Cache-Control", "no-store");
    done(null, payload);
  });
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get("/api/projects/:projectId/hr/members", (req) =>
    inModule(auth, req, READ, async (_tx, s) => ({
      items: await moduleMembers(s, "hr"),
    })),
  );
  for (const b of [
    "/api/projects/:projectId/hr",
    "/api/projects/:projectId/work/personnel",
  ]) {
    app.get(b, (req) => inModule(auth, req, READ, hr.personnelOverview));
    app.post(b + "/access", (req) =>
      inModule(auth, req, READ, (tx, s) => hr.grantHr(tx, s, req.body)),
    );
    app.post(b + "/employees", (req) =>
      inModule(auth, req, READ, (tx, s) => hr.createEmployee(tx, s, req.body)),
    );
    app.post(b + "/attendance", (req) =>
      inModule(auth, req, READ, (tx, s) =>
        hr.recordAttendance(tx, s, req.body),
      ),
    );
    app.post(b + "/attendance/:id/corrections", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        hr.requestCorrection(tx, s, id(p), req.body),
      ),
    );
    app.post(b + "/corrections/:id/decide", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        hr.decideCorrection(tx, s, id(p), req.body),
      ),
    );
    app.post(b + "/absences", (req) =>
      inModule(auth, req, READ, (tx, s) => hr.requestAbsence(tx, s, req.body)),
    );
    app.post(b + "/absences/:id/decide", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        hr.decideAbsence(tx, s, id(p), req.body),
      ),
    );
  }
};
