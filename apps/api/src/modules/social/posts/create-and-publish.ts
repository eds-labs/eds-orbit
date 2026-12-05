import { z } from "zod";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { authorize } from "../../../platform/tenancy/permissions.ts";
import { DomainError } from "../../../shared.ts";
import { sendMode } from "../dispatch/gates.ts";
import { SocialDetailError } from "../errors.ts";
import { SOCIAL_COMPOSE } from "../permissions.ts";
import {
  publicationMedia,
  publicationMediaHash,
  SINGLE_APPROVAL_ORIGIN,
} from "./approval-media.ts";
import { resolveProposed, type ProposedTime } from "./approval.ts";
import { computePackage } from "./package-hash.ts";
import { postInput, resolveContent } from "./posts.ts";

export const publicationInput = z
  .object({
    mode: z.enum(["schedule", "now"]),
    at: z.iso.datetime({ offset: true }).optional(),
    local: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .optional(),
    timeZone: z.string().min(1).max(64).optional(),
    fold: z.enum(["earlier", "later"]).optional(),
  })
  .strict()
  .refine(
    ({ mode, at, local, timeZone, fold }) =>
      mode === "now"
        ? at === undefined &&
          local === undefined &&
          timeZone === undefined &&
          fold === undefined
        : local === undefined
          ? at !== undefined && timeZone === undefined && fold === undefined
          : at === undefined,
    "Use mode now alone, or schedule with either an ISO instant (at) or a local time with optional timeZone and fold.",
  );

export function publicationTime(
  input: z.infer<typeof publicationInput>,
): ProposedTime {
  return input.mode === "now" ? { mode: "now" } : { ...input, mode: "at" };
}

async function requirePublicationProject(tx: DbTx, scope: Scope) {
  authorize(scope, SOCIAL_COMPOSE);
  const project = await tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
    select: { paused: true, timezone: true },
  });
  if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
  return project;
}

/** Resolve exactly what would be stored without creating any post or job. */
export async function preparedPublication(
  tx: DbTx,
  scope: Scope,
  postId: string,
  content: unknown,
  when: ProposedTime,
) {
  const project = await requirePublicationProject(tx, scope);
  const input = postInput.parse(content);
  const schedule = await resolveProposed(tx, scope, when);
  const resolved = await resolveContent(tx, scope, input);
  const errors = resolved
    .map((v) => ({
      accountId: v.account.id,
      issues: v.issues.filter((i) => i.severity === "error"),
    }))
    .filter((v) => v.issues.length);
  if (errors.length)
    throw new SocialDetailError("SOCIAL_VALIDATION_FAILED", 409, {
      variants: errors,
    });
  const snapshots = await publicationMedia(tx, scope, resolved);
  const variants = resolved.map((v, i) => ({
    accountId: v.account.id,
    platform: v.platform,
    handle: v.account.handle,
    body: v.body,
    options: v.options,
    media: snapshots[i].map((item) => {
      if (!item) throw new DomainError("SOCIAL_MEDIA_MISSING", 409);
      return item;
    }),
  }));
  const title = input.title || null;
  const local = schedule?.local ?? null;
  const timeZone = schedule?.timeZone ?? project.timezone;
  const fold = schedule?.fold ?? null;
  const { hash: packageHash } = computePackage(
    {
      id: postId,
      originType: SINGLE_APPROVAL_ORIGIN,
      title,
      scheduleMode: when.mode,
      scheduledAt: schedule?.at ?? null,
      scheduleLocal: local,
      scheduleTimezone: timeZone,
      scheduleFold: fold,
    },
    resolved.map((v) => ({
      id: v.account.id,
      accountId: v.account.id,
      body: v.body,
      platformOptions: v.options,
    })),
    variants.flatMap((v) =>
      v.media.map((item, position) => ({
        variantId: v.accountId,
        position,
        sha256: publicationMediaHash(item),
        altText: item.altText,
      })),
    ),
    resolved.map((v) => v.account),
  );
  return {
    postId,
    packageHash,
    title,
    mode: when.mode,
    at: schedule?.at.toISOString() ?? null,
    local,
    timeZone,
    fold,
    variants,
    validation: {
      valid: true,
      warnings: [
        ...new Set(resolved.flatMap((v) => v.issues.map((i) => i.code))),
      ],
      mode: sendMode(),
    },
  };
}

export type PreparedPublication = Awaited<
  ReturnType<typeof preparedPublication>
>;
