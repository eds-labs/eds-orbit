import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  partnerLegacyApply,
  partnerLegacyPreview,
  partnerLegacyResult,
  partnerNumberingSettings,
  type PartnerLegacyApply,
  type PartnerLegacyPreview,
  type PartnerLegacyResult,
  type PartnerNumberingSettings,
} from "../../../../../packages/schemas/src/partner-numbering.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../shared.ts";
import type { RouteContext } from "../http/routes.ts";

type NumberingOwner = {
  counter: Prisma.Sql;
  profiles: Prisma.Sql;
  configAction: string;
  assignmentAction: string;
};

const defaultFormat = { prefix: "", width: 1, version: 1 };

export function freezePartnerNumber(
  value: number,
  { formatPrefix, formatWidth }: { formatPrefix: string; formatWidth: number },
): string | null {
  if (!formatPrefix && formatWidth === 1) return null;
  const padded = String(value).padStart(formatWidth, "0");
  return formatPrefix ? `${formatPrefix}-${padded}` : padded;
}

async function currentFormat(tx: DbTx, s: Scope, owner: NumberingOwner) {
  const [record] = await tx.$queryRaw<PartnerNumberingSettings[]>`
    SELECT "formatPrefix" AS prefix, "formatWidth" AS width, "formatVersion" AS version
      FROM ${owner.counter}
     WHERE ("workspaceId", "projectId") = (${s.workspaceId}::uuid, ${s.projectId}::uuid)
  `;
  return record ?? defaultFormat;
}

async function updateFormat(
  tx: DbTx,
  s: Scope,
  owner: NumberingOwner,
  { prefix, width, version }: PartnerNumberingSettings,
) {
  const [record] = await tx.$queryRaw<PartnerNumberingSettings[]>`
    INSERT INTO ${owner.counter} ("workspaceId", "projectId", "lastNumber", "formatPrefix", "formatWidth", "formatVersion")
    SELECT ${s.workspaceId}::uuid, ${s.projectId}::uuid, 0, ${prefix}, ${width}::int, 2
     WHERE ${version}::int = 1 OR EXISTS (
       SELECT 1 FROM ${owner.counter}
        WHERE ("workspaceId", "projectId") = (${s.workspaceId}::uuid, ${s.projectId}::uuid)
     )
    ON CONFLICT ("projectId") DO UPDATE
       SET "formatPrefix" = EXCLUDED."formatPrefix",
           "formatWidth" = EXCLUDED."formatWidth",
           "formatVersion" = ${owner.counter}."formatVersion" + 1
     WHERE ${owner.counter}."workspaceId" = ${s.workspaceId}::uuid
       AND ${owner.counter}."formatVersion" = ${version}::int
    RETURNING "formatPrefix" AS prefix, "formatWidth" AS width, "formatVersion" AS version
  `;
  if (!record) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, s, owner.configAction, s.projectId, {
    fields: ["formatPrefix", "formatWidth"],
  });
  return record;
}

type ProfileNumberView = {
  id: string;
  number: number;
  displayNumber: string;
  legacyNumber: string | null;
  version: number;
};

function frequencies<T>(values: T[]): Map<T, number> {
  const result = new Map<T, number>();
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
  return result;
}

async function loadLegacyPreview(
  tx: DbTx,
  s: Scope,
  owner: NumberingOwner,
  { entries }: PartnerLegacyPreview,
): Promise<PartnerLegacyResult> {
  const profileNumbers = frequencies(
    entries.map((entry) => entry.profileNumber),
  );
  const legacyNumbers = frequencies(entries.map((entry) => entry.legacyNumber));
  const profiles = await tx.$queryRaw<ProfileNumberView[]>`
    SELECT id, number, COALESCE("formattedNumber", number::text) AS "displayNumber", "legacyNumber", version
      FROM ${owner.profiles}
     WHERE ("workspaceId", "projectId") = (${s.workspaceId}::uuid, ${s.projectId}::uuid)
       AND (number IN (${Prisma.join([...profileNumbers.keys()])})
         OR "legacyNumber" IN (${Prisma.join([...legacyNumbers.keys()])}))
  `;
  const byNumber = new Map(
    profiles.map((profile) => [profile.number, profile]),
  );
  const aliasOwners = new Map(
    profiles
      .filter(({ legacyNumber }) => legacyNumber !== null)
      .map((profile) => [profile.legacyNumber, profile.id]),
  );
  return {
    rows: entries.map((entry) => {
      const current = byNumber.get(entry.profileNumber);
      const ownerId = aliasOwners.get(entry.legacyNumber);
      let status: PartnerLegacyResult["rows"][number]["status"] = "ready";
      if (!current) status = "missing";
      else if ((profileNumbers.get(entry.profileNumber) ?? 0) > 1)
        status = "duplicate_profile";
      else if (
        (legacyNumbers.get(entry.legacyNumber) ?? 0) > 1 ||
        (ownerId && ownerId !== current.id)
      )
        status = "duplicate_number";
      else if (current.legacyNumber === entry.legacyNumber)
        status = "unchanged";
      else if (current.legacyNumber) status = "assigned";
      return {
        ...entry,
        profileId: current?.id ?? null,
        displayNumber: current?.displayNumber ?? null,
        version: current?.version ?? null,
        status,
      };
    }),
  };
}

