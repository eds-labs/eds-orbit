import { writeFileSync } from "node:fs";
if (process.env.ORBIT_CONFIG_FILE)
  process.loadEnvFile(process.env.ORBIT_CONFIG_FILE);
// The contract includes the pilot endpoints even when a runtime disables them.
process.env.ORBIT_PACKTISCH = "true";
const { buildServer } = await import("../apps/api/src/server.ts");
const app = await buildServer();
const spec = app.swagger() as {
  info: Record<string, unknown>;
  paths: Record<string, unknown>;
  components?: Record<string, unknown>;
};
const commerceFeedPath = /^\/api\/v1\/commerce\/channels\/\{channelId\}\/(?:sync|catalog-sync|content-sync|price-sync|stock-sync|lifecycle-sync\/\{stream\})\/(?:snapshots(?:\/.*)?|changes|checkpoints)$/;
type Responses = Record<string, { description?: string; content?: unknown }>;
for (const [path, definition] of Object.entries(spec.paths)) {
  if (!commerceFeedPath.test(path)) continue;
  for (const operation of Object.values(definition as Record<string, { responses?: Responses }>)) {
    const responses = operation.responses;
    if (responses?.["400"] && !responses["410"]) responses["410"] = {
      ...responses["400"],
      description: "The snapshot or cursor expired or its Commerce access context changed. Request a fresh snapshot.",
    };
  }
}
writeFileSync("packages/schemas/openapi.json", JSON.stringify(spec, null, 2));
// The versioned machine API (ADR 0029, CH1.2) as its own document: only
// /api/v1 paths, authenticated by a project API key.
writeFileSync(
  "packages/schemas/openapi-v1.json",
  JSON.stringify(
    {
      ...spec,
      info: { title: "EDS Orbit API v1", version: "1.0.0" },
      paths: Object.fromEntries(
        Object.entries(spec.paths).filter(([path]) =>
          path.startsWith("/api/v1/"),
        ),
      ),
      components: {
        ...spec.components,
        securitySchemes: {
          apiKey: {
            type: "http",
            scheme: "bearer",
            description: "Project API key (ok_…)",
          },
        },
      },
      security: [{ apiKey: [] }],
    },
    null,
    2,
  ),
);
writeFileSync(
  "packages/schemas/openapi-desktop-v1.json",
  JSON.stringify(
    {
      ...spec,
      info: { title: "Orbit Packtisch Desktop API", version: "1.0.0" },
      paths: Object.fromEntries(
        Object.entries(spec.paths).filter(
          ([path]) =>
            path.startsWith("/api/desktop/v1/") ||
            path.startsWith("/api/packtisch-auth/"),
        ),
      ),
      components: { securitySchemes: spec.components?.securitySchemes },
    },
    null,
    2,
  ),
);
await app.close();
