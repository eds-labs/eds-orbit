import type { TeamSource } from "../../platform/analytics/team-report.ts";
import {
  knowledgeSearch,
  knowledgeSearchResult,
} from "../../platform/knowledge/search.ts";
import { knowledgeActionPermissions } from "./permissions.ts";
export const knowledgeTeamSource: TeamSource = {
  permission: knowledgeActionPermissions.retrieve!,
  async search(s, q) {
    const response = await knowledgeSearch(
      s,
      { query: q },
      undefined,
      undefined,
      undefined,
      { shared: false, purpose: "internal", sourceDates: true },
    );
    const { facts, passages } = knowledgeSearchResult.parse(response.result);
    const href = (sourceId: string) =>
      "/p/" + s.projectId + "/knowledge/library?source=" + sourceId;
    return [
      ...facts.map((f) => ({
        source: "Knowledge",
        id: f.id,
        title: String(f.key),
        preview: String(f.value),
        updatedAt: typeof f.updatedAt === "string" ? f.updatedAt : null,
        href: href(f.sourceId),
      })),
      ...passages.map((p) => ({
        source: "Knowledge",
        id: String(p.chunkId),
        title: String(p.title),
        preview: String(p.text),
        updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : null,
        href: href(p.sourceId),
      })),
    ];
  },
};
