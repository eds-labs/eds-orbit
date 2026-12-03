import { realtimeEnabled } from "../../platform/realtime/fanout.ts";
import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { serveEventStream } from "../../platform/realtime/sse.ts";
import { inModule } from "./http-scope.ts";
import { READ, WRITE } from "./permissions.ts";
import * as meetings from "./meetings.ts";
import * as chat from "./team-chat.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";

import {
  calendarPartnerHistoryQuery,
  calendarPartnerHistoryView,
  calendarPartnerLinkInput,
  calendarPartnerLinkView,
  calendarPartnerUnlinkView,
} from "../../../../../packages/schemas/src/calendar-partner-history.ts";
import {
  linkCalendarPartnerSession,
  listCalendarPartnerHistory,
  unlinkCalendarPartnerSession,
} from "./partner-history.ts";

function apiSchema(schema: z.ZodType, io: "input" | "output" = "output") {
  const { $schema: _draft, ...declared } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return declared;
}

export const routes: RoutesContribution = ({ app, auth }) => {
  const partnerBase = "/api/projects/:projectId/collaboration/partners/:id";
  app.get(
    `${partnerBase}/history`,
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: apiSchema(calendarPartnerHistoryQuery, "input"),
        response: { 200: apiSchema(calendarPartnerHistoryView) },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, s, p) =>
        listCalendarPartnerHistory(tx, s, z.uuid().parse(p.id), req.query),
      );
    },
  );
  app.post(
    `${partnerBase}/sessions`,
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: apiSchema(calendarPartnerLinkInput, "input"),
        response: { 200: apiSchema(calendarPartnerLinkView) },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s, p) =>
        linkCalendarPartnerSession(
          tx,
          s,
          z.uuid().parse(p.id),
          calendarPartnerLinkInput.parse(req.body).sessionId,
        ),
      );
    },
  );
  app.delete(
    `${partnerBase}/sessions/:linkId`,
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: apiSchema(calendarPartnerUnlinkView) } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s, p) =>
        unlinkCalendarPartnerSession(
          tx,
          s,
          z.uuid().parse(p.id),
          z.uuid().parse(p.linkId),
        ),
      );
    },
  );
  app.get("/api/projects/:projectId/collaboration/members", (req) =>
    inModule(auth, req, READ, async (_tx, s) => ({
      items: await moduleMembers(s, "collaboration"),
    })),
  );
  for (const base of [
    "/api/projects/:projectId/collaboration",
    "/api/projects/:projectId/work",
  ]) {
    const id = (p: Record<string, string>) => z.uuid().parse(p.id);
    app.get(base + "/calendar", (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
        items: await meetings.calendar(tx, s),
      })),
    );
    app.get(base + "/calendar.ics", async (req, reply) =>
      reply
        .type("text/calendar")
        .send(await inModule(auth, req, READ, meetings.calendarIcs)),
    );
    app.post(base + "/meeting-series", (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        meetings.createSeries(tx, s, req.body),
      ),
    );
    app.put(base + "/meeting-series/:id/access", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        meetings.seriesAccess(tx, s, id(p), req.body),
      ),
    );
    app.get(base + "/sessions/:id", (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, s, p) =>
        meetings.protocol(tx, s, id(p)),
      );
    });
    app.patch(base + "/sessions/:id", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        meetings.editMeeting(tx, s, id(p), req.body),
      ),
    );
    app.put(base + "/sessions/:id/rsvp", (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        meetings.rsvp(tx, s, id(p), req.body),
      ),
    );
    app.post(base + "/sessions/:id/decisions", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        meetings.addDecision(tx, s, id(p), req.body),
      ),
    );
    app.post(base + "/decisions/:id", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        meetings.decide(tx, s, id(p), req.body),
      ),
    );
    app.get(base + "/rooms", (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
        items: await chat.listRooms(tx, s),
      })),
    );
    app.post(base + "/rooms", (req) =>
      inModule(auth, req, WRITE, (tx, s) => chat.createRoom(tx, s, req.body)),
    );
    app.post(base + "/rooms/:id/leave", (req) =>
      inModule(auth, req, READ, (tx, s, p) => chat.leaveRoom(tx, s, id(p))),
    );
    app.get(base + "/rooms/:id/messages", (req) =>
      inModule(auth, req, READ, async (tx, s, p) => {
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
      inModule(auth, req, WRITE, (tx, s, p) =>
        chat.postMessage(tx, s, id(p), req.body),
      ),
    );
    app.post(base + "/messages/:id/task", (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        chat.messageTask(tx, s, id(p), req.body),
      ),
    );
    app.get(base + "/rooms/:id/events", async (req, reply) => {
      const room = await inModule(auth, req, READ, (tx, s, p) =>
        chat.roomFor(tx, s, id(p)),
      );
      return serveEventStream(req, reply, {
        projectId: room.projectId,
        stream: chat.roomStream(room.id),
        pollingOnly: !realtimeEnabled(),
        replay: async (after) => {
          const rows = await inModule(auth, req, READ, (tx, s) =>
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
  }
};
