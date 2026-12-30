/** Read saved test documents through the previously accepted application code. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const previous = process.env.AP04_UX_ROLLBACK_ROOT;
if (!previous || process.env.EXECUTION_MODE !== "test" ||
  process.env.ENABLE_EXTERNAL_WRITES !== "false") {
  throw new Error("The rollback probe requires an isolated AP04-UX test run");
}
for (const key of ["DATABASE_URL", "AUTH_DATABASE_URL"]) {
  const url = new URL(process.env[key]!);
  if (url.hostname !== "127.0.0.1" || url.port !== "55432" ||
    !url.pathname.startsWith("/orbit_test_ap04_ux_shipping_"))
    throw new Error("Expected the dedicated AP04-UX PostgreSQL fixture");
}
const commit = execFileSync("git", ["-C", previous, "rev-parse", "--short=8", "HEAD"], { encoding: "utf8" }).trim();
if (commit !== "bd35397b") throw new Error("The compatible rollback artifact is bd35397b");

const input = JSON.parse(readFileSync(0, "utf8")) as {
  projectId: string; cookie: string; paths: string[];
};
if (input.paths.some((path) => !path.startsWith("/") || path.startsWith("//")))
  throw new Error("Only project-relative API read paths are allowed");
const { buildServer } = await import(pathToFileURL(resolve(previous, "apps/api/src/server.ts")).href);
const { closeDatabase } = await import(pathToFileURL(resolve(previous, "packages/db/src/index.ts")).href);
const app = await buildServer();
try {
  const response = [];
  for (const path of input.paths) {
    const result = await app.inject({
      method: "GET",
      url: `/api/projects/${input.projectId}${path}`,
      headers: { origin: process.env.APP_ORIGIN!, cookie: input.cookie },
    });
    response.push({
      status: result.statusCode,
      sha256: createHash("sha256").update(result.rawPayload).digest("hex"),
    });
  }
  process.stdout.write(JSON.stringify(response));
} finally {
  try {
    await app.close();
  } finally {
    await closeDatabase();
  }
}
