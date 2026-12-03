/** Synthetic AP02 browser fixture. Run through tsx with an isolated local env. */
import { randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { makeAuth } from "../apps/api/src/auth.ts";
import { createSeries } from "../apps/api/src/modules/collaboration/meetings.ts";
import { linkCalendarPartnerSession } from "../apps/api/src/modules/collaboration/partner-history.ts";
import {
  approveContractRevision,
  createContract,
} from "../apps/api/src/modules/contracts/service.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../apps/api/src/platform/entitlements/entitlements.ts";
import {
  createInvoice,
  voidInvoice,
} from "../apps/api/src/modules/finance/invoices.ts";
import {
  recordPayment,
  voidPayment,
} from "../apps/api/src/modules/finance/payments.ts";
import { applyFinanceTemplate } from "../apps/api/src/modules/finance/setup.ts";
import { issuePurchaseOrder } from "../apps/api/src/modules/purchasing/orders.ts";
import { saveOrderDraft } from "../apps/api/src/modules/purchasing/order-drafts.ts";
import { appendPrice } from "../apps/api/src/modules/purchasing/prices.ts";
import { registerSource } from "../apps/api/src/modules/purchasing/sources.ts";
import { registerSupplier } from "../apps/api/src/modules/purchasing/suppliers.ts";
import { insertArticle } from "../apps/api/src/modules/inventory/articles.ts";
import { storeGeneratedPdf } from "../apps/api/src/platform/files/files.ts";
import { registerModules } from "../apps/api/src/modules/registry.ts";
import { createInbox } from "../apps/api/src/modules/support/inboxes.ts";
import { createTicket } from "../apps/api/src/modules/support/tickets.ts";
import { createLink } from "../apps/api/src/platform/links/links.ts";
import { capturePersonal } from "../apps/api/src/modules/work/personal-tasks.ts";
import { createTask } from "../apps/api/src/modules/work/tasks.ts";
import { linkWorkPartnerTask } from "../apps/api/src/modules/work/partner-history.ts";
import { buildServer } from "../apps/api/src/server.ts";
import { authDb, scoped, closeDatabase } from "../packages/db/src/index.ts";
import { isLocalTestDatabase } from "./test-database.ts";

const seedFolder = resolve(".runtime/ap02");
const seedOverride = process.env.AP02_BROWSER_SEED_FILE;
const seedFile = resolve(seedOverride ?? `${seedFolder}/browser-user.json`);
if (
  !seedFile.startsWith(seedFolder + sep) ||
  extname(seedFile) !== ".json" ||
  lstatSync(seedFile, { throwIfNoEntry: false })?.isSymbolicLink()
)
  throw new Error("Keep the AP02 browser seed JSON in .runtime/ap02");
if (seedOverride) {
  const root = realpathSync(seedFolder);
  const target = realpathSync(dirname(seedFile));
  if (target !== root && !target.startsWith(root + sep))
    throw new Error("Keep the AP02 browser seed directory in .runtime/ap02");
}

const mode = process.argv[2];
if (mode !== "seed" && mode !== "serve")
  throw new Error("Use `seed` or `serve`");
const endpoints = [
  "DATABASE_URL",
  "AUTH_DATABASE_URL",
  "TEST_DATABASE_URL",
  "TEST_AUTH_DATABASE_URL",
] as const;
const databases = new Set(
  endpoints.map((key) => {
    const value = process.env[key];
    if (!value) throw new Error(`Missing local AP02 ${key}`);
    const url = new URL(value);
    const namedAp02 =
      url.hostname === "127.0.0.1" &&
      url.port === "55442" &&
      url.pathname === "/orbit_ap02";
    const worktreeTest =
      isLocalTestDatabase(url) && url.pathname.startsWith("/orbit_test_");
    if (!namedAp02 && !worktreeTest)
      throw new Error("Use an isolated local AP02 or worktree test database");
    return `${url.host}${url.pathname}`;
  }),
);
if (databases.size !== 1)
  throw new Error("DB roles must point to the same isolated AP02 database");
const redis = process.env.REDIS_URL && new URL(process.env.REDIS_URL);
if (!redis || !["127.0.0.1", "localhost"].includes(redis.hostname))
  throw new Error("Use isolated local Redis for this fixture");
if (process.env.EXECUTION_MODE !== "test")
  throw new Error("Set EXECUTION_MODE=test for this fixture");
Object.assign(process.env, {
  APP_ORIGIN: "http://localhost:4320",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_FINANCE: "true",
  ORBIT_LOGISTICS: "true",
  ORBIT_CRM: "true",
  ORBIT_CONTRACTS: "true",
  ORBIT_SUPPORT: "true",
  ORBIT_WORK: "true",
  ORBIT_COLLABORATION: "true",
  ORBIT_SALES: "true",
  ORBIT_INVENTORY: "true",
  ORBIT_PURCHASING: "true",
  ORBIT_ENTITLEMENT_MODE: "internal",
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  LOG_LEVEL: "silent",
});

configureLocalFiles();
if (mode === "seed") {
  try {
    await seed();
  } finally {
    await closeDatabase();
  }
} else {
  await serve();
}

function configureLocalFiles() {
  if (process.env.FILES_BACKEND && process.env.FILES_BACKEND !== "database")
    throw new Error("Use encrypted database Files for the local AP02 fixture");
  if (!process.env.FILES_ENCRYPTION_KEY) {
    mkdirSync(".runtime/ap02", { recursive: true });
    const keyFile = ".runtime/ap02/browser-files-key";
    if (!existsSync(keyFile))
      writeFileSync(keyFile, randomBytes(32).toString("hex"), {
        mode: 0o600,
        flag: "wx",
      });
    process.env.FILES_ENCRYPTION_KEY = readFileSync(keyFile, "utf8").trim();
  }
  process.env.FILES_BACKEND = "database";
  process.env.ORBIT_FILES = "true";
}

async function seed() {
  mkdirSync(".runtime/ap02", { recursive: true });
  registerModules();
  if (existsSync(seedFile)) {
    const existing = JSON.parse(readFileSync(seedFile, "utf8")) as {
      projectId: string;
      workspaceId: string;
      userId: string;
      partnerId: string;
    };
    if (
      await authDb.project.findUnique({
        where: { id: existing.projectId },
        select: { id: true },
      })
    ) {
      await ensurePurchasingArticle(
        existing.workspaceId,
        existing.projectId,
        existing.userId,
      );
      await ensureFinanceHistory(existing);
      await ensureFinanceTurnover(existing);
      await ensureLogisticsHistory(existing);
      await ensureContractHistory(existing);
      await ensureSupportHistory(existing);
      enableFixtureEntitlement(existing.workspaceId);
      await ensurePurchasingHistory(existing);
      await ensureWorkHistory(existing);
      await ensureCalendarHistory(existing);
      console.log("Preserved the existing isolated AP02 browser fixture");
      return;
    }
  }
  const email = `ap02-browser-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const { user } = await makeAuth().api.signUpEmail({
    body: { email, password, name: "Synthetic AP02 owner" },
  });
  const workspace = await authDb.workspace.create({
    data: {
      name: "AP02 browser workspace",
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  const project = await authDb.project.create({
    data: {
      workspaceId: workspace.id,
      name: "AP02 synthetic sales and purchasing",
      language: "en",
      timezone: "Europe/Berlin",
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  const tenant = { workspaceId: workspace.id, projectId: project.id };
  const partner = await scoped(workspace.id, project.id, async (tx) => {
    await tx.projectModule.createMany({
      data: ["crm", "sales", "finance", "purchasing", "inventory"].map(
        (moduleId) => ({
          ...tenant,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        }),
      ),
    });
    const partner = await tx.financeCounterparty.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name: "AP02 Synthetic Customer",
        normalizedName: "ap02 synthetic customer",
        roles: ["customer", "supplier"],
      },
    });
    const company = await tx.crmCompany.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name: partner.name,
        counterpartyId: partner.id,
        externalKey: "ap02-customer",
      },
    });
    for (let index = 1; index <= 12; index++) {
      const offer = await tx.financeSaleOffer.create({
        data: {
          ...tenant,
          id: randomUUID(),
          companyId: company.id,
          revision: 1,
          externalKey: `AP02-OFFER-${String(index).padStart(2, "0")}`,
          snapshot: { recipient: { name: partner.name }, lines: [] },
        },
      });
      if (index !== 1) continue;
      const order = await tx.financeSaleOrder.create({
        data: {
          ...tenant,
          id: randomUUID(),
          offerId: offer.id,
          externalKey: "AP02-SALES-ORDER-01",
        },
      });
      const delivery = await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          orderId: order.id,
          externalKey: "AP02-DELIVERY-01",
          requestHash: "synthetic",
          lines: [],
          deliveredOn: new Date(),
        },
      });
      const issuer = await tx.financeIssuerRelease.create({
        data: {
          ...tenant,
          id: randomUUID(),
          profileVersion: 1,
          approvedBy: user.id,
          snapshot: { bank: "synthetic only" },
        },
      });
      await tx.financeIssuedInvoice.create({
        data: {
          ...tenant,
          id: randomUUID(),
          number: "AP02-INVOICE-01",
          deliveryId: delivery.id,
          issuerReleaseId: issuer.id,
          snapshot: { address: "synthetic only" },
          pdf: readFileSync("apps/api/tests/fixtures/finance/invoice.pdf"),
          sha256: "synthetic",
        },
      });
    }
    return partner;
  });
  await ensurePurchasingArticle(workspace.id, project.id, user.id);
  const historySeed = {
    workspaceId: workspace.id,
    projectId: project.id,
    userId: user.id,
    partnerId: partner.id,
  };
  await ensureFinanceHistory(historySeed);
  await ensureFinanceTurnover(historySeed);
  await ensureLogisticsHistory(historySeed);
  await ensureContractHistory(historySeed);
  await ensureSupportHistory(historySeed);
  enableFixtureEntitlement(workspace.id);
  await ensurePurchasingHistory(historySeed);
  await ensureWorkHistory(historySeed);
  await ensureCalendarHistory(historySeed);
  writeFileSync(
    seedFile,
    JSON.stringify({
      email,
      password,
      userId: user.id,
      projectId: project.id,
      workspaceId: workspace.id,
      partnerId: partner.id,
    }),
    { mode: 0o600 },
  );
  console.log("Isolated AP02 browser seed ready");
}

async function ensurePurchasingArticle(
  workspaceId: string,
  projectId: string,
  userId: string,
) {
  await scoped(workspaceId, projectId, async (tx) => {
    const sku = "AP02-SOURCE-ARTICLE";
    if (
      await tx.inventoryArticle.findFirst({
        where: { workspaceId, projectId, sku },
        select: { id: true },
      })
    )
      return;
    await insertArticle(
      tx,
      { workspaceId, projectId, userId, role: "owner" },
      {
        sku,
        name: "AP02 Synthetic Purchasing Article",
        baseUnitCode: "piece",
        ean: "04006381333931",
        activate: true,
      },
    );
  });
}

async function ensurePurchasingHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const scope = { ...tenant, userId, role: "owner" as const };
    const previous = await tx.purchasingSupplierSource.findFirst({
      where: { ...tenant, supplierSku: "AP02-NATIVE-PRICE" },
      select: { id: true },
    });
    if (previous) return;
    const supplier =
      (await tx.purchasingSupplier.findFirst({
        where: { ...tenant, partnerId },
        select: { id: true },
      })) ?? (await registerSupplier(tx, scope, { partnerId }));
    const article = await insertArticle(tx, scope, {
      sku: "AP02-PARTNER-PRICE-ARTICLE",
      name: "Synthetic Partner Price Article",
      baseUnitCode: "piece",
      activate: true,
    });
    const source = await registerSource(tx, scope, supplier.id, {
      articleId: article.id,
      supplierSku: "AP02-NATIVE-PRICE",
    });
    const first = await appendPrice(tx, scope, supplier.id, source.id, {
      version: source.version,
      currency: "USD",
      net: "12.123456",
      unitCode: "piece",
      validFrom: "2026-03-01",
    });
    const second = await appendPrice(tx, scope, supplier.id, source.id, {
      version: first.sourceVersion,
      currency: "EUR",
      net: "11.25",
      unitCode: "piece",
      validFrom: "2026-03-02",
    });
    const draft = await saveOrderDraft(tx, scope, {
      requestId: randomUUID(),
      supplierId: supplier.id,
      currency: "EUR",
      priceOn: "2026-03-02",
      lines: [
        {
          sourceId: source.id,
          expectedSourceVersion: second.sourceVersion,
          expectedPriceId: second.id,
          unitCode: second.unitCode,
          quantity: "3",
        },
      ],
    });
    await issuePurchaseOrder(tx, scope, draft.id, {
      requestId: randomUUID(),
      promisedDeliveryOn: "2026-03-07",
      shipTo: {
        name: "Synthetic warehouse",
        street: "Example Street 1",
        postalCode: "10115",
        city: "Berlin",
        country: "DE",
      },
    });
  });
}

async function ensureWorkHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const scope = { ...tenant, userId, role: "owner" as const };
    await tx.projectModule.upsert({
      where: {
        workspaceId_projectId_moduleId: { ...tenant, moduleId: "work" },
      },
      create: {
        ...tenant,
        moduleId: "work",
        moduleVersion: "1.0.0",
        enabled: true,
      },
      update: { enabled: true },
    });
    const attachedTitle = "AP02 Work attached task";
    const original = await tx.workTask.findFirst({
      where: { ...tenant, visibility: "project", title: attachedTitle },
      select: { id: true },
    });
    const actor = { kind: "user", id: userId } as const;
    if (!original) {
      const attached = await createTask(
        tx,
        scope,
        { title: attachedTitle },
        actor,
      );
      await linkWorkPartnerTask(tx, scope, partnerId, { id: attached.id });
      await createTask(tx, scope, { title: "AP02 Work unlinked task" }, actor);
      await capturePersonal(tx, scope, { title: "AP02 Work private task" });
    }
  });
}

async function ensureCalendarHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const scope = { ...tenant, userId, role: "owner" as const };
    const moduleId = "collaboration";
    await tx.projectModule.upsert({
      where: { workspaceId_projectId_moduleId: { ...tenant, moduleId } },
      create: { ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true },
      update: { enabled: true },
    });
    const title = "AP02 Calendar partner review";
    if (
      await tx.workMeetingSeries.findFirst({
        where: { ...tenant, title, organizerId: userId },
        select: { id: true },
      })
    )
      return;
    const { sessions } = await createSeries(tx, scope, {
      title,
      firstLocal: "2026-03-16T10:00",
      timeZone: "Europe/Berlin",
      durationMinutes: 45,
      participantIds: [userId],
      agenda: "Synthetic native agenda only",
    });
    await linkCalendarPartnerSession(tx, scope, partnerId, sessions[0]!.id);
  });
}

async function ensureFinanceHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const number = "AP02-FH-USD";
    const existing = await tx.financeInvoice.findFirst({
      where: { workspaceId, projectId, counterpartyId: partnerId, number },
      select: { id: true },
    });
    if (existing) return;

    const scope = { workspaceId, projectId, userId, role: "owner" as const };
    await applyFinanceTemplate(tx, scope);
    const category = await tx.financeCategory.findFirstOrThrow({
      where: { workspaceId, projectId, name: "Revenue", kind: "income" },
      select: { id: true },
    });
    const bank = await tx.financeAccount.findFirstOrThrow({
      where: { workspaceId, projectId, code: "1000" },
      select: { id: true },
    });
    const document = (
      number: string,
      issueDate: string,
      amount: string,
      currency = "USD",
      creditsInvoiceId?: string,
    ) =>
      createInvoice(tx, scope, {
        kind: creditsInvoiceId ? "credit_note" : "invoice",
        direction: "receivable",
        counterpartyId: partnerId,
        number,
        issueDate,
        currency,
        ...(currency === "EUR" ? { rateOverride: "1.1" } : {}),
        ...(creditsInvoiceId ? { creditsInvoiceId } : {}),
        lines: [
          {
            description: "Synthetic partner history line",
            amount,
            tax: "0",
            categoryId: category.id,
            allocation: [],
          },
        ],
      });

    const invoice = await document(number, "2025-01-12", "100");
    await document("AP02-FH-EUR", "2025-01-11", "25", "EUR");
    for (let index = 1; index <= 9; index++) {
      await document(`AP02-FH-PAGE-${index}`, "2025-01-10", "15");
    }
    await document(
      "AP02-FH-CREDIT",
      "2025-01-13",
      "10",
      "USD",
      invoice.invoiceId,
    );
    const payment = (date: string, amountMicros: bigint) =>
      recordPayment(tx, scope, {
        direction: "incoming",
        accountId: bank.id,
        date,
        currency: "USD",
        amountMicros,
        reference: "PRIVATE-SYNTHETIC-PAYMENT-REFERENCE",
        allocations: [{ invoiceId: invoice.invoiceId, amountMicros }],
      });
    await payment("2025-01-14", 35_000_000n);
    const corrected = await payment("2025-01-15", 5_000_000n);
    await voidPayment(tx, scope, corrected.paymentId, {
      reason: "Synthetic partner history correction",
    });
  });
}

async function ensureFinanceTurnover({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const number = "AP02-TURNOVER-VOID";
    if (
      await tx.financeInvoice.findFirst({
        where: { ...tenant, counterpartyId: partnerId, number },
        select: { id: true },
      })
    )
      return;

    const scope = { ...tenant, userId, role: "owner" as const };
    const category = await tx.financeCategory.findFirstOrThrow({
      where: { ...tenant, name: "Revenue", kind: "income" },
      select: { id: true },
    });
    const { invoiceId } = await createInvoice(tx, scope, {
      kind: "invoice",
      direction: "receivable",
      counterpartyId: partnerId,
      number,
      issueDate: "2024-12-10",
      currency: "USD",
      lines: [
        {
          description: "Synthetic turnover correction",
          amount: "40",
          tax: "7",
          categoryId: category.id,
          allocation: [],
        },
      ],
    });
    await voidInvoice(tx, scope, invoiceId, {
      version: 1,
      reason: "Synthetic turnover correction",
    });
  });
}

async function ensureLogisticsHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const moduleId = "logistics";
    await tx.projectModule.upsert({
      where: {
        workspaceId_projectId_moduleId: { ...tenant, moduleId },
      },
      create: { ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true },
      update: { enabled: true },
    });

    const company = await tx.crmCompany.findFirstOrThrow({
      where: { ...tenant, counterpartyId: partnerId },
      select: { id: true },
    });
    const delivery = await tx.financeDelivery.findFirstOrThrow({
      where: { ...tenant, externalKey: "AP02-DELIVERY-01" },
      select: { id: true },
    });
    const outboundKey = "AP02-LH-OUTBOUND-01";
    if (
      await tx.financeShipment.findFirst({
        where: { ...tenant, companyId: company.id, externalKey: outboundKey },
        select: { id: true },
      })
    )
      return;

    const firstId = randomUUID();
    const inboundId = randomUUID();
    const fileScope = { ...tenant, userId, role: "owner" as const };
    const labelBytes = readFileSync(
      "apps/api/tests/fixtures/finance/invoice.pdf",
    );
    const outboundLabel = await storeGeneratedPdf(tx, fileScope, {
      moduleId,
      bytes: labelBytes,
      name: "ap02-logistics-test-outbound.pdf",
    });
    const inboundLabel = await storeGeneratedPdf(tx, fileScope, {
      moduleId,
      bytes: labelBytes,
      name: "ap02-logistics-test-inbound.pdf",
    });
    const returnedAt = new Date("2025-01-23T12:00:00.000Z");
    const deliveredAt = new Date("2025-01-20T14:00:00.000Z");
    const shipmentCommon = {
      ...tenant,
      companyId: company.id,
      deliveryId: delivery.id,
      carrier: "synthetic-carrier",
      service: "synthetic-service",
      requestHash: "ap02-logistics-history-fixture",
      parcel: { recipient: "PRIVATE-SYNTHETIC-SHIPPING-ADDRESS" },
      lines: [],
    };

    // Historical fixtures use the native records directly. No carrier action is started.
    await tx.financeShipment.createMany({
      data: Array.from({ length: 11 }, (_, i) => {
        const id = i === 0 ? firstId : randomUUID();
        const externalKey = `AP02-LH-OUTBOUND-${String(i + 1).padStart(2, "0")}`;
        return {
          ...shipmentCommon,
          id,
          externalKey,
          providerReference: `ap02-logistics:${id}`,
          createdAt: new Date(Date.UTC(2025, 0, 20 - i, 12)),
          bookingState: i === 0 ? "booked" : "pending",
          status: i === 0 ? "delivered" : "pending",
          lastEventAt: i === 0 ? deliveredAt : null,
          ...(i === 0
            ? {
                labelFileId: outboundLabel.id,
                trackingNumber: "PRIVATE-SYNTHETIC-OUTBOUND-TRACKING",
                bookingId: "PRIVATE-SYNTHETIC-OUTBOUND-BOOKING",
              }
            : {}),
        };
      }),
    });
    await tx.financeShipment.create({
      data: {
        ...shipmentCommon,
        id: inboundId,
        externalKey: "AP02-LH-INBOUND-01",
        providerReference: `ap02-logistics:${inboundId}`,
        createdAt: new Date("2025-01-21T11:00:00.000Z"),
        bookingState: "booked",
        status: "delivered",
        lastEventAt: returnedAt,
        labelFileId: inboundLabel.id,
        trackingNumber: "PRIVATE-SYNTHETIC-INBOUND-TRACKING",
        bookingId: "PRIVATE-SYNTHETIC-INBOUND-BOOKING",
        originShipmentId: firstId,
      },
    });
    await tx.financeReturnCase.create({
      data: {
        ...tenant,
        id: randomUUID(),
        externalKey: "AP02-LH-RETURN-01",
        requestHash: "ap02-logistics-history-fixture",
        companyId: company.id,
        originShipmentId: firstId,
        shipmentId: inboundId,
        state: "received",
        createdAt: new Date("2025-01-21T10:00:00.000Z"),
        receivedAt: returnedAt,
        reason: "PRIVATE-SYNTHETIC-RETURN-REASON",
        customerMessage: "PRIVATE-SYNTHETIC-CUSTOMER-MESSAGE",
        createdBy: userId,
      },
    });
    await tx.financeTrackingEvent.createMany({
      data: [
        { shipmentId: firstId, occurredAt: deliveredAt },
        { shipmentId: inboundId, occurredAt: returnedAt },
      ].map(({ shipmentId, occurredAt }) => ({
        ...tenant,
        id: randomUUID(),
        shipmentId,
        externalKey: "ap02-fixture-delivery",
        state: "delivered",
        occurredAt,
        notified: false,
      })),
    });
  });
}

async function ensureContractHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  const tenant = { workspaceId, projectId };
  const moduleId = "contracts";
  const supplierTitle = "AP02-CH-SUPPLIER-01";
  const company = await scoped(workspaceId, projectId, async (tx) => {
    await tx.projectModule.upsert({
      where: { workspaceId_projectId_moduleId: { ...tenant, moduleId } },
      create: { ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true },
      update: { enabled: true },
    });
    const target = await tx.crmCompany.findFirstOrThrow({
      where: { ...tenant, counterpartyId: partnerId },
      select: { id: true },
    });
    const existing = await tx.financeContract.findFirst({
      where: { ...tenant, companyId: target.id, title: supplierTitle },
      select: { id: true },
    });
    return existing ? null : target;
  });
  if (!company) return;

  const email = `ap02-contract-reader-${projectId}@example.invalid`;
  const priorReader = await authDb.user.findUnique({
    where: { email },
    select: { id: true },
  });
  const reader =
    priorReader ??
    (
      await makeAuth().api.signUpEmail({
        body: {
          email,
          password: randomBytes(24).toString("base64url"),
          name: "Synthetic contract reader",
        },
      })
    ).user;
  await authDb.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId, userId: reader.id } },
    create: { workspaceId, userId: reader.id, role: "editor" },
    update: {},
  });
  await authDb.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: reader.id } },
    create: { ...tenant, userId: reader.id, role: "editor" },
    update: {},
  });

  await scoped(workspaceId, projectId, async (tx) => {
    const ownerScope = { ...tenant, userId, role: "owner" as const };
    for (let index = 1; index <= 9; index++) {
      await createContract(tx, ownerScope, {
        companyId: company.id,
        kind: "customer",
        title: `AP02-CH-PAGE-${String(index).padStart(2, "0")}`,
        responsibleId: userId,
        readerIds: [userId],
      });
    }
    await createContract(tx, ownerScope, {
      companyId: company.id,
      kind: "customer",
      title: "AP02-CH-CUSTOMER-01",
      responsibleId: userId,
      readerIds: [userId],
    });
    const supplier = await createContract(tx, ownerScope, {
      companyId: company.id,
      kind: "supplier",
      title: supplierTitle,
      responsibleId: userId,
      readerIds: [userId],
    });
    await approveContractRevision(tx, ownerScope, supplier.id, {
      version: 1,
      wording: "Synthetic original contract wording.",
      deadlineLocal: "2027-01-15T12:00",
      timeZone: "UTC",
      confirmed: true,
    });
    await approveContractRevision(tx, ownerScope, supplier.id, {
      version: 2,
      wording: "Synthetic current contract wording.",
      deadlineLocal: "2027-02-20T12:00",
      timeZone: "UTC",
      confirmed: true,
    });
    await createContract(
      tx,
      { ...tenant, userId: reader.id, role: "editor" },
      {
        companyId: company.id,
        kind: "supplier",
        title: "PRIVATE-AP02-CH",
        responsibleId: reader.id,
        readerIds: [reader.id],
      },
    );
  });
}

async function ensureSupportHistory({
  workspaceId,
  projectId,
  userId,
  partnerId,
}: {
  workspaceId: string;
  projectId: string;
  userId: string;
  partnerId: string;
}) {
  await scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const scope = { ...tenant, userId, role: "owner" as const };
    const moduleId = "support";
    await tx.projectModule.upsert({
      where: { workspaceId_projectId_moduleId: { ...tenant, moduleId } },
      create: { ...tenant, moduleId, moduleVersion: "1.0.0", enabled: true },
      update: { enabled: true },
    });

    const subject = "AP02-ST-LINKED-01";
    if (
      await tx.supportTicket.findFirst({
        where: { ...tenant, subject },
        select: { id: true },
      })
    )
      return;

    const { inbox } = await createInbox(tx, scope, {
      name: "Synthetic AP02 Support inbox",
      channels: ["widget"],
      allowedOrigins: ["https://ap02-fixture.example.invalid"],
      aiMode: "off",
    });
    const contact = {
      name: "AP02 Synthetic Customer",
      email: "ap02-support-customer@example.invalid",
      emailVerified: true,
    };
    const linked = await createTicket(tx, scope, {
      inboxId: inbox.id,
      channel: "widget",
      inbound: {
        externalId: "ap02-st-linked-01",
        contact,
        subject,
        bodyText: "PRIVATE-AP02-ST-LINKED-CUSTOMER-MESSAGE",
        attachments: [],
      },
    });
    await createTicket(tx, scope, {
      inboxId: inbox.id,
      channel: "widget",
      contactId: linked.contactId,
      inbound: {
        externalId: "ap02-st-unlinked-01",
        contact,
        subject: "AP02-ST-UNLINKED-01",
        bodyText: "Synthetic second support ticket with the same contact.",
        attachments: [],
      },
    });
    await createLink(
      tx,
      scope,
      {
        source: { type: "support.ticket", id: linked.ticketId },
        target: { type: "crm.partner", id: partnerId },
        relation: "relates_to",
      },
      { kind: "user", id: userId },
    );
  });
}

function enableFixtureEntitlement(fixtureWorkspaceId: string) {
  const grant = defaultEntitlements();
  const allowed = new Set([...(grant.modulesAllowed ?? []), "purchasing"]);
  const modules = { ...grant.license!.modules, purchasing: "active" as const };
  setEntitlementsResolver((workspaceId) =>
    workspaceId === fixtureWorkspaceId
      ? {
          ...grant,
          modulesAllowed: allowed,
          license: { ...grant.license!, modules },
        }
      : grant,
  );
}

async function serve() {
  const fixture = JSON.parse(readFileSync(seedFile, "utf8")) as {
    workspaceId: string;
  };
  enableFixtureEntitlement(fixture.workspaceId);
  const app = await buildServer();
  await app.listen({ port: 4321, host: "127.0.0.1" });
  console.log("Isolated AP02 browser API ready");
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      await app.close();
      await closeDatabase();
      process.exit(0);
    });
  }
}
