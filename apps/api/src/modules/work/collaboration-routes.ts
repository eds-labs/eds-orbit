import { realtimeEnabled } from "../../platform/realtime/fanout.ts";
import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { serveEventStream } from "../../platform/realtime/sse.ts";
import { inWork } from "./http-scope.ts";
import { WORK_READ, WORK_WRITE, WORK_SETTINGS } from "./permissions.ts";
import * as meetings from "./meetings.ts";
import * as chat from "./team-chat.ts";
import * as time from "./project-time.ts";

export const collaborationRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/work";
  const id = (p: Record<string, string>) => z.uuid().parse(p.id);
  app.get(base + "/calendar", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s) => ({
      items: await meetings.calendar(tx, s),
    })),
  );
  app.get(base + "/calendar.ics", async (req, reply) =>
    reply
      .type("text/calendar")
      .send(await inWork(auth, req, WORK_READ, meetings.calendarIcs)),
  );
  app.post(base + "/meeting-series", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s) =>
      meetings.createSeries(tx, s, req.body),
    ),
  );
  app.put(base + "/meeting-series/:id/access", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      meetings.seriesAccess(tx, s, id(p), req.body),
    ),
  );
  app.get(base + "/sessions/:id", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) => meetings.protocol(tx, s, id(p))),
  );
  app.patch(base + "/sessions/:id", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      meetings.editMeeting(tx, s, id(p), req.body),
    ),
  );
  app.put(base + "/sessions/:id/rsvp", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) =>
      meetings.rsvp(tx, s, id(p), req.body),
    ),
  );
  app.post(base + "/sessions/:id/decisions", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      meetings.addDecision(tx, s, id(p), req.body),
    ),
  );
  app.post(base + "/decisions/:id", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      meetings.decide(tx, s, id(p), req.body),
    ),
  );
  app.get(base + "/rooms", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s) => ({
      items: await chat.listRooms(tx, s),
    })),
  );
  app.post(base + "/rooms", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s) => chat.createRoom(tx, s, req.body)),
  );
  app.post(base + "/rooms/:id/leave", (req) =>
    inWork(auth, req, WORK_READ, (tx, s, p) => chat.leaveRoom(tx, s, id(p))),
  );
  app.get(base + "/rooms/:id/messages", (req) =>
    inWork(auth, req, WORK_READ, async (tx, s, p) => {
      const q = z
        .object({
          after: z.coerce.number().int().nonnegative().default(0),
          q: z.string().max(200).default(""),
        })
        .parse(req.query);
      return { items: await chat.messages(tx, s, id(p), q.after, q.q) };
    }),
  );
  app.post(base + "/rooms/:id/messages", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      chat.postMessage(tx, s, id(p), req.body),
    ),
  );
  app.post(base + "/messages/:id/task", (req) =>
    inWork(auth, req, WORK_WRITE, (tx, s, p) =>
      chat.messageTask(tx, s, id(p), req.body),
    ),
  );
  app.get(base + "/rooms/:id/events", async (req, reply) => {
    const room = await inWork(auth, req, WORK_READ, (tx, s, p) =>
      chat.roomFor(tx, s, id(p)),
    );
    return serveEventStream(req, reply, {
      projectId: room.projectId,
      stream: chat.roomStream(room.id),
      pollingOnly: !realtimeEnabled(),
      replay: async (after) => {
        const rows = await inWork(auth, req, WORK_READ, (tx, s) =>
          chat.messages(tx, s, room.id, after ?? 0),
        );
        return {
          events: rows.map((m) => ({
            id: m.sequence,
            event: "message",
            data: m,
          })),
          done: rows.length === 100,
        };
      },
    });
  });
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
