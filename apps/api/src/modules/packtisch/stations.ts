import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Config } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  packId,
  type packRouteInput,
  type packStationInput,
} from "../../../../../packages/schemas/src/packtisch.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { projectMembership } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleMembers } from "../../platform/tenancy/module-members.ts";
import { SALES_READ, SALES_SETTINGS, SALES_WRITE } from "../sales/contract.ts";
import { INVENTORY_READ } from "../inventory/contract.ts";
import { LOGISTICS_READ } from "../logistics/contract.ts";
import { resolveShippingMethodForShipment } from "../logistics/contract.ts";
import { packTenant } from "../../platform/packtisch/assignments.ts";
import { packtischActor } from "../../platform/packtisch/oauth.ts";

const digest = (credential: string) =>
  createHash("sha256").update(credential).digest("hex");
const newCredential = () => randomBytes(32).toString("base64url");
function matches(value: string, stored: string | null) {
  return (
    !!stored &&
    /^[a-f0-9]{64}$/.test(stored) &&
    timingSafeEqual(
      Buffer.from(digest(value), "hex"),
      Buffer.from(stored, "hex"),
    )
  );
}

export async function desktopScope(
  req: FastifyRequest,
  config: Config,
  project: unknown,
): Promise<Scope> {
  const userId = await packtischActor(req, config);
  const projectId = packId.parse(project);
  const member = await projectMembership(projectId, userId);
  if (!member?.role || member.archivedAt)
    throw new DomainError("NOT_FOUND", 404);
  return {
    workspaceId: member.workspaceId,
    projectId,
    userId,
    role: member.role,
    ...(member.moduleRoles ? { moduleRoles: member.moduleRoles } : {}),
  };
}

export async function requirePackModules(tx: DbTx, s: Scope, write = false) {
  await assertModuleEnabled(tx, s, "packtisch");
  authorize(moduleScope(s, "sales"), write ? SALES_WRITE : SALES_READ);
  authorize(moduleScope(s, "inventory"), INVENTORY_READ);
  authorize(moduleScope(s, "logistics"), LOGISTICS_READ);
}

export async function requirePackSettings(tx: DbTx, s: Scope) {
  await assertModuleEnabled(tx, s, "packtisch");
  authorize(moduleScope(s, "sales"), SALES_SETTINGS);
}

async function liveStation(tx: DbTx, s: Scope, id: string) {
  const result = await tx.packWorkstation.findFirst({
    where: { ...packTenant(s), id, enabled: true },
  });
  if (!result) throw new DomainError("NOT_FOUND", 404);
  return result;
}

async function stationRole(tx: DbTx, s: Scope, stationId: string) {
  const grant = await tx.packStationGrant.findFirst({
    where: { ...packTenant(s), stationId, userId: s.userId },
  });
  if (grant?.role !== "operator" && grant?.role !== "supervisor")
    throw new DomainError("NOT_FOUND", 404);
  return grant.role;
}

export async function stationBinding(tx: DbTx, s: Scope, req: FastifyRequest) {
  const id = packId.safeParse(req.headers["x-orbit-pack-device"]);
  const credential = req.headers["x-orbit-pack-credential"];
  if (
    !id.success ||
    typeof credential !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(credential)
  )
    throw new DomainError("PACKTISCH_DEVICE_REQUIRED", 401);
  const device = await tx.packDevice.findFirst({
    where: {
      ...packTenant(s),
      id: id.data,
      revokedAt: null,
      activatedAt: { not: null },
    },
  });
  if (!device || !matches(credential, device.credentialHash))
    throw new DomainError("PACKTISCH_DEVICE_REQUIRED", 401);
  const station = await liveStation(tx, s, device.stationId);
  const role = await stationRole(tx, s, station.id);
  return { deviceId: device.id, station, role };
}
export type StationBinding = Awaited<ReturnType<typeof stationBinding>>;