async function applyLegacyNumbers(
  tx: DbTx,
  s: Scope,
  owner: NumberingOwner,
  input: PartnerLegacyApply,
) {
  // Lock only alias imports for the exact owning project and domain. Profile edits
  // keep their optimistic version checks and can still invalidate a reviewed row.
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${owner.assignmentAction + ":" + s.projectId}, 0))
  `;
  const expectedVersion = new Map(
    input.entries.map((entry) => [entry.profileNumber, entry]),
  );
  const preview = await loadLegacyPreview(tx, s, owner, {
    entries: input.entries.map(({ profileNumber, legacyNumber }) => ({
      profileNumber,
      legacyNumber,
    })),
  });
  const result: PartnerLegacyResult = {
    rows: preview.rows.map((row) => {
      const expected = expectedVersion.get(row.profileNumber);
      if (
        (row.status === "ready" || row.status === "unchanged") &&
        (row.profileId !== expected?.profileId ||
          (row.status === "ready" && row.version !== expected?.version))
      )
        return { ...row, status: "version_conflict" };
      return row;
    }),
  };
  if (
    result.rows.some(
      ({ status }) => status !== "ready" && status !== "unchanged",
    )
  )
    return result;
  for (const row of result.rows) {
    if (row.status !== "ready") continue;
    const updated = await tx.$executeRaw`
      UPDATE ${owner.profiles}
         SET "legacyNumber" = ${row.legacyNumber}, version = version + 1
       WHERE ("workspaceId", "projectId", id, version) =
         (${s.workspaceId}::uuid, ${s.projectId}::uuid, ${row.profileId}::uuid, ${row.version}::int)
         AND "legacyNumber" IS NULL
    `;
    if (updated !== 1) throw new DomainError("VERSION_CONFLICT", 409);
    await audit(tx, s, owner.assignmentAction, row.profileId!, {
      fields: ["legacyNumber"],
    });
    row.status = "applied";
    row.version = row.version! + 1;
  }
  return result;
}

function route(
  response: z.ZodType,
  request?: z.ZodType,
): RouteShorthandOptions {
  function jsonSchema(schema: z.ZodType, io: "input" | "output") {
    const { $schema, ...contract } = z.toJSONSchema(schema, {
      target: "draft-7",
      io,
    });
    return contract;
  }
  return {
    config: { openApiResponse: "declared" },
    ...(request && { bodyLimit: 32_768 }),
    schema: {
      ...(request && { body: jsonSchema(request, "input") }),
      response: { 200: jsonSchema(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export function registerPartnerNumberingRoutes(
  app: RouteContext["app"],
  path: string,
  owner: NumberingOwner,
  authorized: (
    req: FastifyRequest,
    task: (tx: DbTx, scope: Scope) => Promise<unknown>,
  ) => Promise<unknown>,
) {
  app.get(path, route(partnerNumberingSettings), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return authorized(req, (tx, s) => currentFormat(tx, s, owner));
  });
  app.patch(
    path,
    route(partnerNumberingSettings, partnerNumberingSettings),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return authorized(req, (tx, s) =>
        updateFormat(tx, s, owner, partnerNumberingSettings.parse(req.body)),
      );
    },
  );
  app.post(
    path + "/legacy-preview",
    route(partnerLegacyResult, partnerLegacyPreview),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return authorized(req, (tx, s) =>
        loadLegacyPreview(tx, s, owner, partnerLegacyPreview.parse(req.body)),
      );
    },
  );
  app.post(
    path + "/legacy-apply",
    route(partnerLegacyResult, partnerLegacyApply),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return authorized(req, (tx, s) =>
        applyLegacyNumbers(tx, s, owner, partnerLegacyApply.parse(req.body)),
      );
    },
  );
}
