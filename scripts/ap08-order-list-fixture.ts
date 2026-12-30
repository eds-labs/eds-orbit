/** Synthetic AP08 Sales Orders browser fixture. Uses this worktree's local Postgres only. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  loadWorktreeTestEnv,
  testUrlKeys,
  worktreeTestDatabase,
} from "./test-database.ts";

const operation = process.argv[2];
const commerce = process.env.E2E_AP08_WF09_1 === "1";
const deliveryFollowup = process.env.E2E_AP08_DELIVERY_FOLLOWUP === "1";
const composer = process.env.E2E_AP08_COMPOSER === "1";
const workflowDesigner = process.env.E2E_AP08_WF07 === "1";
const documentOutput = process.env.E2E_AP08_WF08 === "1";
const shipmentWorkflow = documentOutput || process.env.E2E_AP08_WF04 === "1";
const erpWorkflows = documentOutput || workflowDesigner || process.env.E2E_AP08_WF06 === "1";
const orderReview = erpWorkflows || process.env.E2E_AP08_WF05 === "1";
const browserPort = erpWorkflows ? 4336 : 4320;
const apiPort = erpWorkflows ? 4337 : 4321;
if (operation !== "seed" && operation !== "serve" && operation !== "worker")
  throw new Error("Use seed, serve or worker");
if (operation === "worker" && !deliveryFollowup && !composer && !orderReview)
  throw new Error("The worker requires a synthetic delivery, composer, order review, or ERP workflow fixture");
if (loadWorktreeTestEnv() !== worktreeTestDatabase(process.cwd()))
  throw new Error("Prepare this worktree's isolated test database first");
for (const key of testUrlKeys) process.env[key.slice(5)] = process.env[key];

const directory = ".runtime/ap08";
const representatives = process.env.E2E_AP08_REPRESENTATIVES === "1";
const advances = process.env.E2E_AP08_ADVANCES === "1";
const xrechnung = process.env.E2E_AP08_XRECHNUNG === "1";
const recurring = process.env.E2E_AP08_RECURRING === "1";
const milestone = process.env.E2E_AP08_MILESTONE === "1";
const workspaceScale = process.env.E2E_AP08_UX21 === "1";
const fixtureFile = `${directory}/${commerce ? "browser-commerce-user.json" : erpWorkflows ? "browser-workflows-user.json" : workspaceScale ? "browser-ux21-user.json" : milestone ? "browser-milestone-user.json" : recurring ? "browser-recurring-user.json" : xrechnung ? "browser-xrechnung-user.json" : advances ? "browser-advances-user.json" : representatives ? "browser-representatives-user.json" : "browser-user.json"}`;
const mode = process.env.E2E_AP08_MODE ?? "studio";
const procurement = process.env.E2E_AP08_PROCUREMENT === "1";
const serviceBilling = process.env.E2E_AP08_SERVICE_BILLING === "1";
const invoiceIssuance =
  xrechnung || process.env.E2E_AP08_INVOICE_ISSUANCE === "1";
const returns = process.env.E2E_AP08_RETURNS === "1";
const dispatch = shipmentWorkflow || process.env.E2E_AP08_DISPATCH === "1";
const output = process.env.E2E_AP08_OUTPUT === "1";
if (composer && !output) throw new Error("The composer worker requires the synthetic Email module");
const termsAcceptance = process.env.E2E_AP08_TERMS === "1";
const optionalModules = [
  ...(milestone ? ["work"] : []),
  ...(procurement ? ["purchasing"] : []),
  ...(procurement || returns || dispatch || orderReview ? ["logistics"] : []),
  ...(representatives ? ["representatives"] : []),
  ...(commerce ? ["commerce"] : []),
];
if (!["studio", "native", "unlicensed"].includes(mode))
  throw new Error("Use studio, native or unlicensed");
Object.assign(process.env, {
  APP_ORIGIN: `http://localhost:${browserPort}`,
  REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:56379",
  AUTH_SECRET: randomBytes(32).toString("base64url"),
  ORBIT_SETUP_TOKEN: randomBytes(32).toString("base64url"),
  CREDENTIAL_KEY: randomBytes(32).toString("hex"),
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
  ORBIT_ENTITLEMENT_MODE: mode === "unlicensed" ? "licensed" : "internal",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_ADMINISTRATION: "true",
  ORBIT_ACCOUNT: "true",
  ORBIT_SALES: "true",
  ...(commerce && {
    ORBIT_API_V1: "true",
    ORBIT_COMMERCE: "true",
    ORBIT_COMMERCE_CHANNEL_PRICING: "true",
    ORBIT_COMMERCE_ORDER_IMPORT: "true",
    ORBIT_COMMERCE_ORDER_LIFECYCLE: "true",
    ORBIT_COMMERCE_ORDER_HANDOFF: "true",
    ORBIT_COMMERCE_CHANNEL_STOCK: "true",
    ORBIT_SALES_AUTO_RESERVE_RECEIPTS: "true",
  }),
  ...(deliveryFollowup && { ORBIT_SALES_DELIVERY_FOLLOWUP: "true" }),
  ...(orderReview && { ORBIT_SALES_ORDER_REVIEW: "true" }),
  ...(erpWorkflows && { ORBIT_ERP_WORKFLOWS: "true" }),
  ORBIT_ERP_WORKFLOW_DESIGNER: String(workflowDesigner),
  ORBIT_CRM: "true",
  ORBIT_INVENTORY: "true",
  ORBIT_FINANCE: "true",
  ...(milestone && { ORBIT_WORK: "true" }),
  ...(representatives && { ORBIT_REPRESENTATIVES: "true" }),
  ORBIT_EMAIL: String(output),
  ORBIT_PURCHASING: String(procurement),
  ORBIT_LOGISTICS: String(procurement || returns || dispatch || orderReview),
  ORBIT_SALES_DISPATCH_WORKSPACE: String(dispatch || orderReview),
  ...((returns || shipmentWorkflow) && {
    ORBIT_FILES: "true",
    FILES_BACKEND: "database",
    FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  }),
  ...(returns && { ORBIT_STUDIO_RETURNS: String(mode !== "native") }),
  ...(shipmentWorkflow && { ORBIT_LOGISTICS_SHIPMENT_WORKFLOW: "true" }),
  ...(documentOutput && {
    ORBIT_ERP_DOCUMENT_OUTPUT: "true",
    ORBIT_ERP_DOCUMENT_OUTPUT_TEST_EXECUTOR: "true",
  }),
  ORBIT_STUDIO_SALES_WORKSPACES: String(mode !== "native"),
  ORBIT_STUDIO_ARTICLE: "false",
  ORBIT_STUDIO_ARTICLE_FULL: "false",
  ORBIT_STUDIO_ADVANCED: "false",
  ORBIT_STUDIO_PARTNER: "false",
  ORBIT_STUDIO_PARTNER_FULL: "false",
  ORBIT_STUDIO_CUSTOMERS: String(
    (process.env.E2E_AP08_SETTLEMENT === "1" || commerce) && mode !== "native",
  ),
  ORBIT_STUDIO_SUPPLIERS: "false",
  ORBIT_STUDIO_TABLES: String(commerce && mode === "studio"),
  ORBIT_STUDIO_QUICK_EDIT: "false",
  ORBIT_STUDIO_PROFILES: String(mode === "studio"),
  LOG_LEVEL: "warn",
});

const { authDb, scoped, closeDatabase } =
  await import("../packages/db/src/index.ts");

if (operation === "seed") {
  const [
    { listTaxClasses },
    { makeAuth },
    { applyFinanceTemplate },
    { setManualRate },
    { bookingInput, createInvoice },
    { recordPayment },
  ] = await Promise.all([
    import("../apps/api/src/modules/inventory/article-master.ts"),
    import("../apps/api/src/auth.ts"),
    import("../apps/api/src/modules/finance/setup.ts"),
    import("../apps/api/src/modules/finance/fx.ts"),
    import("../apps/api/src/modules/finance/invoices.ts"),
    import("../apps/api/src/modules/finance/payments.ts"),
  ]);
  if (representatives) {
    const { registerModules } = await import("../apps/api/src/modules/registry.ts");
    registerModules();
  }
  try {
    const email = `ap08-${randomUUID()}@example.invalid`;
    const password = randomBytes(24).toString("base64url");
    const { user } = await makeAuth().api.signUpEmail({
      body: { email, password, name: "Synthetic Orders owner" },
    });
    await authDb.user.update({
      where: { id: user.id },
      data: { role: "admin", locale: "en" },
    });
    const editorEmail = `ap08-editor-${randomUUID()}@example.invalid`;
    const editorPassword = randomBytes(24).toString("base64url");
    const { user: editor } = await makeAuth().api.signUpEmail({
      body: {
        email: editorEmail,
        password: editorPassword,
        name: "Synthetic Orders editor",
      },
    });
    await authDb.user.update({
      where: { id: editor.id },
      data: { locale: "en" },
    });
    const workspaceAcceptance = termsAcceptance || process.env.E2E_AP08_ORDER_WORKSPACE === "1";
    const viewerEmail = `ap08-viewer-${randomUUID()}@example.invalid`;
    const viewerPassword = randomBytes(24).toString("base64url");
    const viewer = workspaceAcceptance
      ? (await makeAuth().api.signUpEmail({
          body: {
            email: viewerEmail,
            password: viewerPassword,
            name: "Synthetic Orders viewer",
          },
        })).user
      : undefined;
    if (viewer)
      await authDb.user.update({ where: { id: viewer.id }, data: { locale: "en" } });
    const viewers = viewer ? [{ userId: viewer.id, role: "viewer" as const }] : [];
    const members = {
      create: [
        { userId: user.id, role: "owner" },
        { userId: editor.id, role: "editor" },
        ...viewers,
      ],
    };
    const workspace = await authDb.workspace.create({
      data: {
        name: "AP08 Orders Acceptance",
        members: {
          create: [
            { userId: user.id, role: "owner" },
            { userId: editor.id, role: "viewer" },
            ...viewers,
          ],
        },
      },
    });
    const project = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "AP08 Synthetic Orders",
        language: "en",
        timezone: "Europe/Berlin",
        members,
      },
    });
    const sibling = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "AP08 Sibling Project",
        language: "en",
        timezone: "Europe/Berlin",
        members,
      },
    });
    const draftProject = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "AP08 Direct Drafts",
        language: "en",
        timezone: "Europe/Berlin",
        members,
      },
    });
    const draftTenant = {
      workspaceId: workspace.id,
      projectId: draftProject.id,
    };
    const draftCustomer = await scoped(
      workspace.id,
      draftProject.id,
      async (tx) => {
        await tx.projectModule.create({
          data: {
            ...draftTenant,
            moduleId: "sales",
            moduleVersion: "1.0.0",
            enabled: true,
          },
        });
        if (advances)
          await tx.projectModule.create({
            data: {
              ...draftTenant,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled: false,
            },
          });
        const name = "AP08 Direct Draft Customer";
        const partner = await tx.financeCounterparty.create({
          data: {
            ...draftTenant,
            id: randomUUID(),
            name,
            normalizedName: name.toLowerCase(),
            roles: ["customer"],
          },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            ...draftTenant,
            id: randomUUID(),
            partnerId: partner.id,
            number: 1,
          },
        });
        return { id: customer.id, name, partnerId: partner.id };
      },
    );
    const positionProject = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "AP08 Position Editor",
        language: "en",
        timezone: "Europe/Berlin",
        members,
      },
    });
    const positionTenant = {
      workspaceId: workspace.id,
      projectId: positionProject.id,
    };
    for (const moduleId of [
      ...(representatives ? ["representatives"] : []),
      ...(advances ? ["finance"] : []),
    ]) {
      await authDb.projectMemberModuleRole.create({
        data: { ...positionTenant, userId: editor.id, moduleId, role: "none" },
      });
    }
    const positions = await scoped(
      workspace.id,
      positionProject.id,
      async (tx) => {
        await tx.projectModule.createMany({
          data: [
            "sales",
            "crm",
            "inventory",
            ...optionalModules,
            ...(invoiceIssuance || advances || termsAcceptance || orderReview ? ["finance"] : []),
          ].map((moduleId) => ({
            ...positionTenant,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: moduleId !== "inventory" || !serviceBilling,
            ...(advances && moduleId === "finance" && {
              settings: { baseCurrency: "EUR", currencies: ["EUR"] },
            }),
          })),
        });
        const name = "AP08 Position Customer";
        const partner = await tx.financeCounterparty.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            name,
            normalizedName: name.toLowerCase(),
            roles: ["customer"],
          },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            partnerId: partner.id,
            number: 1,
          },
        });
        await tx.salesCustomerNumber.create({
          data: { ...positionTenant, lastNumber: customer.number },
        });
        if (composer)
          await tx.businessPartnerContact.createMany({
            data: [
              { kind: "purchasing", email: "purchasing@example.invalid", preferred: false },
              { kind: "accounting", email: "accounting@example.invalid", preferred: false },
              { kind: "general", email: "delivery@example.invalid", preferred: true },
            ].map((contact) => ({
              ...positionTenant,
              ...contact,
              id: randomUUID(),
              partnerId: partner.id,
              audience: "crm",
              preferredChannel: "email",
            })),
          });
        if (xrechnung) {
          await tx.businessPartnerAddress.create({
            data: {
              ...positionTenant,
              id: randomUUID(),
              partnerId: partner.id,
              audience: "crm",
              kind: "billing",
              street: "14 Synthetic Accounts Avenue",
              city: "Berlin",
              postalCode: "10115",
              countryCode: "DE",
              isDefault: true,
            },
          });
        }
        const { items: taxClasses } = await listTaxClasses(tx, {
          ...positionTenant,
          userId: user.id,
          role: "owner",
        });
        const taxClassId = taxClasses.find(({ managedKind }) => managedKind === "standard")?.id;
        if (!taxClassId) throw new Error("Missing the managed standard tax class");
        await tx.inventoryUnit.create({
          data: {
            ...positionTenant,
            code: "hour",
            label: "Hour",
            dimension: "time",
            factorNumerator: "3600",
            factorDenominator: "1",
          },
        });
        const service = await tx.inventoryArticle.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            sku: "AP08-SERVICE-TAX",
            name: "Synthetic taxable service",
            unit: "hour",
            baseUnitCode: "hour",
            articleType: "service",
            stockMode: "none",
            taxClassId,
          },
        });
        const sku = "AP08-GRID";
        const unit = "piece";
        const article = await tx.inventoryArticle.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            sku,
            unit,
            name: "Synthetic grid kit",
            taxClassId,
            releasedAt: new Date(),
          },
        });
        const cartonArticle = await tx.inventoryArticle.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            sku: "AP08-CARTON",
            unit,
            name: "Synthetic carton test stock",
            taxClassId,
            releasedAt: new Date(),
          },
        });
        const cartonPosition = await tx.financeStockItem.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            articleId: cartonArticle.id,
            sku: cartonArticle.sku,
            unit,
            location: "AP08 Berlin",
            variant: "Carton test stock",
            onHand: 100,
          },
        });
        await tx.inventoryUnit.create({
          data: {
            ...positionTenant,
            code: "carton",
            label: "Carton",
            dimension: "package",
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...positionTenant,
            articleId: cartonArticle.id,
            unitCode: "carton",
            roles: ["sale"],
            numerator: "10",
            denominator: "1",
          },
        });
        const issuer = await tx.financeIssuerRelease.create({
          data: {
            ...positionTenant,
            id: randomUUID(),
            profileVersion: 1,
            approvedBy: user.id,
            snapshot: {
              legalName: xrechnung
                ? "Synthetic AP08 XRechnung Issuer"
                : "Synthetic AP08 Quantity Issuer",
              ...(xrechnung && { vatId: "DE123456789" }),
              address: {
                street: "1 Example Avenue",
                city: "Berlin",
                ...(xrechnung && { postalCode: "10115" }),
                country: "DE",
              },
              bankAccounts: [],
              contact: "",
            },
          },
        });
        const variants = [
          {
            location: "AP08 Berlin",
            variant: "Blue grid kit",
            id: randomUUID(),
          },
          {
            location: "AP08 Hamburg",
            variant: "Red grid kit",
            id: randomUUID(),
          },
        ];
        await tx.financeStockItem.createMany({
          data: variants.map((variant) => ({
            ...positionTenant,
            ...variant,
            articleId: article.id,
            sku,
            unit,
          })),
        });
        const representativePartners = representatives
          ? [
              "Synthetic representative with a long regional business name",
              "Synthetic second representative",
            ].map((name) => ({
              id: randomUUID(),
              name,
              normalizedName: name.toLowerCase(),
            }))
          : [];
        if (representativePartners.length > 0) {
          await tx.financeCounterparty.createMany({
            data: representativePartners.map((representative) => ({
              ...positionTenant,
              ...representative,
            })),
          });
        }
        return {
          customerId: customer.id,
          itemId: variants[0]!.id,
          issuerId: issuer.id,
          cartonItemId: cartonPosition.id,
          serviceArticleId: service.id,
          ...(representatives && {
            customerPartnerId: partner.id,
            representativePartners,
          }),
        };
      },
    );
    if (output) {
      // Preview and approval exercise the actual Sales and queue APIs. The
      // fixture never starts an external sender or connects to a mailbox.
      const { create } = await import("../apps/api/src/platform/shared.ts");
      await scoped(workspace.id, positionProject.id, async (tx) => {
        for (const address of composer
          ? ["sales@example.invalid", "documents@example.invalid"]
          : ["sales@example.invalid"])
          await create(tx, { ...positionTenant, userId: user.id, role: "owner" }, "connectors", {
            provider: "email",
            status: "read_verified",
            ...(address === "documents@example.invalid" && { fromName: "Synthetic document sender" }),
            fromAddress: address,
          });
      });
    }
    await authDb.organizationModule.createMany({
      data: ["sales", "finance", "inventory", "crm", ...optionalModules].map((moduleId) => ({
        workspaceId: workspace.id,
        moduleId,
        enabled: true,
        changedBy: user.id,
      })),
    });
    const procurementSeed = procurement
      ? await scoped(workspace.id, positionProject.id, async (tx) => {
          const label = "AP08 Procurement Part";
          const sku = "AP08-STOCK-PURCHASE";
          const article = await tx.inventoryArticle.create({
            data: {
              ...positionTenant,
              id: randomUUID(),
              sku,
              name: label,
              unit: "piece",
              articleType: "stock",
              lifecycle: "active",
              stockMode: "tracked",
              releasedAt: new Date(),
            },
          });
          const item = await tx.financeStockItem.create({
            data: {
              ...positionTenant,
              id: randomUUID(),
              articleId: article.id,
              sku,
              variant: label,
              unit: "piece",
              location: "AP08 Receiving",
            },
          });
          const supplier = await tx.financeCounterparty.create({
            data: {
              ...positionTenant,
              id: randomUUID(),
              name: "Synthetic procurement supplier",
              normalizedName: "synthetic procurement supplier",
              roles: ["supplier"],
            },
          });
          return { label, articleId: article.id, itemId: item.id, partnerId: supplier.id };
        })
      : undefined;
    await scoped(workspace.id, sibling.id, (tx) =>
      tx.projectModule.createMany({
        data: ["sales", "finance"].map((moduleId) => ({
          workspaceId: workspace.id,
          projectId: sibling.id,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        })),
      }),
    );
    const tenant = { workspaceId: workspace.id, projectId: project.id };
    const overlapNumber = 125;
    const orderRecord = await scoped(workspace.id, project.id, async (tx) => {
      await tx.projectModule.createMany({
        data: ["sales", "finance"].map((moduleId) => ({
          ...tenant,
          moduleId,
          moduleVersion: "1.0.0",
          enabled: true,
        })),
      });
      const name =
        "AP08 Orders Customer With a Long Synthetic Company Name GmbH";
      const partner = await tx.financeCounterparty.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name,
          normalizedName: name.toLowerCase(),
          roles: ["customer"],
        },
      });
      const company = await tx.crmCompany.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name,
          counterpartyId: partner.id,
          externalKey: "ap08-browser-partner",
        },
      });
      const createdAt = new Date("2026-01-15T12:00:00Z");
      const records = Array.from({ length: 126 }, (_, index) => {
        const number = index + 1;
        const closed = number % 3 === 0;
        return {
          orderId: randomUUID(),
          lineId: randomUUID(),
          offerId: randomUUID(),
          externalKey: `AP08-ORDER-${String(number).padStart(3, "0")}`,
          closed,
          line: {
            description:
              number === 126
                ? "Isolated last-page service"
                : "Synthetic consulting service",
            quantity: number === overlapNumber ? 2 : 1,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        };
      });
      await tx.financeSaleOffer.createMany({
        data: records.map(({ offerId, externalKey, line }) => ({
          ...tenant,
          id: offerId,
          companyId: company.id,
          revision: 1,
          externalKey,
          createdAt,
          acceptedAt: createdAt,
          acceptedBy: user.id,
          snapshot: {
            currency: "EUR",
            businessType: "B2B",
            recipient: {
              name,
              address: "1 Sample Road, Example City",
              country: "DE",
            },
            ...(externalKey === "AP08-ORDER-026" && {
              documentAddresses: {
                billing: {
                  id: randomUUID(),
                  kind: "billing",
                  label: null,
                  name,
                  street: "Historical AP08 Lane",
                  houseNumber: "26",
                  extra: null,
                  postalCode: "10115",
                  city: "Berlin",
                  region: null,
                  countryCode: "DE",
                },
              },
            }),
            lines: [line],
          },
        })),
      });
      await tx.financeSaleOrder.createMany({
        data: records.map(({ orderId, offerId, externalKey, closed }) => ({
          ...tenant,
          id: orderId,
          offerId,
          externalKey,
          createdAt,
          status: closed ? "closed" : "open",
        })),
      });
      await tx.financeSaleLine.createMany({
        data: records.map(({ orderId, lineId, externalKey, closed, line }) => ({
          ...tenant,
          id: lineId,
          orderId,
          position: 0,
          ...line,
          delivered: ["AP08-ORDER-026", "AP08-ORDER-125"].includes(externalKey)
            ? 1
            : 0,
          canceled: closed ? 1 : 0,
        })),
      });
      const overlapping = records[overlapNumber - 1]!;
      await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          orderId: overlapping.orderId,
          externalKey: "AP08-SYNTHETIC-UNBILLED-DELIVERY",
          requestHash: "ap08-browser-partial-delivery",
          deliveredOn: createdAt,
          lines: [{ lineId: overlapping.lineId, quantity: 1 }],
        },
      });
      const record = records[25]!;
      const delivery = await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          orderId: record.orderId,
          externalKey: "AP08-SYNTHETIC-DELIVERY",
          requestHash: "ap08-browser-fixture",
          deliveredOn: createdAt,
          lines: [{ lineId: record.lineId, quantity: 1 }],
        },
      });
      // Settlement reads the ledger posting and actual allocations.
      const owner = { ...tenant, userId: user.id, role: "owner" as const };
      const bookingDate = "2026-01-15";
      await applyFinanceTemplate(tx, owner);
      await setManualRate(tx, owner, {
        date: bookingDate,
        currency: "USD",
        perEur: "1.100000",
      });
      const [revenue, bank] = await Promise.all([
        tx.financeCategory.findFirstOrThrow({
          where: { ...tenant, kind: "income", name: "Revenue" },
        }),
        tx.financeAccount.findFirstOrThrow({
          where: { ...tenant, code: "1000" },
        }),
      ]);
      const { invoiceId } = await createInvoice(
        tx,
        owner,
        bookingInput.parse({
          kind: "invoice",
          direction: "receivable",
          counterpartyId: partner.id,
          number: "AP08-BOOKED-INVOICE",
          issueDate: bookingDate,
          currency: "EUR",
          lines: [
            {
              description: record.line.description,
              amount: "30.00",
              tax: "5.70",
              categoryId: revenue.id,
              allocation: [],
            },
          ],
        }),
      );
      const amountMicros = 10_000_000n;
      await recordPayment(tx, owner, {
        direction: "incoming",
        accountId: bank.id,
        date: bookingDate,
        currency: "EUR",
        amountMicros,
        allocations: [{ invoiceId, amountMicros }],
      });
      const issuer = await tx.financeIssuerRelease.create({
        data: {
          ...tenant,
          id: randomUUID(),
          profileVersion: 1,
          approvedBy: user.id,
          snapshot: { name: "Synthetic issuer", country: "DE" },
        },
      });
      const pdf = readFileSync(
        new URL(
          "../apps/api/tests/fixtures/finance/invoice.pdf",
          import.meta.url,
        ),
      );
      const issued = await tx.financeIssuedInvoice.create({
        data: {
          ...tenant,
          id: randomUUID(),
          number: "AP08-SYNTHETIC-INVOICE",
          issuerReleaseId: issuer.id,
          deliveryId: delivery.id,
          invoiceId,
          snapshot: { issueDate: "2026-01-15" },
          pdf,
          sha256: createHash("sha256").update(pdf).digest("hex"),
        },
      });
      if (workspaceScale) {
        // Archived synthetic fixtures for list-scale acceptance. The ordinary
        // seed keeps its two deliveries and one booked invoice for older tests.
        const archives = records
          .filter((entry) => entry !== record && entry !== overlapping)
          .map(({ orderId, lineId, externalKey }) => ({
            ...tenant,
            id: randomUUID(),
            orderId,
            externalKey: externalKey.replace("ORDER", "DELIVERY"),
            requestHash: `ux21-${externalKey}`,
            deliveredOn: createdAt,
            lines: [{ lineId, quantity: 1 }],
          }));
        await tx.financeSaleLine.updateMany({
          where: {
            ...tenant,
            id: { in: archives.map((entry) => entry.lines[0]!.lineId) },
          },
          data: { delivered: 1, canceled: 0 },
        });
        await tx.financeDelivery.createMany({ data: archives });
        const sha256 = createHash("sha256").update(pdf).digest("hex");
        await tx.financeIssuedInvoice.createMany({
          data: archives.map((entry) => ({
            ...tenant,
            id: randomUUID(),
            number: entry.externalKey.replace("DELIVERY", "INVOICE"),
            issuerReleaseId: issuer.id,
            deliveryId: entry.id,
            snapshot: {
              issueDate: bookingDate,
              currency: "EUR",
              total: "35.70",
              recipient: { name, address: "1 Sample Road", country: "DE" },
            },
            pdf,
            sha256,
          })),
        });
      }
      return {
        id: record.orderId,
        number: record.externalKey,
        offerId: record.offerId,
        deliveryId: delivery.id,
        invoiceId: issued.id,
        ...(workspaceAcceptance && {
          samples: {
            open: { id: records[0]!.orderId, number: records[0]!.externalKey },
            partlyDelivered: { id: overlapping.orderId, number: overlapping.externalKey },
            cancelled: { id: records[26]!.orderId, number: records[26]!.externalKey },
          },
        }),
      };
    });
    const terms = termsAcceptance
      ? await (await import("./ap08-ux13-fixture.ts")).seedAp08Ux13(positionTenant)
      : undefined;
    const commerceOrigin = commerce
      ? await (await import("./ap08-wf09-commerce-fixture.ts")).seedCommerceOrigin(positionTenant)
      : undefined;
    const search = process.env.E2E_AP08_SEARCH === "1"
      ? await (await import("./ap08-search-fixture.ts")).seedAp08Search(
          positionTenant,
          { workspaceId: workspace.id, projectId: sibling.id },
          user.id,
        )
      : undefined;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(
      fixtureFile,
      JSON.stringify({
        email,
        password,
        ...tenant,
        siblingProjectId: sibling.id,
        draftProjectId: draftProject.id,
        draftCustomer,
        positionProjectId: positionProject.id,
        positions,
        search,
        terms,
        commerceOrigin,
        procurement: procurementSeed,
        editor: { id: editor.id, email: editorEmail, password: editorPassword },
        orderRecord,
        ...(viewer && { viewer: { id: viewer.id, email: viewerEmail, password: viewerPassword } }),
      }),
      {
        mode: 0o600,
      },
    );
    console.log(
      "Seeded 126 isolated synthetic Sales orders and one linked document chain",
    );
  } finally {
    await closeDatabase();
  }
} else {
  if (deliveryFollowup || composer || orderReview) {
    const { workspaceId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      workspaceId: string;
    };
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(workspaceId))
      throw new Error("Missing synthetic isolated worker workspace");
    const namespace = `ap08-${erpWorkflows ? "erp-workflows" : composer ? "composer" : orderReview ? "order-review" : "followup"}-${workspaceId.slice(0, 8)}`;
    Object.assign(process.env, {
      QUEUE_NAMESPACE: namespace,
      PUBLISHER_INSTANCE_ID: namespace,
      WORKER_WORKSPACE_ALLOWLIST: workspaceId,
      WORKER_HEALTH_FILE: `${directory}/${namespace}-worker.json`,
      LIVE_RAG_EVAL_PASSED: "false",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
    });
  }
  if (advances) {
    const { positionProjectId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      positionProjectId: string;
    };
    process.env.ORBIT_F06_ADVANCES_PROJECT_ID = positionProjectId;
  }
  if (xrechnung) {
    const { positionProjectId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      positionProjectId: string;
    };
    process.env.ORBIT_XRECHNUNG_PILOT_PROJECT_ID = positionProjectId;
  }
  if (recurring) {
    const { positionProjectId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      positionProjectId: string;
    };
    process.env.ORBIT_SALES_RECURRING_PILOT_PROJECT_ID = positionProjectId;
  }
  if (milestone) {
    const { positionProjectId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      positionProjectId: string;
    };
    process.env.ORBIT_SALES_MILESTONE_PILOT_PROJECT_ID = positionProjectId;
  }
  if (mode === "unlicensed" || procurement || representatives || commerce) {
    const { defaultEntitlements, setEntitlementsResolver } =
      await import("../apps/api/src/platform/entitlements/entitlements.ts");
    const { workspaceId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
      workspaceId: string;
    };
    setEntitlementsResolver((id) => {
      if (id !== workspaceId)
        throw new Error(
          "Only the synthetic orders workspace is licensed in this fixture",
        );
      const entitlements = defaultEntitlements(procurement);
      if (commerce) {
        return { ...entitlements, modulesAllowed: new Set([...entitlements.modulesAllowed!, "commerce"]) };
      }
      if (!representatives) return entitlements;
      return {
        ...entitlements,
        modulesAllowed: new Set([...entitlements.modulesAllowed!, "representatives"]),
        license: entitlements.license && {
          ...entitlements.license,
          modules: { ...entitlements.license.modules, representatives: "active" },
        },
      };
    });
  }
  if (returns) {
    const { FixtureCarrier } = await import("../apps/api/tests/fixtures/customer-shipping.ts");
    const { setShippingCarrierForTests } = await import("../apps/api/src/modules/logistics/carrier.ts");
    const { workspaceId } = JSON.parse(readFileSync(fixtureFile, "utf8")) as { workspaceId: string };
    const carrier = new FixtureCarrier(`${directory}/carrier-${workspaceId}.json`);
    carrier.track = async () => [{
      externalKey: "synthetic-delivery-confirmation",
      state: "delivered",
      occurredAt: "2026-12-12T12:00:00.000Z",
    }];
    setShippingCarrierForTests(carrier);
  }
  if (operation === "worker") {
    if (composer) {
      const { setMailFactoriesForTests } = await import("../apps/api/src/platform/email/transport.ts");
      const refuseNetwork = () => { throw new Error("Network email is disabled for this fixture"); };
      setMailFactoriesForTests({
        transport: refuseNetwork,
        mailbox: refuseNetwork,
        checkHost: async () => refuseNetwork(),
        testDelivery: async ({ from, to, subject, text, messageId, attachment }) => {
          if (![from.address, ...to].every((address) => address.endsWith("@example.invalid")))
            throw new Error("Only synthetic example.invalid addresses may be captured");
          appendFileSync(`${directory}/email-capture.jsonl`, JSON.stringify({
            from,
            to,
            subject,
            text,
            messageId,
            ...(attachment && {
              attachment: {
                filename: attachment.filename,
                sha256: createHash("sha256").update(attachment.content).digest("hex"),
                contentType: attachment.contentType,
              },
            }),
          }) + "\n", { mode: 0o600 });
        },
      });
    }
    await import("../apps/worker/src/main.ts");
  } else {
    const { buildServer } = await import("../apps/api/src/server.ts");
    const api = await buildServer();
    await api.listen({ port: apiPort, host: "127.0.0.1" });
    console.log(`AP08 browser fixture ready (${mode})`);
    let stopping = false;
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, async () => {
        if (stopping) return;
        stopping = true;
        const deadline = setTimeout(() => {
          console.error("Timed out closing the isolated AP08 browser fixture");
          process.exit(1);
        }, 10_000).unref();
        try {
          await api.close();
          await closeDatabase();
        } finally {
          clearTimeout(deadline);
        }
        process.exit(0);
      });
  }
}
