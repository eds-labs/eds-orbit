import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http-scope.ts";
import { READ, WRITE, SETTINGS } from "./permissions.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import * as quality from "./quality.ts";
export const routes: RoutesContribution = ({ app, auth }) => {
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get("/api/projects/:projectId/quality/members", (req) =>
    inModule(auth, req, READ, async (_tx, s) => ({
      items: await moduleMembers(s, "quality"),
    })),
  );
  for (const b of [
    "/api/projects/:projectId/quality",
    "/api/projects/:projectId/work/quality",
  ]) {
    app.get(b, (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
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
    app.post(b + "/instructions", (req) =>
      inModule(auth, req, SETTINGS, (tx, s) =>
        quality.releaseInstruction(tx, s, req.body),
      ),
    );
    app.post(b + "/checks", (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        quality.startCheck(tx, s, req.body),
      ),
    );
    app.get(b + "/checks/:id/export", async (req, reply) => {
      const result = await inModule(auth, req, READ, (tx, s, p) =>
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
    app.get(b + "/checks/:id", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        quality.qualityView(tx, s, id(p)),
      ),
    );
    app.post(b + "/checks/:id/complete", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        quality.submitCheck(tx, s, id(p), req.body),
      ),
    );
    app.post(b + "/measures/:id/complete", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        quality.completeMeasure(tx, s, id(p)),
      ),
    );
    app.post(b + "/measures/:id/effectiveness", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        quality.confirmEffectiveness(tx, s, id(p), req.body),
      ),
    );
  }
};
