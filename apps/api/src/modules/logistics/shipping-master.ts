import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createShippingAccount,
  createShippingCarrier,
  createShippingMethod,
  createShippingSender,
  shippingAccountView,
  shippingCarrierView,
  shippingConnectionEnvironment,
  shippingMethodSnapshot,
  shippingMethodView,
  shippingSenderView,
  type ShippingMethodSnapshot,
} from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import { grantedConnections } from "../../platform/connections/central.ts";
import { fileRow } from "../../platform/files/files.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { shippingTaxClassExists } from "../inventory/contract.ts";
import { shippingCarrier } from "./carrier.ts";
import { SETTINGS } from "./permissions.ts";
import { validShippingTrackingTemplate } from "./shipping-tracking-url.ts";

export { formatShippingTrackingUrl } from "./shipping-tracking-url.ts";

export const logoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const scopeOf = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () =>
  new DomainError("SHIPPING_METHOD_CONFIGURATION_INVALID", 409);
const noCapabilities = { tracking: false, pdfLabel: false, insurance: false };

type Method = z.infer<typeof createShippingMethod>;
type Account = z.infer<typeof createShippingAccount>;
type Carrier = z.infer<typeof createShippingCarrier>;
type Sender = z.infer<typeof createShippingSender>;
type Edit<T> = Omit<T, "code"> & { version: number; active: boolean };

async function validateCarrier(
  tx: DbTx,
  scope: Scope,
  input: Omit<Carrier, "code">,
) {
  if (
    input.trackingUrlTemplate &&
    !validShippingTrackingTemplate(input.trackingUrlTemplate)
  ) {
    throw new DomainError("SHIPPING_TRACKING_TEMPLATE_INVALID", 422);
  }
  if (input.logoFileId) {
    const file = await fileRow(tx, scope, input.logoFileId);
    if (file.moduleId !== "logistics" || !logoTypes.has(file.mime)) {
      throw new DomainError("SHIPPING_LOGO_INVALID", 422);
    }
  }
}

async function activeAccountCarrier(tx: DbTx, scope: Scope, carrierId: string) {
  return tx.logisticsCarrier.findFirst({
    where: { ...scopeOf(scope), id: carrierId, active: true },
    select: { code: true },
  });
}

const connectionMetadata = z.object({
  environment: shippingConnectionEnvironment,
});

async function accountConnections(
  tx: DbTx,
  scope: Scope,
  carrierCode: string,
  environment: z.infer<typeof shippingConnectionEnvironment>,
) {
  const provider = "shipping:" + carrierCode.toLowerCase();
  const grants = await grantedConnections(tx, scope, {
    provider,
    purpose: "shipping",
    module: "logistics",
  });
  const ids = grants.map(({ connection }) => connection.id);
  if (!ids.length) return [];

  // Use only project-owned, active connection metadata. Account settings do
  // not open a credential or contact a provider.
  const connections = await tx.connection.findMany({
    where: {
      ...scopeOf(scope),
      id: { in: ids },
      scope: "project",
      provider,
      disabledAt: null,
      revokedAt: null,
    },
    select: { id: true, label: true, config: true },
    orderBy: [{ label: "asc" }, { id: "asc" }],
  });
  return connections.flatMap(({ id, label, config }) => {
    const metadata = connectionMetadata.safeParse(config);
    return metadata.success && metadata.data.environment === environment
      ? [{ id, label }]
      : [];
  });
}

export async function listShippingAccountConnections(
  tx: DbTx,
  scope: Scope,
  carrierId: string,
  environment: z.infer<typeof shippingConnectionEnvironment>,
) {
  const carrier = await activeAccountCarrier(tx, scope, carrierId);
  if (!carrier) throw new DomainError("NOT_FOUND", 404);
  return {
    items: await accountConnections(tx, scope, carrier.code, environment),
  };
}

async function validateAccount(
  tx: DbTx,
  scope: Scope,
  input: Omit<Account, "code">,
) {
  const carrier = await activeAccountCarrier(tx, scope, input.carrierId);
  if (!carrier) throw unavailable();
  if (!input.connectionId) return;
  if (input.environment === "manual") throw unavailable();
  const connections = await accountConnections(
    tx,
    scope,
    carrier.code,
    input.environment,
  );
  if (!connections.some(({ id }) => id === input.connectionId))
    throw unavailable();
}

