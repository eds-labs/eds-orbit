import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
export { Prisma, PrismaClient };
export type DbTx = Prisma.TransactionClient;
const clients = new Map<string, PrismaClient>();
export function createClient(url: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, max: 10 }),
    log: [],
  });
}
function envClient(key: string): PrismaClient {
  const url = process.env[key];
  if (!url) throw new Error(`${key} is required`);
  let client = clients.get(key);
  if (!client) {
    client = createClient(url);
    clients.set(key, client);
  }
  return client;
}
// Lazy clients keep build/import safe without loading credentials or opening sockets.
export const db = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const c = envClient("DATABASE_URL");
    const v = Reflect.get(c, key);
    return typeof v === "function" ? v.bind(c) : v;
  },
});
export const authDb = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const c = envClient("AUTH_DATABASE_URL");
    const v = Reflect.get(c, key);
    return typeof v === "function" ? v.bind(c) : v;
  },
});
/** One project transaction as the measurement hook sees it (WP4.3). */
export type LockSample = { waitMs: number; holdMs: number };
/**
 * Measurement hook (WP4.3): unset in production. When set, every `scoped()`
 * reports how long it waited for the project lock and how long it held it
 * afterwards. The observer runs in the caller's stack, so it can label the
 * sample with its call site.
 */
export const lockObserver: { observe?: (sample: LockSample) => void } = {};

const commitHooks = new WeakMap<object, Array<() => void>>();
/**
 * Runs `fn` once the `scoped()` transaction that owns `tx` committed, never
 * on rollback (WP4.3 Part B: writers publish real-time changes only after
 * they are visible). Hooks run in order after the lock is released; one
 * that throws does not stop the others or fail the caller. Outside
 * `scoped()` nothing is registered and it returns false: a hook is a
 * notification and must never fail the work it reports.
 */
export function afterCommit(tx: DbTx, fn: () => void): boolean {
  const hooks = commitHooks.get(tx);
  hooks?.push(fn);
  return Boolean(hooks);
}

/**
 * Isolates one part of a scoped transaction, including its commit hooks.
 * PostgreSQL uses the innermost matching savepoint, so callers may nest it.
 */
export async function withSavepoint<T>(
  tx: DbTx,
  work: () => Promise<T>,
  onFailure: (error: unknown) => T | Promise<T>,
): Promise<T> {
  const hooks = commitHooks.get(tx);
  const hookCount = hooks?.length ?? 0;
  await tx.$executeRaw`SAVEPOINT orbit_savepoint`;
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT orbit_savepoint`;
    await tx.$executeRaw`RELEASE SAVEPOINT orbit_savepoint`;
    if (hooks) hooks.length = hookCount;
    return onFailure(error);
  }
  await tx.$executeRaw`RELEASE SAVEPOINT orbit_savepoint`;
  return result;
}

export async function scoped<T>(
  workspaceId: string,
  projectId: string,
  fn: (tx: DbTx) => Promise<T>,
  client: PrismaClient = db,
): Promise<T> {
  if (
    !/^[\da-f-]{36}$/i.test(workspaceId) ||
    !/^[\da-f-]{36}$/i.test(projectId)
  )
    throw new Error("Invalid scope");
  const hooks: Array<() => void> = [];
  const result = await client.$transaction(
    async (tx) => {
      commitHooks.set(tx, hooks);
      await tx.$executeRaw`SELECT set_config('app.workspace_id',${workspaceId},true)`;
      await tx.$executeRaw`SELECT set_config('app.project_id',${projectId},true)`;
      const observe = lockObserver.observe;
      if (!observe) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId + ":" + projectId},0))`;
        return fn(tx);
      }
      const asked = performance.now();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId + ":" + projectId},0))`;
      const held = performance.now();
      try {
        return await fn(tx);
      } finally {
        observe({ waitMs: held - asked, holdMs: performance.now() - held });
      }
    },
    { maxWait: 10000, timeout: 30000 },
  );
  for (const hook of hooks)
    try {
      hook();
    } catch {
      // A hook is a notification; the committed work stands.
    }
  return result;
}
/**
 * A read-only project transaction without the project lock: row-level
 * security applies exactly as in `scoped()`. This serves short-timeout reads,
 * organization quota counts under the organization lock, and bounded business
 * read models whose owner revalidates every resulting action in `scoped()`.
 * A read model may read all of its sources from one transaction snapshot.
 */
export async function scopedRead<T>(
  workspaceId: string,
  projectId: string,
  fn: (tx: DbTx) => Promise<T>,
  client: PrismaClient = db,
  options?: { consistent?: boolean },
): Promise<T> {
  if (
    !/^[\da-f-]{36}$/i.test(workspaceId) ||
    !/^[\da-f-]{36}$/i.test(projectId)
  )
    throw new Error("Invalid scope");
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SELECT set_config('app.workspace_id',${workspaceId},true)`;
      await tx.$executeRaw`SELECT set_config('app.project_id',${projectId},true)`;
      return fn(tx);
    },
    {
      maxWait: 4000,
      timeout: 8000,
      ...(options?.consistent && { isolationLevel: "RepeatableRead" as const }),
    },
  );
}
export function jsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  );
}
export async function closeDatabase() {
  await Promise.all([...clients.values()].map((c) => c.$disconnect()));
  clients.clear();
}
