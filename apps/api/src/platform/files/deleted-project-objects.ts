import { createHash } from "node:crypto";
import { authDb, Prisma } from "../../../../../packages/db/src/index.ts";
import { externalFileBucket } from "./files.ts";
import { s3Store } from "./s3.ts";

const RETRY_MS = 60_000;
const BATCH_SIZE = 10;

/** Bind pending purges to the bucket used at deletion, allowing key rotation. */
function storageTarget(
  bucket: NonNullable<ReturnType<typeof externalFileBucket>>,
) {
  return createHash("sha256")
    .update(JSON.stringify([bucket.endpoint, bucket.bucket]))
    .digest("hex");
}

export function projectObjectStorageTarget() {
  const bucket = externalFileBucket();
  return bucket ? storageTarget(bucket) : null;
}

/** Bounded, idempotent cleanup that can run after the project row is gone. */
export async function purgeDeletedProjectObjects(workspaces?: string[]) {
  const bucket = externalFileBucket();
  if (!bucket || workspaces?.length === 0) return;
  const now = new Date();
  const tenantFilter = workspaces
    ? Prisma.sql`AND o."workspaceId" IN (${Prisma.join(workspaces.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  const objects = await authDb.$queryRaw<
    { key: string; nextAttemptAt: Date }[]
  >`
    SELECT o.key, o."nextAttemptAt"
    FROM public."DeletedProjectObject" o
    WHERE o."storageTarget" = ${storageTarget(bucket)} AND o."nextAttemptAt" <= ${now}
      AND NOT EXISTS (SELECT 1 FROM public."Project" p WHERE p.id = o."projectId")
      ${tenantFilter}
    ORDER BY o."nextAttemptAt"
    LIMIT ${BATCH_SIZE}
  `;
  const store = s3Store(bucket);
  await Promise.all(
    objects.map(async ({ key, nextAttemptAt }) => {
      const claim = await authDb.deletedProjectObject.updateMany({
        where: { key, nextAttemptAt },
        data: { nextAttemptAt: new Date(+now + RETRY_MS) },
      });
      if (!claim.count) return;
      try {
        await store.delete(key);
      } catch {
        console.error("Project file cleanup failed; the worker will retry.");
        return;
      }
      await authDb.deletedProjectObject.deleteMany({ where: { key } });
    }),
  );
}
