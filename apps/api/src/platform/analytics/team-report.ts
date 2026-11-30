import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { scopeFor, type Auth } from "../tenancy/auth.ts";
import { effectiveRole, moduleScope } from "../tenancy/module-roles.ts";
import { can } from "../tenancy/permissions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import {
  registeredTeamSources,
  ownerEnabled,
} from "../modules/contributions.ts";
import { canReadSeoMatomoSummary, getSeoMatomoSummary } from "./summary.ts";

export type TeamMetric = {
  source: string;
  value: string | null;
  unit: string;
  formula: string;
  dataThrough: string | null;
  href: string;
  timezone: string | null;
};
export type TeamHit = {
  source: string;
  id: string;
  title: string;
  preview: string;
  href: string;
  updatedAt: string | null;
};
export type TeamSource = {
  permission: PermissionDef;
  exportPermission?: PermissionDef;
  search?: (scope: Scope, q: string) => Promise<TeamHit[]>;
  metric?: (tx: DbTx, s: Scope, day: string) => Promise<TeamMetric>;
};
async function allowed(tx: DbTx, s: Scope, exporting = false) {
  const enabled = await enabledModules(tx, s);
  return registeredTeamSources().filter(
    ([owner, source]) =>
      ownerEnabled(owner, enabled) &&
      effectiveRole(s, owner) !== "none" &&
      can(moduleScope(s, owner), source.permission) &&
      (!exporting ||
        !source.exportPermission ||
        can(moduleScope(s, owner), source.exportPermission)),
  );
}
const dayInput = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .strict()
  .refine(
    (p) =>
      p.from <= p.to &&
      p.to <= new Date().toISOString().slice(0, 10) &&
      Date.parse(p.to) - Date.parse(p.from) <= 366 * 86400000,
  );
export async function teamReport(
  tx: DbTx,
  s: Scope,
  raw: unknown,
  exporting = false,
) {
  const { from, to } = dayInput.parse(raw);
  const metrics: TeamMetric[] = [];
  for (const [owner, source] of await allowed(tx, s, exporting))
    if (source.metric)
      metrics.push(await source.metric(tx, moduleScope(s, owner), to));
  if (await canReadSeoMatomoSummary(tx, s)) {
    const m = await getSeoMatomoSummary(tx, s, {
      startDate: from,
      endDate: to,
    });
    if (m.state !== "permission_denied")
      metrics.push({
        source: "Matomo",
        value: m.metrics.sessions === null ? null : String(m.metrics.sessions),
        unit: "sessions",
        formula: "VisitsSummary.get / nb_visits",
        dataThrough: m.dataThrough,
        timezone:
          m.groups.find((g) => g.report === "VisitsSummary.get")?.timezone ??
          null,
        href: "/p/" + s.projectId + "/marketing/analytics",
      });
  }
  return { from, to, generatedAt: new Date().toISOString(), metrics };
}
export async function teamSearch(scope: () => Promise<Scope>, raw: unknown) {
  const s = await scope();
  const { q, source } = z
    .object({
      q: z.string().trim().min(1).max(200),
      source: z.enum(["work", "knowledge"]).optional(),
    })
    .strict()
    .parse(raw);
  const readers = (member: Scope) =>
    scoped(member.workspaceId, member.projectId, (tx) => allowed(tx, member));
  const sources = (await readers(s)).filter(
    ([key, owner]) => (!source || key === source) && owner.search,
  );
  const groups = await Promise.all(
    sources.map(async ([key, owner]) => ({
      key,
      hits: await owner.search!(moduleScope(s, key), q),
    })),
  );
  const current = new Set((await readers(await scope())).map(([key]) => key));
  const items = groups
    .filter((group) => current.has(group.key))
    .flatMap((group) =>
      group.hits.map((hit) => ({ ...hit, projectId: s.projectId })),
    );
  return { items, count: items.length };
}
export function registerTeamReads(app: FastifyInstance, auth: Auth) {
  const base = "/api/projects/:projectId";
  app.get(base + "/team-search", async (req, reply) => {
    const scope = () =>
      scopeFor(auth, req, (req.params as { projectId: string }).projectId);
    const result = await teamSearch(scope, req.query);
    return reply.header("Cache-Control", "private, no-store").send(result);
  });
  for (const csv of [false, true])
    app.get(
      base + (csv ? "/team-report.csv" : "/team-report"),
      async (req, reply) => {
        const s = await scopeFor(
          auth,
          req,
          (req.params as { projectId: string }).projectId,
        );
        const result = await scoped(s.workspaceId, s.projectId, (tx) =>
          teamReport(tx, s, req.query, csv),
        );
        reply.header("Cache-Control", "private, no-store");
        if (!csv) return reply.send(result);
        const cell = (v: string | null) =>
          '"' + (v ?? "").replace(/"/g, '""') + '"';
        return reply
          .type("text/csv")
          .header(
            "Content-Disposition",
            'attachment; filename="team-report.csv"',
          )
          .send(
            [
              "source,value,unit,from,to,data_through,timezone,formula",
              ...result.metrics.map((m) =>
                [
                  m.source,
                  m.value,
                  m.unit,
                  result.from,
                  result.to,
                  m.dataThrough,
                  m.timezone,
                  m.formula,
                ]
                  .map(cell)
                  .join(","),
              ),
              "",
            ].join("\r\n"),
          );
      },
    );
}