export async function listPackStations(tx: DbTx, s: Scope) {
  const scope = packTenant(s);
  const [stations, routes, held] = await Promise.all([
    tx.packWorkstation.findMany({
      where: scope,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    tx.packPilotRoute.findMany({ where: scope, orderBy: { id: "asc" } }),
    tx.packTask.findMany({
      where: { ...scope, status: { in: ["ready", "claimed", "review"] } },
      select: { id: true, orderId: true, warehouseId: true, status: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  const [devices, grants, sessions, members, warehouses, methods] = await Promise.all([
    tx.packDevice.findMany({
      where: scope,
      select: {
        id: true,
        stationId: true,
        label: true,
        activatedAt: true,
        revokedAt: true,
        lastSeenAt: true,
        appVersion: true,
        enrollmentEnds: true,
      },
    }),
    tx.packStationGrant.findMany({
      where: scope,
      select: { stationId: true, userId: true, role: true },
    }),
    tx.packSession.findMany({
      where: { ...scope, status: { in: ["active", "paused", "checked"] } },
      select: {
        stationId: true,
        orderId: true,
        status: true,
        leaseUntil: true,
      },
    }),
    moduleMembers(s, "packtisch"),
    tx.inventoryWarehouse.findMany({
      where: scope,
      select: { id: true, code: true, name: true, siteLabel: true, active: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    tx.logisticsShippingMethod.findMany({
      where: scope,
      select: { id: true, code: true, name: true, active: true, labelFormat: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  ]);
  const fresh = new Date(Date.now() - 90_000);
  return {
    routes,
    held,
    members,
    warehouses,
    methods,
    stations: stations.map((station) => {
      const stationDevices = devices.filter((d) => d.stationId === station.id);
      return {
        ...station,
        devices: stationDevices,
        grants: grants.filter((g) => g.stationId === station.id),
        current: sessions.filter((session) => session.stationId === station.id),
        online:
          station.enabled &&
          stationDevices.some(
            (device) =>
              !device.revokedAt &&
              device.lastSeenAt &&
              device.lastSeenAt > fresh,
          ),
      };
    }),
  };
}

export async function savePackStation(
  tx: DbTx,
  s: Scope,
  id: string | undefined,
  input: z.infer<typeof packStationInput>,
) {
  const scope = packTenant(s);
  const warehouse = await tx.inventoryWarehouse.findFirst({
    where: { ...scope, id: input.warehouseId, active: true },
    select: { siteLabel: true },
  });
  if (!warehouse) throw new DomainError("NOT_FOUND", 404);
  if (warehouse.siteLabel && warehouse.siteLabel !== input.site)
    throw new DomainError("PACKTISCH_WORKSTATION_SITE_MISMATCH", 409);
  const { expectedRevision, grants, ...values } = input;
  const previous = id
    ? await tx.packStationGrant.findMany({ where: { ...scope, stationId: id } })
    : [];
  const eligible = new Set((await moduleMembers(s, "packtisch")).map(({ userId }) => userId));
  for (const grant of grants) {
    if (previous.some((item) => item.userId === grant.userId && item.role === grant.role))
      continue;
    const member = await projectMembership(s.projectId, grant.userId);
    if (
      !eligible.has(grant.userId) || !member?.role ||
      member.archivedAt ||
      member.workspaceId !== s.workspaceId
    )
      throw new DomainError("PACKTISCH_GRANT_MEMBER_REQUIRED", 409);
  }
  const removed = previous.filter((item) => !grants.some((grant) => grant.userId === item.userId));
  if (id) {
    const existing = await tx.packWorkstation.findFirst({
      where: { ...scope, id },
    });
    if (!existing) throw new DomainError("NOT_FOUND", 404);
    if (existing.revision !== expectedRevision)
      throw new DomainError("PACKTISCH_REVISION_CHANGED", 409);
    if (
      existing.warehouseId !== input.warehouseId &&
      (await tx.packSession.count({
        where: {
          ...scope,
          stationId: id,
          status: { in: ["active", "paused", "checked"] },
        },
      }))
    )
      throw new DomainError("PACKTISCH_STATION_HAS_SESSION", 409);
    await tx.packWorkstation.update({
      where: { id },
      data: { ...values, revision: { increment: 1 } },
    });
    const disabling = existing.enabled && !values.enabled;
    if (disabling || removed.length) {
      await tx.packSession.updateMany({
        where: {
          ...scope,
          stationId: id,
          status: { in: ["active", "checked"] },
          ...(disabling ? {} : { userId: { in: removed.map(({ userId }) => userId) } }),
        },
        data: {
          status: "paused",
          leaseUntil: new Date(),
          generation: { increment: 1 },
          revision: { increment: 1 },
        },
      });
    }
  } else {
    id = randomUUID();
    await tx.packWorkstation.create({ data: { ...scope, ...values, id } });
  }
  await tx.packStationGrant.deleteMany({ where: { ...scope, stationId: id } });
  if (grants.length)
    await tx.packStationGrant.createMany({
      data: grants.map((grant) => ({ ...scope, ...grant, stationId: id! })),
    });
  const grantChanges = [
    ...grants.flatMap(({ userId, role }) => {
      const priorRole = previous.find((item) => item.userId === userId)?.role ?? null;
      return priorRole === role ? [] : [{ userId, priorRole, role }];
    }),
    ...removed.map(({ userId, role }) => ({ userId, priorRole: role, role: null })),
  ];
  await audit(tx, s, "packtisch.station.saved", id, {
    enabled: values.enabled,
    ...(grantChanges.length && { grantChanges }),
  });
  return { id };
}

export async function savePackRoute(
  tx: DbTx,
  s: Scope,
  input: z.infer<typeof packRouteInput>,
) {
  const scope = packTenant(s);
  const { warehouseId, methodId, enabled, expectedRevision } = input;
  const previous = await tx.packPilotRoute.findFirst({
    where: { ...scope, warehouseId, methodId },
  });
  if (previous?.revision !== expectedRevision)
    throw new DomainError("PACKTISCH_REVISION_CHANGED", 409);
  if (enabled) {
    const [warehouse, method] = await Promise.all([
      tx.inventoryWarehouse.findFirst({
        where: { ...scope, id: warehouseId, active: true },
        select: { id: true },
      }),
      tx.logisticsShippingMethod.findFirst({
        where: { ...scope, id: methodId, active: true },
        select: { version: true },
      }),
    ]);
    if (!warehouse || !method) throw new DomainError("NOT_FOUND", 404);
    const snapshot = await resolveShippingMethodForShipment(
      tx,
      s,
      methodId,
      method.version,
    );
    if (snapshot.environment !== "manual" || snapshot.labelFormat !== "pdf")
      throw new DomainError("PACKTISCH_MANUAL_PDF_REQUIRED", 409);
  }
  const route = previous
    ? await tx.packPilotRoute.update({
        where: { id: previous.id },
        data: { enabled, revision: { increment: 1 } },
      })
    : await tx.packPilotRoute.create({
        data: { ...scope, id: randomUUID(), warehouseId, methodId, enabled },
      });
  await audit(tx, s, "packtisch.route.saved", route.id, { enabled });
  return route;
}

export async function invitePackDevice(
  tx: DbTx,
  s: Scope,
  stationId: string,
  label: string,
) {
  await liveStation(tx, s, stationId);
  const code = newCredential();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const device = await tx.packDevice.create({
    data: {
      ...packTenant(s),
      id: randomUUID(),
      stationId,
      label,
      enrollmentHash: digest(code),
      enrollmentEnds: expiresAt,
    },
  });
  await audit(tx, s, "packtisch.device.invited", device.id, { stationId });
  return { deviceId: device.id, code, expiresAt: expiresAt.toISOString() };
}

export async function rotatePackDeviceInvitation(tx: DbTx, s: Scope, id: string) {
  const scope = packTenant(s);
  const pending = { ...scope, id, activatedAt: null, revokedAt: null };
  const device = await tx.packDevice.findFirst({
    where: pending,
    select: { stationId: true },
  });
  if (!device) throw new DomainError("NOT_FOUND", 404);
  await liveStation(tx, s, device.stationId);
  const code = newCredential();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const rotated = await tx.packDevice.updateMany({
    where: pending,
    data: { enrollmentHash: digest(code), enrollmentEnds: expiresAt },
  });
  if (rotated.count !== 1) throw new DomainError("NOT_FOUND", 404);
  await audit(tx, s, "packtisch.device.invitation_rotated", id, { stationId: device.stationId });
  return { deviceId: id, code, expiresAt: expiresAt.toISOString() };
}

export async function revokePackDevice(tx: DbTx, s: Scope, id: string) {
  const device = await tx.packDevice.findFirst({
    where: { ...packTenant(s), id },
  });
  if (!device) throw new DomainError("NOT_FOUND", 404);
  if (!device.revokedAt) {
    await tx.packDevice.update({
      where: { id },
      data: {
        revokedAt: new Date(),
        credentialHash: null,
        enrollmentHash: null,
      },
    });
    await tx.packSession.updateMany({
      where: {
        ...packTenant(s),
        deviceId: id,
        status: { in: ["active", "checked"] },
      },
      data: {
        status: "paused",
        leaseUntil: new Date(),
        generation: { increment: 1 },
        revision: { increment: 1 },
      },
    });
    await audit(tx, s, "packtisch.device.revoked", id);
  }
  return { id };
}

export async function enrollPackDevice(
  tx: DbTx,
  s: Scope,
  deviceId: string,
  code: string,
  expectedStationId?: string,
) {
  const device = await tx.packDevice.findFirst({
    where: {
      ...packTenant(s),
      id: deviceId,
      ...(expectedStationId && { stationId: expectedStationId }),
      revokedAt: null,
      activatedAt: null,
      enrollmentEnds: { gt: new Date() },
    },
  });
  if (!device || !matches(code, device.enrollmentHash))
    throw new DomainError("NOT_FOUND", 404);
  await liveStation(tx, s, device.stationId);
  await stationRole(tx, s, device.stationId);
  const credential = newCredential();
  const consumed = await tx.packDevice.updateMany({
    where: {
      ...packTenant(s), id: deviceId, stationId: device.stationId,
      activatedAt: null, revokedAt: null,
      enrollmentHash: device.enrollmentHash, enrollmentEnds: { gt: new Date() },
    },
    data: {
      credentialHash: digest(credential),
      activatedAt: new Date(),
      enrollmentEnds: null,
      enrollmentHash: null,
    },
  });
  if (consumed.count !== 1) throw new DomainError("NOT_FOUND", 404);
  await audit(tx, s, "packtisch.device.enrolled", deviceId, {
    stationId: device.stationId,
  });
  return { deviceId, stationId: device.stationId, credential };
}
