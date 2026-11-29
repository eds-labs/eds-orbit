// Synthetic ChatKit browser fixture. Run with Node --import tsx; no worker or provider.
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
const root = process.cwd();
if (existsSync(".runtime/chatkit-e2e-user.json"))
  throw Error(
    "Stop the existing ChatKit fixture before creating another account",
  );
if (process.env.CHATKIT_E2E !== "true" || process.env.EXECUTION_MODE !== "test")
  throw Error("Explicit local ChatKit E2E configuration required");
const { loadWorktreeTestEnv } = await import(
  root + "/scripts/test-database.ts"
);
loadWorktreeTestEnv();
process.env.QUEUE_NAMESPACE += "-chatkit-e2e";
process.env.PUBLISHER_INSTANCE_ID += "-chatkit-e2e";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_DATABASE_URL = process.env.TEST_AUTH_DATABASE_URL;
process.env.MIGRATION_DATABASE_URL = process.env.TEST_MIGRATION_DATABASE_URL;
const target = new URL(process.env.DATABASE_URL);
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
  !target.pathname.startsWith("/orbit_test_")
)
  throw Error("Isolated local worktree test DB required");
for (const name of Object.keys(process.env))
  if (/^(OPENAI|ANTHROPIC)_/.test(name)) delete process.env[name];
Object.assign(process.env, {
  APP_ORIGIN: "http://localhost:4340",
  AUTH_BASE_URL: "http://localhost:4340",
  ORBIT_CHATKIT: "true",
  ORBIT_PERSONAL_ASSISTANT: "true",
  ORBIT_VOICE: "false",
  EXECUTION_MODE: "test",
  LOG_LEVEL: "silent",
});
delete process.env.ORBIT_CHATKIT_DOMAIN_KEY;
const { buildServer } = await import(root + "/apps/api/src/server.ts");
const { makeAuth } = await import(root + "/apps/api/src/auth.ts");
const { authDb, closeDatabase } = await import(
  root + "/packages/db/src/index.ts"
);
const { chatScoped } = await import(
  root + "/apps/api/src/platform/assistant/chat.ts"
);
const { ensurePersonalSpace } = await import(
  root + "/apps/api/src/platform/assistant/personal-space.ts"
);
const { moduleRegistry } = await import(
  root + "/apps/api/src/modules/registry.ts"
);
const app = await buildServer();
const email = `chatkit-browser-${randomUUID()}@example.invalid`,
  password = randomBytes(24).toString("base64url");
const user = (
  await makeAuth().api.signUpEmail({
    body: { email, password, name: "ChatKit Synthetic Owner" },
  })
).user;
const workspace = await authDb.workspace.create({
  data: {
    name: "ChatKit acceptance",
    members: {
      create: { userId: user.id, role: "owner", assistantEnabled: true },
    },
  },
});
const project = await authDb.project.create({
  data: {
    workspaceId: workspace.id,
    name: "ChatKit Synthetic Project",
    members: { create: { userId: user.id, role: "owner" } },
  },
});
const personal = await ensurePersonalSpace(
  workspace.id,
  user.id,
  moduleRegistry(),
);
await authDb.organizationAiBudget.create({
  data: {
    workspaceId: workspace.id,
    monthlyMicros: 10000000n,
    assistantPerUserMonthlyMicros: 1000000n,
    updatedBy: user.id,
  },
});
const ids = {};
for (const [kind, projectId] of [
  ["project", project.id],
  ["personal", personal.projectId],
]) {
  const scope = {
    workspaceId: workspace.id,
    projectId,
    userId: user.id,
    role: "owner",
  };
  ids[kind] = randomUUID();
  await chatScoped(scope, async (tx) => {
    await tx.chatConversation.create({
      data: {
        id: ids[kind],
        workspaceId: workspace.id,
        projectId,
        userId: user.id,
        title: `${kind} saved chat`,
      },
    });
    await tx.chatMessage.create({
      data: {
        workspaceId: workspace.id,
        projectId,
        userId: user.id,
        conversationId: ids[kind],
        sequence: 1,
        role: "assistant",
        text: "## Klarer Überblick\n\nDie gespeicherte Antwort ist weiter verfügbar.\n\n- **Status:** bereit\n- Nächster Schritt: Entwurf prüfen\n\n```ts\nconst ready = true;\n```",
        cards: [
          {
            kind: "source",
            id: randomUUID(),
            label: "Synthetische Quelle",
            href: `/p/${projectId}/knowledge`,
          },
        ],
      },
    });
  });
}
mkdirSync(".runtime", { recursive: true });
writeFileSync(
  ".runtime/chatkit-e2e-user.json",
  JSON.stringify({
    email,
    password,
    projectId: project.id,
    personalId: personal.projectId,
    workspaceId: workspace.id,
    userId: user.id,
    conversations: ids,
  }),
  { mode: 0o600 },
);
// No worker/provider is started. Complete only runs in this synthetic workspace.
let running = false;
const fixtureTimer = setInterval(async () => {
  if (running) return;
  running = true;
  try {
    for (const projectId of [project.id, personal.projectId])
      await chatScoped(
        {
          workspaceId: workspace.id,
          projectId,
          userId: user.id,
          role: "owner",
        },
        async (tx) => {
          const runs = await tx.chatRun.findMany({
            where: {
              workspaceId: workspace.id,
              projectId,
              status: { in: ["queued", "running"] },
            },
          });
          for (const run of runs) {
            const age = Date.now() - run.createdAt.getTime();
            if (age < 5000) {
              await tx.chatRun.update({
                where: { id: run.id },
                data: {
                  status: "running",
                  partialText: "**Synthetische Antwort** wird geladen…",
                  sequence: { increment: 1 },
                },
              });
              continue;
            }
            const seq = await tx.chatMessage.count({
              where: { conversationId: run.conversationId },
            });
            await tx.chatMessage.create({
              data: {
                workspaceId: workspace.id,
                projectId,
                userId: user.id,
                conversationId: run.conversationId,
                sequence: seq + 1,
                role: "assistant",
                text: "**Synthetische Antwort**\n\nDer Test ist abgeschlossen. Kein KI-Anbieter wurde aufgerufen.",
                cards: [],
              },
            });
            await tx.chatRun.update({
              where: { id: run.id },
              data: {
                status: "succeeded",
                sequence: { increment: 1 },
                partialText: "",
              },
            });
          }
        },
      );
  } catch (e) {
    console.error("Fixture completion failed:", e.name);
  } finally {
    running = false;
  }
}, 800);
await app.listen({ port: 4341, host: "127.0.0.1" });
console.log("Isolated ChatKit fixture API ready on 4341; no provider/worker");

let closing = false;
async function cleanup() {
  if (closing) return;
  closing = true;
  clearInterval(fixtureTimer);
  await app.close();
  await authDb.workspace.delete({ where: { id: workspace.id } });
  await authDb.user.delete({ where: { id: user.id } });
  await closeDatabase();
  rmSync(".runtime/chatkit-e2e-user.json", { force: true });
  process.exit(0);
}
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
