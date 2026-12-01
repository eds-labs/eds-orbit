import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http-scope.ts";
import { READ, WRITE } from "./permissions.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import * as equipment from "./equipment.ts";
export const routes: RoutesContribution = ({ app, auth }) => {
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get("/api/projects/:projectId/assets/equipment/members", (req) =>
    inModule(auth, req, READ, async (_tx, s) => ({
      items: await moduleMembers(s, "assets"),
    })),
  );
  for (const b of [
    "/api/projects/:projectId/assets/equipment",
    "/api/projects/:projectId/work/equipment",
  ]) {
    app.get(b, (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
        items: await tx.workEquipment.findMany({
          where: { projectId: s.projectId },
          take: 200,
        }),
      })),
    );
    app.post(b, (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        equipment.createEquipment(tx, s, req.body),
      ),
    );
    app.get(b + "/:id", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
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
    app.post(b + "/:id/events", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        equipment.equipmentEvent(tx, s, id(p), req.body),
      ),
    );
  }
};
