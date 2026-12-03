import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
} from "../../../packages/db/src/index.ts";
import type { DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type { SetSupplierFeedProfile } from "../../../packages/schemas/src/supplier-feed-profiles.ts";
import { listSupplierStock } from "../../api/src/modules/purchasing/supplier-stock.ts";
import {
  listSupplierFeedProfiles,
  runSupplierFeed,
  setSupplierFeedProfile,
} from "../../api/src/modules/purchasing/supplier-feed-profiles.ts";
import {
  moduleRegistry,
  registerModules,
} from "../../api/src/modules/registry.ts";
import { installLicenseEvidence } from "../../api/src/platform/entitlements/management.ts";
import { storeFile } from "../../api/src/platform/files/files.ts";
import { setOrganizationModuleEnabled } from "../../api/src/platform/modules/activation.ts";
import { data, entity } from "../../api/src/shared.ts";
import { workerProcess } from "./support/worker-process.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL &&
  process.env.TEST_AUTH_DATABASE_URL &&
  process.env.REDIS_URL,
);

describe.skipIf(!enabled)("Native supplier stock and price feed worker", () => {
  let worker: ReturnType<typeof workerProcess>;
  let scope: Scope;
  let workspaceId: string | undefined;
  let ownerId: string | undefined;
  let supplierId: string;
  let sourceId: string;
  const inventoryPosition = { onHand: 7, reserved: 2, version: 3 };
  const observedAt = new Date(Date.now() - 3_600_000).toISOString();
  const stockConfig = {
    delimiter: ";" as const,
    observedAt,
    columns: { supplierSku: "sku", quantity: "count", unitCode: "unit" },
  };
  const priceConfig = {
    delimiter: ";" as const,
    columns: {
      supplierSku: "sku",
      net: "price",
      currency: "currency",
      unitCode: "unit",
      validFrom: "effective",
    },
  };
  const within = <T>(task: (tx: DbTx) => Promise<T>) =>
    scoped(scope.workspaceId, scope.projectId, task);

  beforeEach(async () => {
    worker = workerProcess("orbit-supplier-feed");
    const key = generateKeyPairSync("ed25519");
    const installationId = randomUUID();
    vi.stubEnv("ORBIT_PURCHASING", "true");
    vi.stubEnv("ORBIT_INVENTORY", "true");
    vi.stubEnv("ORBIT_FILES", "true");
    vi.stubEnv("FILES_BACKEND", "database");
    vi.stubEnv("FILES_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INSTALLATION_ID", installationId);
    vi.stubEnv(
      "ORBIT_LICENSE_PUBLIC_KEYS",
      JSON.stringify({
        synthetic: key.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      }),
    );
    vi.stubEnv("EXECUTION_MODE", "test");
    registerModules();
    const owner = await authDb.user.create({
      data: {
        id: randomUUID(),
        name: "Synthetic feed owner",
        email: `${randomUUID()}@example.invalid`,
      },
    });
    ownerId = owner.id;
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic feed workspace",
        members: { create: { userId: owner.id, role: "owner" } },
      },
    });
    workspaceId = workspace.id;
    const project = await authDb.project.create({
      data: { workspaceId: workspace.id, name: "Synthetic feed project" },
    });
    scope = {
      workspaceId: workspace.id,
      projectId: project.id,
      userId: owner.id,
      role: "owner",
    };
    const issuedAt = new Date(Date.now() - 1_000).toISOString();
    const modules = ["purchasing", "inventory"];
    const payload = JSON.stringify({
      version: 1,
      workspaceId,
      installationId,
      revision: 1,
      source: "self_hosted",
      issuedAt,
      offlineUntil: new Date(Date.now() + 86_400_000).toISOString(),
      grants: modules.map((module) => ({
        module,
        kind: "perpetual",
        notBefore: issuedAt,
        expiresAt: null,
      })),
    });
    await installLicenseEvidence(scope, {
      keyId: "synthetic",
      payload,
      signature: sign(null, Buffer.from(payload), key.privateKey).toString(
        "base64",
      ),
    });
    for (const module of modules)
      await setOrganizationModuleEnabled(scope, moduleRegistry(), module, true);
    const tenant = {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    };
    await within(async (tx) => {
      await tx.projectModule.createMany({
        data: modules.map((moduleId) => ({
          ...tenant,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        })),
      });
      const partner = await tx.financeCounterparty.create({
        data: {
          ...tenant,
          id: randomUUID(),
          roles: ["supplier"],
          name: "Synthetic supplier",
          normalizedName: "synthetic supplier",
        },
      });
      const supplier = await tx.purchasingSupplier.create({
        data: { ...tenant, id: randomUUID(), partnerId: partner.id, number: 1 },
      });
      const article = await tx.inventoryArticle.create({
        data: {
          ...tenant,
          id: randomUUID(),
          sku: "INTERNAL-1",
          name: "Synthetic part",
          unit: "piece",
        },
      });
      await tx.financeStockItem.create({
        data: {
          ...tenant,
          ...inventoryPosition,
          id: randomUUID(),
          articleId: article.id,
          sku: article.sku,
          variant: "",
          unit: article.unit,
          location: "Synthetic warehouse",
        },
      });
      const source = await tx.purchasingSupplierSource.create({
        data: {
          ...tenant,
          id: randomUUID(),
          supplierId: supplier.id,
          articleId: article.id,
          supplierSku: "LOCAL-1",
          supplierSkuNormalized: "local-1",
        },
      });
      supplierId = supplier.id;
      sourceId = source.id;
    });
  });

  afterEach(async () => {
    await worker.cleanup();
    if (workspaceId)
      await authDb.workspace.deleteMany({ where: { id: workspaceId } });
    if (ownerId) await authDb.user.deleteMany({ where: { id: ownerId } });
    vi.unstubAllEnvs();
    workspaceId = undefined;
    ownerId = undefined;
  });

  afterAll(closeDatabase);

  function upload(name: string, text: string) {
    return storeFile(scope, {
      moduleId: "purchasing",
      mime: "text/csv",
      name,
      bytes: Buffer.from(text),
    });
  }

  function uploadFixture(name: string, fixture: object) {
    return storeFile(scope, {
      moduleId: "purchasing",
      mime: "text/plain",
      name,
      bytes: Buffer.from(JSON.stringify(fixture)),
    });
  }

  function publish(kind: "stock" | "price", input: SetSupplierFeedProfile) {
    return within((tx) =>
      setSupplierFeedProfile(tx, scope, supplierId, kind, input),
    );
  }

  function runOnce(
    kind: "stock" | "price",
    expectedVersion: number,
    requestId: string = randomUUID(),
  ) {
    return within((tx) =>
      runSupplierFeed(tx, scope, supplierId, kind, {
        expectedVersion,
        requestId,
      }),
    );
  }

  function outcome(id: string) {
    return within(async (tx) => data(await entity(tx, scope, "jobs", id)));
  }

  it("schedules both feeds, retries a local read, preserves freshness, and fences stale or revoked work", async () => {
    const stockFile = await upload(
      "stock.csv",
      "sku;count;unit\nLOCAL-1;12,5;piece\n",
    );
    const priceFile = await upload(
      "prices.csv",
      "sku;price;currency;unit;effective\nLOCAL-1;19,99;EUR;piece;2026-01-01\n",
    );
    const stock = await publish("stock", {
      expectedVersion: 0,
      enabled: true,
      intervalMinutes: 60,
      fileId: stockFile.id,
      config: stockConfig,
    });
    const price = await publish("price", {
      expectedVersion: 0,
      enabled: true,
      intervalMinutes: 60,
      fileId: priceFile.id,
      config: priceConfig,
    });

    // Keep the file metadata live. A temporary missing blob exercises the
    // real encrypted database reader and native queue's retry path.
    const unavailableBlob = await within(async (tx) => {
      const file = await tx.file.findFirstOrThrow({
        where: { id: stockFile.id },
      });
      const blob = await tx.fileBlob.findFirstOrThrow({
        where: { key: file.key },
      });
      await tx.fileBlob.deleteMany({ where: { key: blob.key } });
      return blob;
    });
    worker.start(scope.workspaceId);
    const scheduledStock = await worker.waitFor(async () => {
      const profiles = await within((tx) =>
        listSupplierFeedProfiles(tx, scope, supplierId),
      );
      const run = profiles.profiles.find(
        (profile) => profile.id === stock.id,
      )?.lastRun;
      return run?.status === "retry_scheduled" ? run : false;
    });
    expect(scheduledStock.errorCode).toBe("SUPPLIER_FEED_FETCH_TEMPORARY");
    await within((tx) => tx.fileBlob.create({ data: unavailableBlob }));
    const completedStock = await worker.waitFor(async () => {
      const current = await outcome(scheduledStock.id);
      return current.status === "succeeded" ? current : false;
    });
    expect(completedStock.attempts).toBeGreaterThan(1);

    const scheduledPrice = await worker.waitFor(async () => {
      const profiles = await within((tx) =>
        listSupplierFeedProfiles(tx, scope, supplierId),
      );
      const run = profiles.profiles.find(
        (profile) => profile.id === price.id,
      )?.lastRun;
      return run?.status === "succeeded" ? run : false;
    });
    const staged = await within((tx) =>
      tx.purchasingImportBatch.findFirstOrThrow({
        where: { projectId: scope.projectId, requestId: scheduledPrice.id },
      }),
    );
    expect(staged.rowCount).toBe(1);
    expect(
      await within((tx) =>
        tx.purchasingImportDecision.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(0);
    expect(
      await within((tx) =>
        tx.purchasingSourcePrice.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(0);
    const first = await within((tx) =>
      listSupplierStock(tx, scope, supplierId, { page: 1, pageSize: 10 }),
    );
    expect(first.items).toMatchObject([
      {
        sourceId,
        status: "fresh",
        observation: { observedAt, quantity: "12.500000" },
      },
    ]);

    const nonce = randomUUID();
    const [manual, replay] = await Promise.all([
      runOnce("price", price.version, nonce),
      runOnce("price", price.version, nonce),
    ]);
    expect(replay.id).toBe(manual.id);
    await expect(runOnce("stock", stock.version, nonce)).rejects.toMatchObject({
      code: "RETRY_CONFLICT",
    });
    await worker.waitFor(
      async () => (await outcome(manual.id)).status === "succeeded",
    );
    expect(
      await within((tx) =>
        tx.purchasingImportBatch.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(1);

    const repeatStock = await runOnce("stock", stock.version);
    await worker.waitFor(
      async () => (await outcome(repeatStock.id)).status === "succeeded",
    );
    const repeated = await within((tx) =>
      tx.purchasingStockObservationBatch.findFirstOrThrow({
        where: { projectId: scope.projectId, requestId: repeatStock.id },
      }),
    );
    expect(repeated.result).toMatchObject([{ sourceId, status: "unchanged" }]);
    expect(
      await within((tx) =>
        tx.purchasingStockObservation.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(1);
    expect(
      await within((tx) =>
        tx.financeStockItem.findMany({
          where: { projectId: scope.projectId },
          select: { onHand: true, reserved: true, version: true },
        }),
      ),
    ).toEqual([inventoryPosition]);
    expect(
      await within((tx) =>
        tx.financeStockMovement.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(0);

    await worker.stop();
    const stale = await runOnce("stock", stock.version);
    const disabled = await publish("stock", {
      expectedVersion: stock.version,
      enabled: false,
      intervalMinutes: 60,
      fileId: stockFile.id,
      config: stockConfig,
    });
    worker.start(scope.workspaceId);
    await worker.waitFor(
      async () => (await outcome(stale.id)).status === "blocked_dependency",
    );
    expect((await outcome(stale.id)).error).toBe("SUPPLIER_FEED_PROFILE_STALE");

    await worker.stop();
    const revoked = await runOnce("price", price.version);
    await authDb.user.update({
      where: { id: scope.userId },
      data: { banned: true },
    });
    worker.start(scope.workspaceId);
    await worker.waitFor(
      async () => (await outcome(revoked.id)).status === "blocked_dependency",
    );
    expect((await outcome(revoked.id)).error).toBe("NOT_FOUND");
    expect(disabled.nextFetchAt).toBeNull();
    expect(
      await within((tx) =>
        tx.purchasingStockObservation.count({
          where: { projectId: scope.projectId },
        }),
      ),
    ).toBe(1);
  }, 60_000);

  it("runs local API, SFTP and EDI fixtures with decoded-document deduplication and bounded failure handling", async () => {
    const stockXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      "<supplierData>",
      "  <row><sku>LOCAL-1</sku><count>18,750001</count><unit>piece</unit></row>",
      "</supplierData>",
    ].join("\n");
    const api = await uploadFixture("api-stock.txt", {
      version: 1,
      transport: "api",
      status: 200,
      document: {
        format: "xml",
        base64: Buffer.from(stockXml).toString("base64"),
      },
    });
    const stock = await publish("stock", {
      expectedVersion: 0,
      enabled: true,
      intervalMinutes: 60,
      fileId: api.id,
      config: {
        ...stockConfig,
        format: "xml",
        transport: { kind: "api", version: 1 },
      },
    });

    worker.start(scope.workspaceId);
    const scheduled = await worker.waitFor(async () => {
      const profiles = await within((tx) =>
        listSupplierFeedProfiles(tx, scope, supplierId),
      );
      const latest = profiles.profiles.find(
        (profile) => profile.id === stock.id,
      )?.lastRun;
      return latest?.status === "succeeded" ? latest : false;
    });
    expect(await outcome(scheduled.id)).toMatchObject({
      trigger: "scheduled",
      attempts: 1,
    });
    const reports = await within((tx) =>
      listSupplierStock(tx, scope, supplierId, { page: 1, pageSize: 10 }),
    );
    expect(reports.items).toMatchObject([
      {
        sourceId,
        status: "fresh",
        observation: { observedAt, quantity: "18.750001" },
      },
    ]);

    const priceCsv =
      "sku;price;currency;unit;effective\nLOCAL-1;12,123456;EUR;piece;2026-03-01\n";
    const document = {
      format: "csv",
      base64: Buffer.from(priceCsv).toString("base64"),
    };
    const sftp = await uploadFixture("sftp-prices.txt", {
      version: 1,
      transport: "sftp",
      result: "downloaded",
      document,
    });
    const edi = await uploadFixture("edi-prices.txt", {
      version: 1,
      transport: "edi",
      delivery: "delivered",
      document,
    });
    const sftpProfile = await publish("price", {
      expectedVersion: 0,
      enabled: false,
      intervalMinutes: 60,
      fileId: sftp.id,
      config: { ...priceConfig, transport: { kind: "sftp", version: 1 } },
    });
    const sftpRun = await runOnce("price", sftpProfile.version);
    await worker.waitFor(
      async () => (await outcome(sftpRun.id)).status === "succeeded",
    );
    const ediProfile = await publish("price", {
      expectedVersion: sftpProfile.version,
      enabled: false,
      intervalMinutes: 60,
      fileId: edi.id,
      config: { ...priceConfig, transport: { kind: "edi", version: 1 } },
    });
    const ediRun = await runOnce("price", ediProfile.version);
    await worker.waitFor(
      async () => (await outcome(ediRun.id)).status === "succeeded",
    );

    const refusal = await uploadFixture("sftp-refusal.txt", {
      version: 1,
      transport: "sftp",
      result: "access_denied",
    });
    const refusedProfile = await publish("price", {
      expectedVersion: ediProfile.version,
      enabled: false,
      intervalMinutes: 60,
      fileId: refusal.id,
      config: { ...priceConfig, transport: { kind: "sftp", version: 1 } },
    });
    const refusedRun = await runOnce("price", refusedProfile.version);
    await worker.waitFor(
      async () =>
        (await outcome(refusedRun.id)).status === "blocked_dependency",
    );
    expect(await outcome(refusedRun.id)).toMatchObject({
      attempts: 1,
      error: "SUPPLIER_FEED_TRANSPORT_REFUSED",
    });

    const slow = await uploadFixture("api-timeout.txt", {
      version: 1,
      transport: "api",
      status: 200,
      delayMs: 1000,
      document,
    });
    const slowProfile = await publish("price", {
      expectedVersion: refusedProfile.version,
      enabled: false,
      intervalMinutes: 60,
      fileId: slow.id,
      config: { ...priceConfig, transport: { kind: "api", version: 1 } },
    });
    const slowRun = await runOnce("price", slowProfile.version);
    const retry = await worker.waitFor(async () => {
      const current = await outcome(slowRun.id);
      return current.status === "retry_scheduled" ? current : false;
    });
    expect(retry).toMatchObject({ error: "SUPPLIER_FEED_FETCH_TIMEOUT" });
    const expired = await worker.waitFor(async () => {
      const current = await outcome(slowRun.id);
      return current.status === "blocked_dependency" ? current : false;
    });
    expect(expired).toMatchObject({
      attempts: 3,
      error: "SUPPLIER_FEED_FETCH_TIMEOUT",
    });

    const where = { projectId: scope.projectId };
    const persisted = await within(async (tx) => ({
      batches: await tx.purchasingImportBatch.findMany({
        where,
        select: { requestId: true, fileHash: true, rowCount: true },
      }),
      decisions: await tx.purchasingImportDecision.count({ where }),
      prices: await tx.purchasingSourcePrice.count({ where }),
      observations: await tx.purchasingStockObservation.count({ where }),
      stock: await tx.financeStockItem.findMany({
        where,
        select: { onHand: true, reserved: true, version: true },
      }),
      movements: await tx.financeStockMovement.count({ where }),
    }));
    expect(persisted).toEqual({
      batches: [
        {
          requestId: sftpRun.id,
          fileHash: createHash("sha256").update(priceCsv).digest("hex"),
          rowCount: 1,
        },
      ],
      decisions: 0,
      prices: 0,
      observations: 1,
      stock: [inventoryPosition],
      movements: 0,
    });
  }, 60_000);
});