async function methodReferences(
  tx: DbTx,
  scope: Scope,
  input: Omit<Method, "code">,
) {
  const where = { ...scopeOf(scope), active: true };
  const sender = await tx.logisticsSenderProfile.findFirst({
    where: { ...where, id: input.senderProfileId },
  });
  if (!sender || (input.baseAmount === null) !== (input.baseCurrency === null))
    throw unavailable();
  if (
    input.taxClassId &&
    !(await shippingTaxClassExists(tx, scope, input.taxClassId))
  )
    throw unavailable();

  if (
    input.type === "pickup" &&
    (input.accountId ||
      input.productCode ||
      input.trackingRequired ||
      input.labelFormat ||
      input.insuranceText)
  )
    throw unavailable();
  if (input.type !== "pickup" && (!input.accountId || !input.productCode))
    throw unavailable();

  const account = input.accountId
    ? await tx.logisticsCarrierAccount.findFirst({
        where: { ...where, id: input.accountId },
      })
    : null;
  const carrier = account
    ? await tx.logisticsCarrier.findFirst({
        where: { ...where, id: account.carrierId },
      })
    : null;
  const capabilities = account
    ? shippingAccountView.shape.capabilities.parse(account.capabilities)
    : noCapabilities;
  if (
    input.accountId &&
    (!account ||
      !carrier ||
      !shippingAccountView.shape.productCodes
        .parse(account.productCodes)
        .includes(input.productCode!) ||
      (input.trackingRequired && !capabilities.tracking) ||
      (input.labelFormat && !capabilities.pdfLabel) ||
      (input.insuranceText && !capabilities.insurance))
  )
    throw unavailable();
  if (input.defaultPackagingId) {
    const packaging = await tx.logisticsPackaging.findFirst({
      where: { ...where, id: input.defaultPackagingId },
      select: { compatibleServices: true },
    });
    if (!packaging) throw unavailable();
    const services = z.array(z.string()).parse(packaging.compatibleServices);
    if (services.length && !services.includes(input.productCode ?? input.type))
      throw unavailable();
  }
  return { sender, account, carrier, capabilities };
}

type RecordVersion = { id: string; version: number; active: boolean };
function updateVersion<T extends RecordVersion>(
  row: T | null,
  version: number,
) {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== version)
    throw new DomainError("SHIPPING_MASTER_VERSION_CONFLICT", 409);
  return row.id;
}

function verifyReplay<T extends RecordVersion, K extends object>(
  row: T,
  input: K,
  current: K,
) {
  if (!row.active || row.version !== 1 || hash(input) !== hash(current)) {
    throw new DomainError("SHIPPING_MASTER_CODE_CONFLICT", 409);
  }
}

async function auditVersion(
  tx: DbTx,
  scope: Scope,
  kind: string,
  row: RecordVersion,
) {
  await audit(tx, scope, "logistics.master." + kind, row.id, {
    version: row.version,
    active: row.active,
  });
}

export async function listShippingCarriers(tx: DbTx, scope: Scope) {
  const rows = await tx.logisticsCarrier.findMany({
    where: scopeOf(scope),
    orderBy: { code: "asc" },
  });
  return {
    canManage: can(scope, SETTINGS),
    items: rows.map((row) => shippingCarrierView.strip().parse(row)),
  };
}

export async function saveShippingCarrier(
  tx: DbTx,
  scope: Scope,
  input: Carrier | Edit<Carrier>,
  id?: string,
) {
  if ("code" in input) {
    const old = await tx.logisticsCarrier.findFirst({
      where: { ...scopeOf(scope), code: input.code },
    });
    if (old) {
      verifyReplay(old, input, createShippingCarrier.strip().parse(old));
      return shippingCarrierView.strip().parse(old);
    }
    await validateCarrier(tx, scope, input);
    const row = await tx.logisticsCarrier.create({
      data: { ...ids(scope), ...input },
    });
    await auditVersion(tx, scope, "carrier", row);
    return shippingCarrierView.strip().parse(row);
  }
  const { version, ...data } = input;
  const old = await tx.logisticsCarrier.findFirst({
    where: { ...scopeOf(scope), id },
  });
  const savedId = updateVersion(old, version);
  if (
    data.active ||
    old?.logoFileId !== data.logoFileId ||
    old?.trackingUrlTemplate !== data.trackingUrlTemplate
  )
    await validateCarrier(tx, scope, data);
  const row = await tx.logisticsCarrier.update({
    where: { id: savedId, version },
    data: { ...data, version: { increment: 1 } },
  });
  await auditVersion(tx, scope, "carrier", row);
  return shippingCarrierView.strip().parse(row);
}

function accountView(
  row: NonNullable<
    Awaited<ReturnType<DbTx["logisticsCarrierAccount"]["findFirst"]>>
  >,
  manage: boolean,
) {
  return shippingAccountView.strip().parse({
    ...row,
    customerNumber: manage ? row.customerNumber : null,
    contractReference: manage ? row.contractReference : null,
    connectionId: manage ? row.connectionId : null,
  });
}

