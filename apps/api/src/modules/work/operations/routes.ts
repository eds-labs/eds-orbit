import { z } from "zod";
import type { RoutesContribution } from "../../../platform/http/routes.ts";
import { inWork } from "../http-scope.ts";
import { WORK_READ, WORK_WRITE, WORK_SETTINGS } from "../permissions.ts";
import * as hr from "./personnel.ts";
import * as equipment from "./equipment.ts";
import * as quality from "./quality.ts";
export const operationsRoutes: RoutesContribution = ({ app, auth }) => {
  app.addHook("onSend", (req, reply, payload, done) => {
    if (req.routeOptions.url?.includes("/work/personnel"))
      reply.header("Cache-Control", "no-store");
    done(null, payload);
  });
  const b = "/api/projects/:projectId/work";
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get(b + "/personnel", (req) =>
    inWork(auth, req, WORK_READ, hr.personnelOverview),
  );
  app.post(b + "/personnel/access", (req) =>
    inWork(auth, req, WORK_READ, (tx, s) => hr.grantHr(tx, s, req.body)),
  );
  app.post(b + "/personnel/employees", (req) =>
    inWork(auth, req, WORK_READ, (tx, s) => hr.createEmployee(tx, s, req.body)),
  );
  app.post(b + "/personnel/attendance", (req) =>
    inWork(auth, req, WORK_READ, (tx, s) =>
      hr.recordAttendance(tx, s, req.body),
    ),
  );
  app.post(b + "/personnel/attendance/:id/corrections", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      hr.requestCorrection(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/personnel/corrections/:id/decide", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      hr.decideCorrection(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/personnel/absences", (req) =>
    inWork(auth, req, WORK_READ, (tx, s) => hr.requestAbsence(tx, s, req.body)),
  );
  app.post(b + "/personnel/absences/:id/decide", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      hr.decideAbsence(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/equipment", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s) => ({
      items: await tx.workEquipment.findMany({
        where: { projectId: s.projectId },
        take: 200,
      }),
    })),
  );
  app.post(b + "/equipment", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s) =>
      equipment.createEquipment(tx, s, req.body),
    ),
  );
  app.get(b + "/equipment/:id", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      equipment.equipmentView(
        tx,
        s,
        id(p),
        z
          .object({ at: z.iso.datetime({ offset: true }).optional() })
          .parse(req.query).at,
      ),
    ),
  );
  app.post(b + "/equipment/:id/events", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      equipment.equipmentEvent(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/quality", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s) => ({
      instructions: await tx.workInstructionRevision.findMany({
        where: { projectId: s.projectId },
        take: 200,
      }),
      checks: await Promise.all(
        (
          await tx.workQualityCheck.findMany({
            where: { projectId: s.projectId },
            take: 200,
          })
        ).map((c) => quality.qualityView(tx, s, c.id)),
      ),
    })),
  );
  app.post(b + "/quality/instructions", (req) =>
    inWork(auth, req, WORK_SETTINGS, (tx, s) =>
      quality.releaseInstruction(tx, s, req.body),
    ),
  );
  app.post(b + "/quality/checks", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s) =>
      quality.startCheck(tx, s, req.body),
    ),
  );
  app.get(b + "/quality/checks/:id/export", async (req, reply) => {
    const result = await inWork(auth, req, WORK_READ, (tx, s, p) =>
      quality.qualityExport(tx, s, id(p)),
    );
    return reply
      .header("Cache-Control", "no-store")
      .header(
        "Content-Disposition",
        'attachment; filename="quality-audit.json"',
      )
      .type("application/json")
      .send(result);
  });
  app.get(b + "/quality/checks/:id", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      quality.qualityView(tx, s, id(p)),
    ),
  );
  app.post(b + "/quality/checks/:id/complete", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      quality.submitCheck(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/quality/measures/:id/complete", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      quality.completeMeasure(tx, s, id(p)),
    ),
  );
  app.post(b + "/quality/measures/:id/effectiveness", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      quality.confirmEffectiveness(tx, s, id(p), req.body),
    ),
  );
};
