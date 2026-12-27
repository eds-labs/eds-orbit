import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { z } from "zod";
import type {
  commerceAccountInput, commerceChannelInput, commerceInstallationInput, commerceTransition,
} from "../../../../../packages/schemas/src/commerce.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";

export const channelProfileStream = "channel-profile";
type Status = z.infer<typeof commerceTransition>["status"];
type Channel = Awaited<ReturnType<DbTx["commerceChannel"]["findFirstOrThrow"]>>;

export const commerceNotFound = () => new DomainError("NOT_FOUND", 404);
export const commerceConflict = () => new DomainError("COMMERCE_REVISION_CONFLICT", 409);

export async function readInstallation(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.commerceInstallation.findFirst({ where: { ...commerceTenant(scope), id } });
  if (!row) throw commerceNotFound();
  return row;
}

export async function readAccount(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.commercePlatformAccount.findFirst({
    where: { ...commerceTenant(scope), id }, include: { installation: true },
  });
  if (!row) throw commerceNotFound();
  return row;
}

export async function readChannel(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.commerceChannel.findFirst({
    where: { ...commerceTenant(scope), id },
    include: { account: { include: { installation: true } }, sync: true },
  });
  if (!row) throw commerceNotFound();
  return row;
}

export function checkRevision(row: { revision: number }, expected: number) {
  if (row.revision !== expected) throw commerceConflict();
}

function checkTransition(current: string, status: Status, parent?: string) {
  if (current === status) return false;
  if (current === "archived" || (status === "active" && parent !== undefined && parent !== "active"))
    throw new DomainError("COMMERCE_STATE_UNAVAILABLE", 409);
  return true;
}

export const channelPayload = (channel: Channel) => ({
  id: channel.id, accountRef: channel.accountId, name: channel.name,
  externalChannelId: channel.externalChannelId, kind: channel.kind, locale: channel.locale,
  currency: channel.currency, status: channel.status, revision: channel.revision,
});

export async function recordProfile(tx: DbTx, channel: Channel) {
  await tx.commerceChannelChange.create({ data: {
    ...commerceTenant(channel),
    channelId: channel.id,
    stream: channelProfileStream,
    revision: channel.revision,
    operation: channel.status === "active" ? "upsert" : "tombstone",
    ...(channel.status === "active" ? { payload: channelPayload(channel) } : {}),
  } });
}

export async function createInstallation(tx: DbTx, scope: Scope, input: z.infer<typeof commerceInstallationInput>) {
  const row = await tx.commerceInstallation.create({ data: { ...commerceTenant(scope), ...input } });
  await audit(tx, scope, "commerce.installation.created", row.id);
  return row;
}

export async function createAccount(tx: DbTx, scope: Scope, input: z.infer<typeof commerceAccountInput>) {
  const installation = await readInstallation(tx, scope, input.installationId);
  if (installation.status === "archived") throw new DomainError("COMMERCE_STATE_UNAVAILABLE", 409);
  try {
    const row = await tx.commercePlatformAccount.create({ data: { ...commerceTenant(scope), ...input } });
    await audit(tx, scope, "commerce.account.created", row.id, { installationId: row.installationId });
    return row;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw new DomainError("COMMERCE_IDENTITY_CONFLICT", 409);
    throw error;
  }
}

export async function createChannel(tx: DbTx, scope: Scope, input: z.infer<typeof commerceChannelInput>) {
  const account = await readAccount(tx, scope, input.accountId);
  if ([account.status, account.installation.status].includes("archived"))
    throw new DomainError("COMMERCE_STATE_UNAVAILABLE", 409);
  try {
    const row = await tx.commerceChannel.create({ data: { ...commerceTenant(scope), ...input } });
    await recordProfile(tx, row);
    await audit(tx, scope, "commerce.channel.created", row.id, { accountId: row.accountId });
    return row;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw new DomainError("COMMERCE_IDENTITY_CONFLICT", 409);
    throw error;
  }
}

type RecordKind = "installation" | "account" | "channel";
export async function transitionRecord(tx: DbTx, scope: Scope, kind: RecordKind, id: string, input: z.infer<typeof commerceTransition>) {
  const { status, expectedRevision } = input;
  const tenant = commerceTenant(scope);
  const data = { status, revision: { increment: 1 } } as const;
  const row = kind === "installation" ? await readInstallation(tx, scope, id)
    : kind === "account" ? await readAccount(tx, scope, id) : await readChannel(tx, scope, id);
  checkRevision(row, expectedRevision);
  const parent = "account" in row ? (row.account.installation.status === "active" ? row.account.status : "inactive")
    : "installation" in row ? row.installation.status : undefined;
  if (!checkTransition(row.status, status, parent)) return row;
  if (status === "archived" && (kind === "installation"
    ? await tx.commercePlatformAccount.count({ where: { ...tenant, installationId: id, status: "active" } })
    : kind === "account" && await tx.commerceChannel.count({ where: { ...tenant, accountId: id, status: "active" } })))
    throw new DomainError("COMMERCE_ACTIVE_CHILDREN", 409);
  if (kind === "installation") {
    await tx.commerceInstallation.updateMany({ where: { ...tenant, id }, data });
  } else if (kind === "account") {
    await tx.commercePlatformAccount.updateMany({ where: { ...tenant, id }, data });
  } else {
    const channel = await tx.commerceChannel.update({
      where: { id, ...tenant },
      // Keep the previous cursor usable for the withdrawal. Activation
      // starts a fresh feed generation and requires a new snapshot.
      data: { ...data, ...(status === "active" && { accessRevision: { increment: 1 } }) },
    });
    await recordProfile(tx, channel);
  }
  await audit(tx, scope, `commerce.${kind}.status`, id, { status, previous: row.status });
  return { id, status, revision: row.revision + 1 };
}