export async function listShippingAccounts(tx: DbTx, scope: Scope) {
  const rows = await tx.logisticsCarrierAccount.findMany({
    where: scopeOf(scope),
    orderBy: { code: "asc" },
  });
  const canManage = can(scope, SETTINGS);
  return { canManage, items: rows.map((row) => accountView(row, canManage)) };
}

export async function saveShippingAccount(
  tx: DbTx,
  scope: Scope,
  input: Account | Edit<Account>,
  id?: string,
) {
  if ("code" in input) {
    const old = await tx.logisticsCarrierAccount.findFirst({
      where: { ...scopeOf(scope), code: input.code },
    });
    if (old) {
      verifyReplay(old, input, createShippingAccount.strip().parse(old));
      return accountView(old, true);
    }
    await validateAccount(tx, scope, input);
    const row = await tx.logisticsCarrierAccount.create({
      data: { ...ids(scope), ...input },
    });
    await auditVersion(tx, scope, "account", row);
    return accountView(row, true);
  }
  const { version, ...data } = input;
  const old = await tx.logisticsCarrierAccount.findFirst({
    where: { ...scopeOf(scope), id },
  });
  const savedId = updateVersion(old, version);
  if (
    data.active ||
    old?.connectionId !== data.connectionId ||
    old?.carrierId !== data.carrierId ||
    old?.environment !== data.environment
  ) {
    await validateAccount(tx, scope, data);
  }
  const removedProductCodes = shippingAccountView.shape.productCodes
    .parse(old?.productCodes ?? [])
    .filter((code) => !data.productCodes.includes(code));
  if (
    removedProductCodes.length > 0 &&
    (await tx.logisticsShippingMethod.findFirst({
      where: {
        ...scopeOf(scope),
        accountId: savedId,
        active: true,
        productCode: { in: removedProductCodes },
      },
      select: { id: true },
    }))
  )
    throw new DomainError("SHIPPING_ACCOUNT_PRODUCT_IN_USE", 409);

  const row = await tx.logisticsCarrierAccount.update({
    where: { id: savedId, version },
    data: { ...data, version: { increment: 1 } },
  });
  await auditVersion(tx, scope, "account", row);
  return accountView(row, true);
}

export async function listShippingSenders(tx: DbTx, scope: Scope) {
  const rows = await tx.logisticsSenderProfile.findMany({
    where: scopeOf(scope),
    orderBy: { code: "asc" },
  });
  return {
    canManage: can(scope, SETTINGS),
    items: rows.map((row) => shippingSenderView.strip().parse(row)),
  };
}

export async function saveShippingSender(
  tx: DbTx,
  scope: Scope,
  input: Sender | Edit<Sender>,
  id?: string,
) {
  if ("code" in input) {
    const old = await tx.logisticsSenderProfile.findFirst({
      where: { ...scopeOf(scope), code: input.code },
    });
    if (old) {
      verifyReplay(old, input, createShippingSender.strip().parse(old));
      return shippingSenderView.strip().parse(old);
    }
    const row = await tx.logisticsSenderProfile.create({
      data: { ...ids(scope), ...input },
    });
    await auditVersion(tx, scope, "sender", row);
    return shippingSenderView.strip().parse(row);
  }
  const { version, ...data } = input;
  const savedId = updateVersion(
    await tx.logisticsSenderProfile.findFirst({
      where: { ...scopeOf(scope), id },
    }),
    version,
  );
  const row = await tx.logisticsSenderProfile.update({
    where: { id: savedId, version },
    data: { ...data, version: { increment: 1 } },
  });
  await auditVersion(tx, scope, "sender", row);
  return shippingSenderView.strip().parse(row);
}

function normalizeAmount(value: string | null) {
  return value?.replace(/(\.\d*?)0+$/u, "$1").replace(/\.$/u, "") ?? null;
}

function methodView(
  row: NonNullable<
    Awaited<ReturnType<DbTx["logisticsShippingMethod"]["findFirst"]>>
  >,
) {
  return shippingMethodView
    .strip()
    .parse({ ...row, baseAmount: row.baseAmount?.toFixed() ?? null });
}

export async function listShippingMethods(tx: DbTx, scope: Scope) {
  const rows = await tx.logisticsShippingMethod.findMany({
    where: scopeOf(scope),
    orderBy: { code: "asc" },
  });
  return { canManage: can(scope, SETTINGS), items: rows.map(methodView) };
}

export async function saveShippingMethod(
  tx: DbTx,
  scope: Scope,
  input: Method | Edit<Method>,
  id?: string,
) {
  input = { ...input, baseAmount: normalizeAmount(input.baseAmount) };
  if ("code" in input) {
    const old = await tx.logisticsShippingMethod.findFirst({
      where: { ...scopeOf(scope), code: input.code },
    });
    if (old) {
      verifyReplay(
        old,
        input,
        createShippingMethod.strip().parse(methodView(old)),
      );
      return methodView(old);
    }
    await methodReferences(tx, scope, input);
    const row = await tx.logisticsShippingMethod.create({
      data: { ...ids(scope), ...input },
    });
    await auditVersion(tx, scope, "method", row);
    return methodView(row);
  }
  const { version, ...data } = input;
  const old = await tx.logisticsShippingMethod.findFirst({
    where: { ...scopeOf(scope), id },
  });
  const savedId = updateVersion(old, version);
  if (
    data.active ||
    old?.accountId !== data.accountId ||
    old?.senderProfileId !== data.senderProfileId ||
    old?.defaultPackagingId !== data.defaultPackagingId ||
    old?.taxClassId !== data.taxClassId
  ) {
    await methodReferences(tx, scope, data);
  }
  const row = await tx.logisticsShippingMethod.update({
    where: { id: savedId, version },
    data: { ...data, version: { increment: 1 } },
  });
  await auditVersion(tx, scope, "method", row);
  return methodView(row);
}

/** Requires an authorized same-project Logistics action or trusted module
 * projection which never returns this shipping snapshot directly. */
export async function resolveShippingMethodForShipment(
  tx: DbTx,
  scope: Scope,
  methodId: string,
  expectedVersion: number,
): Promise<ShippingMethodSnapshot> {
  const raw = await tx.logisticsShippingMethod.findFirst({
    where: { ...scopeOf(scope), id: methodId, active: true },
  });
  if (!raw) throw new DomainError("SHIPPING_METHOD_UNAVAILABLE", 404);
  if (raw.version !== expectedVersion)
    throw new DomainError("SHIPPING_METHOD_VERSION_CONFLICT", 409);
  const method = methodView(raw);
  const { sender, account, carrier, capabilities } = await methodReferences(
    tx,
    scope,
    method,
  );
  if (account?.environment === "live")
    throw new DomainError("SHIPPING_PROVIDER_APPROVAL_REQUIRED", 409);
  if (
    account?.environment === "test" &&
    (loadConfig().EXECUTION_MODE !== "test" ||
      !carrier ||
      !shippingCarrier(carrier.code.toLowerCase()))
  )
    throw new DomainError("SHIPPING_TEST_ACCOUNT_DISABLED", 409);
  if (account?.connectionId)
    await validateAccount(
      tx,
      scope,
      shippingAccountView.strip().parse(account),
    );
  return shippingMethodSnapshot.parse({
    methodId: method.id,
    methodVersion: method.version,
    methodCode: method.code,
    methodName: method.name,
    type: method.type,
    carrierId: carrier?.id ?? null,
    carrierCode: carrier?.code ?? null,
    carrierName: carrier?.name ?? null,
    accountId: account?.id ?? null,
    accountVersion: account?.version ?? null,
    environment: account?.environment ?? null,
    productCode: method.productCode,
    senderProfileId: sender.id,
    senderProfileVersion: sender.version,
    sender: sender.address,
    baseAmount: method.baseAmount,
    baseCurrency: method.baseCurrency,
    taxClassId: method.taxClassId,
    transitDays: method.transitDays,
    insuranceText: method.insuranceText,
    trackingRequired: method.trackingRequired,
    trackingUrlTemplate: carrier?.trackingUrlTemplate ?? null,
    mailEnabled: method.mailEnabled,
    labelFormat: method.labelFormat,
    defaultPackagingId: method.defaultPackagingId,
    capabilities,
  });
}

export async function attachShippingCarrierLogo(
  tx: DbTx,
  scope: Scope,
  id: string,
  version: number,
  logoFileId: string,
) {
  const carrier = await tx.logisticsCarrier.findFirst({
    where: { ...scopeOf(scope), id },
  });
  updateVersion(carrier, version);
  await validateCarrier(tx, scope, {
    name: carrier!.name,
    logoFileId,
    trackingUrlTemplate: null,
  });
  const row = await tx.logisticsCarrier.update({
    where: { id, version },
    data: { logoFileId, version: { increment: 1 } },
  });
  await auditVersion(tx, scope, "carrier.logo", row);
  return shippingCarrierView.strip().parse(row);
}
