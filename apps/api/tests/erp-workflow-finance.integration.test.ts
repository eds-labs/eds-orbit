import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, type DbTx } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  printJobView,
  type PrintAck,
} from "../../../packages/schemas/src/erp-document-output.ts";
import {
  erpWorkflowDefinitionView,
  erpWorkflowRunDetail,
  erpWorkflowSimulationView,
  erpWorkflowStartView,
  type ErpWorkflowGuidedConfig,
  type ErpWorkflowStepConfig,
} from "../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { salesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace.ts";
import { changePartnerMaster } from "../src/modules/crm/partner-master.ts";
import {
  executeErpWorkflowAction,
  simulateErpWorkflowAction,
  type ErpWorkflowActionInput,
} from "../src/modules/erp-workflows/actions.ts";
import {
  createOutputRule,
  setOutputRuleState,
} from "../src/modules/erp-workflows/output/rules.ts";
import {
  acknowledgePrint,
  claimPrint,
  claimDevicePrint,
  renewDevicePrint,
  listPrintJobs,
  queuePrint,
  readPrintPdf,
  reconcilePrint,
  reprint,
  savePrintRoute,
} from "../src/modules/erp-workflows/output/print.ts";
import { listSalesDocumentSenders } from "../src/modules/sales/document-dispatch.ts";
import { listApprovedInvoiceIssuers } from "../src/modules/sales/invoice-issuance.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { createPaymentCondition } from "../src/modules/finance/payment-conditions.ts";
import {
  prepareManagedShipment,
  stageManagedShipmentLabel,
} from "../src/modules/logistics/managed-shipment.ts";
import {
  saveShippingAccount,
  saveShippingCarrier,
  saveShippingMethod,
  saveShippingSender,
} from "../src/modules/logistics/shipping-master.ts";
import {
  handoverWorkflowShipment,
  readWorkflowParcel,
} from "../src/modules/logistics/workflow-shipment.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  deliver,
  issueDelivery,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { connectEmail } from "../src/platform/email/connection.ts";
import { EMAIL_KIND, sendQueuedEmail } from "../src/platform/email/send.ts";
import {
  setMailFactoriesForTests,
  type OutgoingMail,
} from "../src/platform/email/transport.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { registeredConnectionProvider } from "../src/platform/modules/contributions.ts";
import { data, entity, update } from "../src/platform/shared.ts";
import { actorScope } from "../src/platform/tenancy/member-scope.ts";
import { setMemberModuleRoles } from "../src/platform/tenancy/module-roles.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";
import { runErpWorkflowStep } from "./fixtures/erp-workflow.ts";
import { buildServer } from "../src/server.ts";
import { erpWorkflowJob } from "../src/modules/erp-workflows/worker.ts";
import {
  changeDefinitionState,
  saveDefinition,
} from "../src/modules/erp-workflows/definitions.ts";
import { runDetail, startRuns } from "../src/modules/erp-workflows/runs.ts";
import { saveAndReleaseOrderDraft } from "../src/modules/sales/release-order.ts";
import { readShippingReadiness } from "../src/modules/sales/shipping-readiness.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.06 Finance action adapters",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let editor: Scope;
    const testDelivery = vi.fn<(mail: OutgoingMail) => Promise<void>>(
      async () => {},
    );
    const smtpSend = vi.fn(async () => {
      throw new Error(
        "This test uses the local email receipt, with SMTP disabled",
      );
    });

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_ERP_WORKFLOWS: "true",
        ORBIT_ERP_WORKFLOW_DESIGNER: "true",
        ORBIT_SALES_DISPATCH_WORKSPACE: "true",
        ORBIT_SALES_ORDER_REVIEW: "false",
        ORBIT_ERP_DOCUMENT_OUTPUT: "true",
        ORBIT_ERP_DOCUMENT_OUTPUT_TEST_EXECUTOR: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_LOGISTICS_SHIPMENT_WORKFLOW: "true",
        ORBIT_CRM: "true",
        ORBIT_EMAIL: "true",
        ORBIT_ADMINISTRATION: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      setMailFactoriesForTests({
        testDelivery,
        checkHost: async () => {},
        transport: () => ({
          verify: async () => {},
          send: smtpSend,
          close: () => {},
        }),
        mailbox: () => ({
          verify: async () => {},
          scan: async () => ({ uidValidity: "1", top: 0, unseen: [] }),
          fetchUids: async () => ({ messages: [], skipped: [] }),
          fetchNew: async () => ({
            uidValidity: "1",
            messages: [],
            skipped: [],
          }),
          move: async () => "missing",
        }),
      });
      fixture = await shippingFixture();
      await setMemberModuleRoles(fixture.scope(), fixture.people.editor!.id, {
        roles: { finance: "viewer" },
      });
      editor = (await actorScope(
        fixture.workspaceId,
        fixture.projectId,
        fixture.people.editor!.id,
      ))!;
      await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic workflow invoice issuer",
            vatId: "DE000000001",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Test Street",
              city: "Test City",
              country: "DE",
            },
          },
        });
        await releaseIssuer(tx, scope, {
          profileVersion: 1,
          confirmed: true,
          fields: ["legalName", "address", "vatId"],
        });
        const company = await tx.crmCompany.findFirstOrThrow({
          where: {
            projectId: scope.projectId,
            id: fixture.companies.customerA!.id,
          },
        });
        const counterparty = await tx.financeCounterparty.findFirstOrThrow({
          where: { projectId: scope.projectId, id: company.counterpartyId! },
        });
        await changePartnerMaster(tx, scope, counterparty.id, {
          version: counterparty.version,
          operation: "save_contact",
          contact: {
            kind: "accounting",
            email: "workflow-billing@example.invalid",
            preferred: true,
          },
        });
        const account = {
          smtpHost: "smtp.example.invalid",
          imapHost: "imap.example.invalid",
          username: "workflow-invoice@example.invalid",
          fromAddress: "workflow-invoice@example.invalid",
          password: "synthetic-workflow-invoice-mailbox",
        };
        const created = await connectEmail(tx, scope, account);
        const checked = await registeredConnectionProvider("email")!.check!(
          { ...created.data },
          account.password,
        );
        const mailbox = await entity(tx, scope, "connectors", created.id);
        await update(tx, scope, mailbox, { ...data(mailbox), ...checked });
      });
    });

    afterAll(async () => {
      setMailFactoriesForTests(null);
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    async function manualShippingMethod(
      tx: DbTx,
      scope: Scope,
      suffix: string,
    ) {
      const carrier = await saveShippingCarrier(tx, scope, {
        code: `WF${suffix}-MANUAL`,
        name: "Synthetic manual carrier",
        logoFileId: null,
        trackingUrlTemplate: null,
      });
      const account = await saveShippingAccount(tx, scope, {
        code: `WF${suffix}-MANUAL-ACCOUNT`,
        name: "Synthetic manual account",
        carrierId: carrier.id,
        contractReference: null,
        customerNumber: null,
        connectionId: null,
        environment: "manual",
        productCodes: ["parcel"],
        capabilities: { tracking: true, pdfLabel: true, insurance: false },
      });
      const sender = await saveShippingSender(tx, scope, {
        code: `WF${suffix}-MANUAL-SENDER`,
        name: "Synthetic workflow dispatch",
        address: fixture.parcel.sender,
      });
      return saveShippingMethod(tx, scope, {
        code: `WF${suffix}-MANUAL-METHOD`,
        name: "Synthetic manual parcel",
        type: "standard",
        accountId: account.id,
        senderProfileId: sender.id,
        productCode: "parcel",
        baseAmount: null,
        baseCurrency: null,
        taxClassId: null,
        transitDays: 2,
        insuranceText: null,
        trackingRequired: true,
        mailEnabled: false,
        labelFormat: "pdf",
        defaultPackagingId: null,
      });
    }

    async function bookedDelivery(suffix = "06") {
      return fixture.run(async (tx, scope) => {
        if (suffix !== "06")
          await moveStock(
            tx,
            scope,
            fixture.offerInput.snapshot.lines[0]!.itemId,
            {
              externalKey: randomUUID(),
              kind: "receipt",
              delta: 2,
              reason: "Synthetic WF.08 stock",
            },
          );
        const term = await createPaymentCondition(tx, scope, {
          kind: "term",
          code: `WF${suffix}-TERM`,
          name: "Synthetic payment term",
          validFrom: null,
          validUntil: null,
          dueDays: 14,
          discount: null,
        });
        const offer = await createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: randomUUID(),
          paymentConditions: { termId: term.id },
        });
        await acceptOffer(tx, scope, offer.id);
        const order = await createOrder(tx, scope, offer.id);
        await reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
        });
        const method = await manualShippingMethod(tx, scope, suffix);
        const lineId = order.lines[0]!.id;
        const delivery = await deliver(tx, scope, order.id, {
          deliveredOn: new Date().toISOString().slice(0, 10),
          externalKey: randomUUID(),
          shippingMethodId: method.id,
          lines: [{ lineId, quantity: 2 }],
        });
        const { sender: _sender, ...parcel } = fixture.parcel;
        async function prepareParcel() {
          return (
            await prepareManagedShipment(tx, scope, {
              externalKey: randomUUID(),
              deliveryId: delivery.id,
              methodId: method.id,
              methodVersion: method.version,
              parcel,
              lines: [{ lineId, quantity: 1 }],
            })
          ).shipmentId;
        }
        return {
          refs: { deliveryId: delivery.id, orderId: order.id },
          first: await prepareParcel(),
          second: await prepareParcel(),
        };
      });
    }

    async function handover(id: string, trackingNumber: string) {
      await fixture.run(async (tx, scope) => {
        const parcel = await readWorkflowParcel(tx, scope, id);
        await handoverWorkflowShipment(tx, scope, id, {
          expectedVersion: parcel.version,
          externalKey: randomUUID(),
          confirmed: true,
          trackingNumber,
          ...(parcel.labelFileId && { labelFileId: parcel.labelFileId }),
        });
      });
    }

    function execute(input: ErpWorkflowActionInput) {
      return fixture.run((tx) => executeErpWorkflowAction(tx, editor, input));
    }

    function review(input: ErpWorkflowActionInput) {
      return fixture.run((tx) =>
        simulateErpWorkflowAction(tx, editor, {
          ...input,
          confirmationActorId: fixture.people.owner!.id,
          includeConfirmationDetails: true,
        }),
      );
    }

    it("reuses one draft and requires evidence and separate Finance confirmation for issuance and email", async () => {
      const { refs, first, second } = await bookedDelivery();
      const draft: ErpWorkflowActionInput = {
        action: "draft_invoice",
        trigger: "manual",
        refs,
        effectKey: randomUUID(),
      };
      const drafted = await execute(draft);
      expect(drafted.state).toBe("succeeded");
      const invoiceDraftId = drafted.refs?.invoiceDraftId;
      expect(invoiceDraftId).toBeDefined();
      expect(
        await execute({ ...draft, effectKey: randomUUID() }),
      ).toMatchObject({ state: "succeeded", refs: { invoiceDraftId } });
      const issue: ErpWorkflowActionInput = {
        ...draft,
        action: "issue_invoice",
        effectKey: randomUUID(),
        refs: { ...refs, invoiceDraftId },
      };
      expect(await review(issue)).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
      });
      await handover(first, "WF06-MANUAL-1");
      expect(await review(issue)).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
      });
      await handover(second, "WF06-MANUAL-2");
      expect(await execute(issue)).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_FINANCE_APPROVER_REQUIRED",
      });
      const approval = await review(issue);
      expect(approval).toMatchObject({
        code: "ERP_WORKFLOW_FINANCE_ISSUE_CONFIRMATION_REQUIRED",
        approvalHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      const owner = fixture.people.owner!.id;
      expect(
        await execute({
          ...issue,
          approval: {
            actorId: editor.userId,
            approvalHash: approval.approvalHash!,
          },
        }),
      ).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_FINANCE_APPROVER_REQUIRED",
      });
      expect(
        await execute({
          ...issue,
          approval: { actorId: owner, approvalHash: "0".repeat(64) },
        }),
      ).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_FINANCE_ISSUE_CONFIRMATION_REQUIRED",
      });
      const issued = await execute({
        ...issue,
        approval: { actorId: owner, approvalHash: approval.approvalHash! },
      });
      const invoiceId = issued.refs?.invoiceId;
      expect(issued).toMatchObject({
        state: "succeeded",
        refs: { invoiceId: expect.any(String) },
      });
      expect(await execute(issue)).toMatchObject({
        state: "succeeded",
        refs: { invoiceId },
      });

      const email: ErpWorkflowActionInput = {
        ...issue,
        action: "email_invoice",
        effectKey: randomUUID(),
        refs: { ...issue.refs, invoiceId },
      };
      const emailApproval = await review(email);
      expect(emailApproval).toMatchObject({
        code: "ERP_WORKFLOW_FINANCE_MAIL_CONFIRMATION_REQUIRED",
        approvalHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        result: {
          recipient: "workflow-billing@example.invalid",
          senderEmail: "workflow-invoice@example.invalid",
        },
      });
      expect(emailApproval.approvalHash).not.toBe(approval.approvalHash);
      expect(
        await execute({
          ...email,
          approval: { actorId: owner, approvalHash: approval.approvalHash! },
        }),
      ).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_FINANCE_MAIL_CONFIRMATION_REQUIRED",
      });
      const queued = await execute({
        ...email,
        approval: { actorId: owner, approvalHash: emailApproval.approvalHash! },
      });
      expect(queued).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_INVOICE_MAIL_QUEUED",
        refs: { mailIntentKey: email.effectKey },
      });
      const resultRef = String(queued.result?.resultRef);
      const reconcile = {
        ...email,
        refs: { ...email.refs, mailIntentKey: email.effectKey },
      };
      expect(await execute(reconcile)).toMatchObject({
        result: { resultRef, status: "planned" },
      });
      await sendQueuedEmail(fixture.scope(), resultRef);
      await sendQueuedEmail(fixture.scope(), resultRef);
      expect(await execute(reconcile)).toMatchObject({
        state: "succeeded",
        result: { resultRef, status: "test" },
      });
      const independentReplay = await execute({
        ...email,
        effectKey: randomUUID(),
        approval: { actorId: owner, approvalHash: emailApproval.approvalHash! },
      });
      expect(independentReplay).toMatchObject({
        state: "succeeded",
        result: { resultRef, status: "test" },
      });
      expect(testDelivery).toHaveBeenCalledTimes(1);
      expect(smtpSend).not.toHaveBeenCalled();
      await fixture.run(async (tx, scope) => {
        expect(
          await tx.salesInvoiceDraft.count({
            where: { projectId: scope.projectId, deliveryId: refs.deliveryId },
          }),
        ).toBe(1);
        expect(
          await tx.financeIssuedInvoice.count({
            where: { projectId: scope.projectId },
          }),
        ).toBe(1);
        expect(
          await tx.entity.count({
            where: { projectId: scope.projectId, kind: EMAIL_KIND },
          }),
        ).toBe(1);
      });
    });
    it("uses a stable PDF, workspace routing, and a single explicit browser or test claim", async () => {
      const { refs } = await bookedDelivery("08P");
      const { deliveryId } = refs;
      const location = { site: "Warehouse", workplace: "Pack 1" };
      const route = {
        site: location.site,
        document: "delivery",
        printer: "Office",
        copies: 1,
        available: true,
        format: "pdf",
        paper: "a4",
        template: "native",
      } as const;
      const exact = await fixture.run(async (tx, scope) => {
        await savePrintRoute(tx, scope, route);
        return savePrintRoute(tx, scope, {
          ...route,
          ...location,
          printer: "Packing",
          copies: 2,
          available: false,
        });
      });
      const step: ErpWorkflowActionInput = {
        action: "print_delivery",
        trigger: "manual",
        refs,
        effectKey: randomUUID(),
        config: { action: "print_delivery", print: location },
      };
      expect(await review(step)).toMatchObject({
        state: "waiting",
        code: "ERP_PRINT_PRINTER_UNAVAILABLE",
      });
      expect(await fixture.run(listPrintJobs)).toEqual([]);
      const [workflow, repeated] = await Promise.all([
        execute(step),
        fixture.run((tx, s) =>
          queuePrint(tx, s, randomUUID(), location, [
            { kind: "delivery", sourceId: deliveryId },
          ]),
        ),
      ]);
      expect(workflow).toMatchObject({
        state: "waiting",
        code: "ERP_PRINT_PRINTER_UNAVAILABLE",
      });
      const jobs = await fixture.run(listPrintJobs);
      expect(jobs).toHaveLength(1);
      const [job] = jobs;
      expect(job).toMatchObject({
        routing: { printer: "Packing", copies: 2 },
        state: "blocked",
      });
      expect(repeated[0]?.id).toBe(job!.id);
      await expect(
        fixture.run((tx, s) =>
          claimPrint(tx, s, job!.id, { executor: "test", routeId: exact.id }),
        ),
      ).rejects.toMatchObject({ code: "ERP_PRINT_PRINTER_UNAVAILABLE" });
      const first = await fixture.run((tx, s) =>
        claimPrint(tx, s, job!.id, { executor: "browser" }),
      );
      await expect(
        fixture.run((tx) =>
          claimPrint(tx, editor, job!.id, { executor: "browser" }),
        ),
      ).rejects.toMatchObject({ code: "ERP_PRINT_NOT_CLAIMABLE" });
      const browserAttempt = first.attempts[0]!.id;
      await fixture.run(async (tx, s) => {
        const stored = await entity(tx, s, "erp_print_job", job!.id);
        await update(tx, s, stored, {
          ...data(stored),
          attempts: first.attempts.map((attempt) => ({
            ...attempt,
            expiresAt: new Date(Date.now() - 1_000).toISOString(),
          })),
        });
      });
      await expect(
        fixture.run((tx, s) =>
          acknowledgePrint(tx, s, job!.id, {
            attemptId: browserAttempt,
            outcome: "printed",
          }),
        ),
      ).rejects.toMatchObject({ code: "ERP_PRINT_RECONCILIATION_REQUIRED" });
      expect(await execute(step)).toMatchObject({
        state: "reconcile",
        code: "ERP_PRINT_RESULT_UNKNOWN",
      });
      await expect(
        fixture.run((tx, s) =>
          reprint(tx, s, job!.id, randomUUID(), "No output found"),
        ),
      ).rejects.toMatchObject({ code: "ERP_PRINT_REPRINT_NOT_ALLOWED" });
      const reissued = await fixture.run(async (tx, s) => {
        await reconcilePrint(tx, s, job!.id, {
          attemptId: browserAttempt,
          outcome: "failed",
          reason: "No output found",
        });
        await savePrintRoute(
          tx,
          s,
          { ...exact.route, available: true },
          { id: exact.id, expectedRevision: exact.revision },
        );
        const key = randomUUID();
        const newJob = await reprint(tx, s, job!.id, key, "Confirmed failure");
        expect(
          (await reprint(tx, s, job!.id, key, "Confirmed failure")).id,
        ).toBe(newJob.id);
        const original = await readPrintPdf(tx, s, job!.id);
        expect(original.bytes.subarray(0, 5).toString()).toBe("%PDF-");
        expect((await readPrintPdf(tx, s, newJob.id)).bytes).toEqual(
          original.bytes,
        );
        return newJob;
      });
      expect(await execute(step)).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
      });
      const claimed = await fixture.run((tx, s) =>
        claimPrint(tx, s, reissued.id, { executor: "test", routeId: exact.id }),
      );
      const receipt = {
        attemptId: claimed.attempts[0]!.id,
        outcome: "accepted",
        receipt: "fixture-queue-001",
      } as const;
      const accepted = await fixture.run(async (tx, s) => {
        const firstAck = await acknowledgePrint(tx, s, reissued.id, receipt);
        expect(await acknowledgePrint(tx, s, reissued.id, receipt)).toEqual(
          firstAck,
        );
        return firstAck;
      });
      expect(accepted.state).toBe("accepted");
      expect(await execute(step)).toMatchObject({
        state: "succeeded",
        result: { printJobs: [{ id: reissued.id, state: "accepted" }] },
      });
    });

    it("protects the existing WF.08 device job and records the same spool acknowledgment once", async () => {
      const { refs: { deliveryId } } = await bookedDelivery("08D");
      await fixture.run(async (tx, scope) => {
        const stationId = randomUUID();
        const warehouseId = randomUUID();
        await tx.packWorkstation.create({ data: {
          workspaceId: scope.workspaceId, projectId: scope.projectId,
          id: stationId, warehouseId, name: "Synthetic Tauri station", site: "Warehouse device",
        } });
        const location = { site: "Warehouse device", workplace: stationId };
        const route = await savePrintRoute(tx, scope, {
          ...location, document: "delivery", printer: "Approved virtual queue", copies: 1,
          available: true, format: "pdf", paper: "a4", template: "native",
        });
        const jobs = await queuePrint(tx, scope, randomUUID(), location, [{ kind: "delivery", sourceId: deliveryId }]);
        const job = jobs[0]!;
        await expect(claimPrint(tx, scope, job.id, { executor: "browser" })).rejects.toMatchObject({
          code: "ERP_PRINT_DEVICE_REQUIRED",
        });
        const device = { stationId, deviceId: randomUUID(), site: location.site, routes: { delivery: route.id } };
        const claim = await claimDevicePrint(tx, scope, job.id, randomUUID(), device);
        const attempt = claim.attempts[0]!;
        expect(attempt.executor).toBe("device");
        const recovered = await claimDevicePrint(tx, scope, job.id, randomUUID(), device);
        expect(recovered.attempts.map(({ id }) => id)).toEqual([attempt.id]);
        await expect(readPrintPdf(tx, scope, job.id, {
          attemptId: attempt.id, device: { ...device, deviceId: randomUUID() },
        })).rejects.toMatchObject({ code: "ERP_PRINT_ATTEMPT_CHANGED" });
        await renewDevicePrint(tx, scope, job.id, attempt.id, device);
        const bytes = await readPrintPdf(tx, scope, job.id, { attemptId: attempt.id, device });
        expect(bytes.bytes.subarray(0, 5).toString()).toBe("%PDF-");
        const input = { attemptId: attempt.id, outcome: "accepted", receipt: "virtual-queue-001" } as const;
        const accepted = await acknowledgePrint(tx, scope, job.id, input, device);
        expect(accepted.state).toBe("accepted");
        expect(await acknowledgePrint(tx, scope, job.id, input, device)).toEqual(accepted);
        expect(await tx.financeDelivery.count({ where: { id: deliveryId } })).toBe(1);
      });
    });

    it("requires independent active Finance rules and validates the rule again before sending", async () => {
      const { refs, first, second } = await bookedDelivery("08M");
      const location = {
        site: "Synthetic dispatch",
        workplace: "Pack station",
      };
      const label = Buffer.from("%PDF-1.4\n% Synthetic manual label\n%%EOF\n");
      for (const parcelId of [first, second])
        await stageManagedShipmentLabel(fixture.scope(), parcelId, label);
      for (const kind of ["delivery", "label"] as const) {
        const route = await fixture.run((tx, s) =>
          savePrintRoute(tx, s, {
            ...location,
            document: kind,
            printer: "Synthetic dispatch queue",
            copies: 1,
            format: "pdf",
            paper: kind === "label" ? "label_100x150" : "a4",
            template: "native",
            available: true,
          }),
        );
        const action = kind === "label" ? "print_label" : "print_delivery";
        const step = {
          action,
          refs,
          effectKey: randomUUID(),
          trigger: "event",
          config: { action, print: location },
        } satisfies ErpWorkflowActionInput;
        expect(await review(step)).toMatchObject({
          state: "succeeded",
          result: {
            plannedDocuments: expect.arrayContaining([
              expect.objectContaining({ printer: "Synthetic dispatch queue" }),
            ]),
          },
        });
        const planned = await execute(step);
        expect(planned).toMatchObject({
          state: "waiting",
          code: "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
        });
        const jobs = planned.result?.printJobs as { id: string }[];
        expect(jobs).toHaveLength(kind === "label" ? 2 : 1);
        await fixture.run(async (tx, s) => {
          for (const { id } of jobs) {
            const job = await claimPrint(tx, s, id, {
              executor: "test",
              routeId: route.id,
            });
            await acknowledgePrint(tx, s, id, {
              attemptId: job.attempts[0]!.id,
              outcome: "accepted",
              receipt: `test-${id}`,
            });
          }
        });
        expect(await execute(step)).toMatchObject({ state: "succeeded" });
      }
      const draft: ErpWorkflowActionInput = {
        action: "draft_invoice",
        refs,
        effectKey: randomUUID(),
        trigger: "event",
      };
      const draftResult = await execute(draft);
      expect(draftResult.state).toBe("succeeded");
      const issuer = (await fixture.run(listApprovedInvoiceIssuers))[0]!;
      const mailbox = (await fixture.run(listSalesDocumentSenders))[0]!;
      const rules = await fixture.run(async (tx, s) => {
        const issue = await createOutputRule(tx, s, {
          name: "Automation issuance",
          action: "issue_invoice",
          issuerReleaseId: issuer.id,
        });
        const send = await createOutputRule(tx, s, {
          name: "Automation email",
          action: "email_invoice",
          mail: {
            senderId: mailbox.id,
            template: "standard",
            language: "en",
            attachment: "pdf",
          },
        });
        return { issue, send };
      });
      const issue = {
        ...draft,
        action: "issue_invoice",
        effectKey: randomUUID(),
        config: { action: "issue_invoice", outputRuleId: rules.issue.id },
      } satisfies ErpWorkflowActionInput;
      expect(await execute(issue)).toMatchObject({
        code: "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
      });
      await handover(first, "WF08-MANUAL-1");
      await handover(second, "WF08-MANUAL-2");
      expect(await execute(issue)).toMatchObject({
        code: "ERP_OUTPUT_RULE_INACTIVE",
      });
      await expect(
        fixture.run((tx) =>
          setOutputRuleState(
            tx,
            editor,
            rules.issue.id,
            rules.issue.revision,
            true,
          ),
        ),
      ).rejects.toMatchObject({ status: 403 });
      await fixture.run((tx, s) =>
        setOutputRuleState(tx, s, rules.issue.id, rules.issue.revision, true),
      );
      expect(await review(issue)).toMatchObject({ state: "succeeded" });
      const issued = await execute(issue);
      expect(issued).toMatchObject({
        state: "succeeded",
        refs: { invoiceId: expect.any(String) },
      });
      expect(await execute(issue)).toMatchObject({
        refs: { invoiceId: issued.refs?.invoiceId },
      });
      const email = {
        ...draft,
        action: "email_invoice",
        effectKey: randomUUID(),
        refs: { ...refs, ...issued.refs },
        config: { action: "email_invoice", outputRuleId: rules.send.id },
      } satisfies ErpWorkflowActionInput;
      expect(await execute(email)).toMatchObject({
        code: "ERP_OUTPUT_RULE_INACTIVE",
      });
      const approved = await fixture.run((tx, s) =>
        setOutputRuleState(tx, s, rules.send.id, rules.send.revision, true),
      );
      expect(await review(email)).toMatchObject({
        state: "succeeded",
        result: { attachment: "pdf" },
      });
      const queued = await execute(email);
      const resultRef = String(queued.result?.resultRef);
      expect(queued).toMatchObject({
        result: { status: "planned", resultRef },
      });
      expect(await execute(email)).toMatchObject({
        result: { status: "planned", resultRef },
      });
      const another = await execute({ ...email, effectKey: randomUUID() });
      expect(another).toMatchObject({
        result: { status: "planned", resultRef },
      });
      testDelivery.mockClear();
      await sendQueuedEmail(fixture.scope(), resultRef);
      expect(await execute(email)).toMatchObject({
        state: "succeeded",
        result: { status: "test", resultRef },
      });
      expect(testDelivery).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          to: ["workflow-billing@example.invalid"],
          subject: expect.stringMatching(/^Invoice /u),
          attachment: expect.objectContaining({
            contentType: "application/pdf",
          }),
        }),
      );

      const next = await bookedDelivery("08MB");
      await handover(next.first, "WF08-REVOKE-1");
      await handover(next.second, "WF08-REVOKE-2");
      expect(
        await execute({ ...draft, refs: next.refs, effectKey: randomUUID() }),
      ).toMatchObject({ state: "succeeded" });
      const secondInvoice = await execute({
        ...issue,
        refs: next.refs,
        effectKey: randomUUID(),
      });
      expect(secondInvoice.state).toBe("succeeded");
      const secondMail = {
        ...email,
        refs: { ...next.refs, ...secondInvoice.refs },
        effectKey: randomUUID(),
      };
      const secondQueue = await execute(secondMail);
      const blockedRef = String(secondQueue.result?.resultRef);
      expect(secondQueue).toMatchObject({
        result: { status: "planned", resultRef: blockedRef },
      });
      await fixture.run((tx, s) =>
        setOutputRuleState(tx, s, approved.id, approved.revision, false),
      );
      testDelivery.mockClear();
      await sendQueuedEmail(fixture.scope(), blockedRef);
      expect(await execute(secondMail)).toMatchObject({
        state: "reconcile",
        result: {
          resultRef: blockedRef,
          status: "failed",
          receiptCode: "ERP_OUTPUT_RULE_INACTIVE",
        },
      });
      expect(testDelivery).not.toHaveBeenCalled();
      expect(smtpSend).not.toHaveBeenCalled();
    });
    it("ends the pickup workflow at manual handoff and records Finance separately", async () => {
      const { orderId, lineId, definition } = await fixture.run(
        async (tx, s) => {
          const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
          const company = await tx.crmCompany.findFirstOrThrow({
            where: { ...scope, id: fixture.companies.customerA!.id },
          });
          const customer = await tx.salesCustomerProfile.upsert({
            where: {
              projectId_partnerId: {
                projectId: s.projectId,
                partnerId: company.counterpartyId!,
              },
            },
            create: {
              ...scope,
              id: randomUUID(),
              partnerId: company.counterpartyId!,
              number: 910,
            },
            update: {},
          });
          const item = await createStockItem(tx, s, {
            sku: "WF10-PICKUP",
            variant: "Synthetic pickup stock",
            unit: "piece",
            location: "Test warehouse",
          });
          await moveStock(tx, s, item.id, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 1,
            reason: "Synthetic pickup stock",
          });
          const { id: orderId } = await saveAndReleaseOrderDraft(tx, s, {
            requestId: randomUUID(),
            destinationKind: "pickup",
            draft: {
              id: randomUUID(),
              customerId: customer.id,
              currency: "EUR",
              address: {
                street: "1 Test Street",
                postalCode: "10115",
                city: "Berlin",
                countryCode: "DE",
              },
              lines: [
                {
                  id: randomUUID(),
                  itemId: item.id,
                  description: "Synthetic pickup",
                  quantity: 1,
                  unit: "piece",
                  unitNet: "30.00",
                  taxBasisPoints: 1900,
                },
              ],
            },
          });
          const line = await tx.financeSaleLine.findFirstOrThrow({
            where: { ...scope, orderId, itemId: item.id },
          });
          const draft = await saveDefinition(tx, s, {
            name: "WF.10 pickup",
            config: {
              format: "guided",
              trigger: "manual",
              priority: 0,
              allowAutomaticBooking: false,
              conditions: {},
              handoff: "pickup",
              nodes: [
                {
                  id: randomUUID(),
                  kind: "action",
                  step: { action: "review_order" },
                },
              ],
            },
          });
          const definition = await changeDefinitionState(
            tx,
            s,
            draft.id,
            draft.version,
            true,
          );
          return { orderId, lineId: line.id, definition };
        },
      );
      expect(
        await fixture.run((tx, s) => readShippingReadiness(tx, s, orderId)),
      ).toMatchObject({
        state: "not_applicable",
        reasons: ["NOT_WAREHOUSE_SHIPMENT"],
      });
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
      try {
        const { items } = await fixture.run((tx, s) =>
          startRuns(tx, s, {
            definitionId: definition.id,
            orderIds: [orderId],
            requestId: randomUUID(),
          }),
        );
        const runId = items[0]!.runId!;
        await runErpWorkflowStep(fixture, runId);
        expect(
          await fixture.run((tx, s) => runDetail(tx, s, runId)),
        ).toMatchObject({
          state: "succeeded",
          guided: { config: { handoff: "pickup" } },
          steps: [{ action: "review_order", state: "succeeded" }],
        });
      } finally {
        vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
      }

      await fixture.run(async (tx, s) => {
        const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
        expect(
          await tx.financeDelivery.count({ where: { ...scope, orderId } }),
        ).toBe(0);
        const date = new Date().toISOString().slice(0, 10);
        const delivery = await deliver(tx, s, orderId, {
          externalKey: randomUUID(),
          deliveredOn: date,
          destination: { kind: "pickup", country: "DE" },
          lines: [{ lineId, quantity: 1 }],
        });
        expect(
          await tx.financeShipment.count({
            where: { ...scope, deliveryId: delivery.id },
          }),
        ).toBe(0);
        const [issuer] = await listApprovedInvoiceIssuers(tx, s);
        const invoice = await issueDelivery(tx, s, delivery.id, {
          issuerReleaseId: issuer!.id,
          issueDate: date,
          dueDate: date,
          confirmed: true,
        });
        expect(invoice).toMatchObject({
          snapshot: { orderId, lines: [{ lineId, quantity: 1 }] },
        });
        expect(
          await tx.financeIssuedInvoice.count({
            where: { ...scope, deliveryId: delivery.id },
          }),
        ).toBe(1);
      });
    });

    it("fulfills a guided dispatch order through print receipts, handover and the native invoice outbox", async () => {
      const app = await buildServer();
      try {
        const { email, password } = fixture.people.owner!;
        const origin = process.env.APP_ORIGIN!;
        const session = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: { origin },
          payload: { email, password },
        });
        expect(session.statusCode, session.body).toBe(200);
        const cookies = session.headers["set-cookie"]!;
        const cookie = (Array.isArray(cookies) ? cookies : [cookies])
          .map((value) => value.split(";")[0])
          .join("; ");
        const base = `/api/projects/${fixture.projectId}`;
        async function api(
          method: "GET" | "POST",
          path: string,
          payload?: object,
        ) {
          const response = await app.inject({
            method,
            url: base + path,
            headers: { origin, cookie },
            payload,
          });
          expect(response.statusCode, response.body).toBe(200);
          return response;
        }
        const { itemId, customerId, termId, method } = await fixture.run(
          async (tx, s) => {
            const scope = {
              projectId: s.projectId,
              workspaceId: s.workspaceId,
            };
            const company = await tx.crmCompany.findFirstOrThrow({
              where: { ...scope, id: fixture.companies.customerA!.id },
            });
            const customer = await tx.salesCustomerProfile.upsert({
              where: {
                projectId_partnerId: {
                  projectId: s.projectId,
                  partnerId: company.counterpartyId!,
                },
              },
              create: {
                ...scope,
                id: randomUUID(),
                partnerId: company.counterpartyId!,
                number: 910,
              },
              update: {},
            });
            const item = await createStockItem(tx, s, {
              sku: "WF10-STANDARD",
              variant: "Synthetic dispatch stock",
              unit: "piece",
              location: "Test warehouse",
            });
            await moveStock(tx, s, item.id, {
              externalKey: randomUUID(),
              kind: "receipt",
              delta: 2,
              reason: "Synthetic WF.10 stock",
            });
            const term = await createPaymentCondition(tx, s, {
              kind: "term",
              code: "WF10-TERM",
              name: "Synthetic payment term",
              validFrom: null,
              validUntil: null,
              dueDays: 14,
              discount: null,
            });
            return {
              itemId: item.id,
              customerId: customer.id,
              termId: term.id,
              method: await manualShippingMethod(tx, s, "10"),
            };
          },
        );
        const sales = "/finance/sales";
        const erp = "/erp";
        const orderInput = {
          requestId: randomUUID(),
          draft: {
            id: randomUUID(),
            customerId,
            currency: "EUR",
            address: {
              street: "1 Test Street",
              postalCode: "10115",
              city: "Berlin",
              countryCode: "DE",
            },
            terms: {
              shippingAddress: "billing",
              shippingMethodId: method.id,
              paymentTermId: termId,
            },
            lines: [
              {
                id: randomUUID(),
                itemId,
                description: "Synthetic dispatch stock",
                quantity: 2,
                unit: "piece",
                unitNet: "30.00",
                taxBasisPoints: 1900,
              },
            ],
          },
        };
        const { id: orderId } = (
          await api(
            "POST",
            sales + "/order-drafts/save-and-release",
            orderInput,
          )
        ).json<{ id: string }>();
        expect(
          (
            await api(
              "POST",
              sales + "/order-drafts/save-and-release",
              orderInput,
            )
          ).json(),
        ).toMatchObject({ id: orderId });
        const readinessPath = sales + `/orders/${orderId}/shipping-readiness`;
        const readiness = (await api("GET", readinessPath)).json();
        expect(readiness).toMatchObject({ state: "ready" });
        await api("POST", readinessPath + "/confirm-pick", {
          requestId: randomUUID(),
          readinessToken: readiness.readinessToken,
        });
        const dispatch = async () =>
          salesDispatchDetail.parse(
            (await api("GET", sales + `/dispatch-workspace/${orderId}`)).json(),
          );

        const location = { site: "WF.10 dispatch", workplace: "Pack station" };
        const issuer = (await fixture.run(listApprovedInvoiceIssuers))[0]!;
        const mailbox = (await fixture.run(listSalesDocumentSenders))[0]!;
        const jobRoutes = await fixture.run(async (tx, s) => {
          const route = {
            site: location.site,
            printer: "Synthetic site queue",
            copies: 1,
            format: "pdf",
            template: "native",
            available: true,
          } as const;
          await savePrintRoute(tx, s, {
            ...route,
            document: "delivery",
            paper: "a4",
          });
          const delivery = await savePrintRoute(tx, s, {
            ...route,
            ...location,
            document: "delivery",
            paper: "a4",
            printer: "Synthetic workstation queue",
          });
          const label = await savePrintRoute(tx, s, {
            ...route,
            document: "label",
            paper: "label_100x150",
          });
          return { delivery, label };
        });
        const outputRules = await fixture.run(async (tx, s) => {
          const issue = await createOutputRule(tx, s, {
            name: "WF.10 invoice issuance",
            action: "issue_invoice",
            issuerReleaseId: issuer.id,
          });
          const send = await createOutputRule(tx, s, {
            name: "WF.10 invoice email",
            action: "email_invoice",
            mail: {
              senderId: mailbox.id,
              template: "standard",
              language: "en",
              attachment: "pdf",
            },
          });
          await setOutputRuleState(tx, s, issue.id, issue.revision, true);
          await setOutputRuleState(tx, s, send.id, send.revision, true);
          return { issue, send };
        });
        const steps: ErpWorkflowStepConfig[] = [
          { action: "book_delivery" },
          { action: "print_delivery", print: location },
          { action: "prepare_shipment" },
          { action: "acquire_label" },
          { action: "print_label", print: location },
          { action: "draft_invoice" },
          { action: "issue_invoice", outputRuleId: outputRules.issue.id },
          { action: "email_invoice", outputRuleId: outputRules.send.id },
        ];
        const node = (step: ErpWorkflowStepConfig) => ({
          id: randomUUID(),
          kind: "action" as const,
          step,
        });
        const branch = {
          id: randomUUID(),
          kind: "branch" as const,
          condition: {
            field: "shippingMethod" as const,
            operator: "is" as const,
            value: method.id,
          },
          yes: steps.map(node),
          no: [node({ action: "review_order" })],
        };
        const config: ErpWorkflowGuidedConfig = {
          format: "guided",
          trigger: "manual",
          priority: 0,
          allowAutomaticBooking: true,
          conditions: {},
          nodes: [branch],
        };
        const simulation = erpWorkflowSimulationView.parse(
          (
            await api("POST", erp + "/workflows/simulate", { orderId, config })
          ).json(),
        );
        expect(simulation).toMatchObject({
          guided: { decisions: [{ branch: "yes", value: method.id }] },
        });
        expect(await dispatch()).toMatchObject({
          lines: [{ delivered: 0, shipped: 0 }],
        });
        const draft = erpWorkflowDefinitionView.parse(
          (
            await api("POST", erp + "/workflows", {
              name: "WF.10 standard dispatch",
              config,
            })
          ).json(),
        );
        const published = erpWorkflowDefinitionView.parse(
          (
            await api("POST", erp + `/workflows/${draft.id}/publish`, {
              expectedVersion: draft.version,
            })
          ).json(),
        );
        const start = {
          definitionId: draft.id,
          requestId: randomUUID(),
          orderIds: [orderId],
        };
        const started = erpWorkflowStartView.parse(
          (await api("POST", erp + "/workflow-runs", start)).json(),
        );
        expect(
          (await api("POST", erp + "/workflow-runs", start)).json(),
        ).toEqual(started);
        const runId = started.items[0]?.runId;
        if (!runId) throw new Error(JSON.stringify(started));
        const runPath = erp + `/workflow-runs/${runId}`;
        const run = async () =>
          erpWorkflowRunDetail.parse((await api("GET", runPath)).json());
        const tick = () => runErpWorkflowStep(fixture, runId);
        const resume = async () =>
          api("POST", runPath + "/resume", {
            expectedRevision: (await run()).revision,
          });
        const printPath = erp + "/document-output/jobs";
        async function receipt(jobId: string, routeId: string) {
          const job = printJobView.parse(
            (
              await api("POST", `${printPath}/${jobId}/claim`, {
                executor: "test",
                routeId,
              })
            ).json(),
          );
          const pdf = await api("GET", `${printPath}/${jobId}/pdf`);
          expect(
            createHash("sha256").update(pdf.rawPayload).digest("hex"),
          ).toBe(job.sha256);
          const input: PrintAck = {
            attemptId: job.attempts.at(-1)!.id,
            outcome: "accepted",
            receipt: `test-${jobId}`,
          };
          const ack = () => api("POST", `${printPath}/${jobId}/ack`, input);
          await ack();
          return { job, ack };
        }
        async function pendingPrint(cursor: number) {
          await tick();
          const current = await run();
          expect(current).toMatchObject({
            cursor,
            state: "waiting",
            errorCode: "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
          });
          return current.steps[cursor]!.result!.printJobs as { id: string }[];
        }

        const bookingClaim = await tick();
        const deliveryId = String((await run()).refs.deliveryId);
        // Replay the old worker claim after the native transaction has committed.
        await erpWorkflowJob.handler(bookingClaim);
        expect(await dispatch()).toMatchObject({
          row: { shipmentState: "pending" },
          lines: [{ delivered: 2, shipped: 0 }],
        });
        const jobs = await pendingPrint(1);
        expect(jobs).toHaveLength(1);
        const deliveryPrint = await receipt(jobs[0]!.id, jobRoutes.delivery.id);
        expect(deliveryPrint.job.routing?.printer).toBe(
          "Synthetic workstation queue",
        );
        const awakened = await run();
        expect(awakened).toMatchObject({ state: "queued", cursor: 1 });
        await deliveryPrint.ack();
        expect((await run()).revision).toBe(awakened.revision);
        await tick();
        await tick();
        expect(await run()).toMatchObject({
          cursor: 2,
          state: "waiting",
          errorCode: "ERP_WORKFLOW_PARCEL_INPUT_REQUIRED",
        });

        const lineId = (await dispatch()).lines[0]!.lineId;
        const parcelIds = await fixture.run(async (tx, s) => {
          const { sender: _sender, ...parcel } = fixture.parcel;
          const ids = [];
          for (const _ of [1, 2]) {
            const shipment = await prepareManagedShipment(tx, s, {
              externalKey: randomUUID(),
              deliveryId,
              methodId: method.id,
              methodVersion: method.version,
              parcel,
              lines: [{ lineId, quantity: 1 }],
            });
            ids.push(shipment.shipmentId);
          }
          return ids;
        });
        await resume();
        await tick();
        await tick();
        expect(await run()).toMatchObject({
          cursor: 3,
          state: "waiting",
          errorCode: "ERP_WORKFLOW_MANUAL_LABEL_REQUIRED",
        });
        for (const parcelId of parcelIds)
          await stageManagedShipmentLabel(
            fixture.scope(),
            parcelId,
            Buffer.from("%PDF-1.4\n% Synthetic WF.10 label\n%%EOF\n"),
          );
        await resume();
        await tick();
        const labels = await pendingPrint(4);
        expect(labels).toHaveLength(2);
        const firstLabel = await receipt(labels[0]!.id, jobRoutes.label.id);
        expect(firstLabel.job.routing?.printer).toBe("Synthetic site queue");
        expect(await run()).toMatchObject({ cursor: 4, state: "waiting" });
        await receipt(labels[1]!.id, jobRoutes.label.id);
        expect(await run()).toMatchObject({ cursor: 4, state: "queued" });
        await tick();
        await tick();
        await tick();
        expect(await run()).toMatchObject({
          cursor: 6,
          errorCode: "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
        });
        await handover(parcelIds[0]!, "WF10-FIRST");
        expect(await dispatch()).toMatchObject({ lines: [{ shipped: 1 }] });
        await resume();
        await tick();
        expect(await run()).toMatchObject({
          cursor: 6,
          errorCode: "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
        });
        await handover(parcelIds[1]!, "WF10-SECOND");
        expect(await dispatch()).toMatchObject({
          row: { status: "shipped" },
          lines: [{ shipped: 2 }],
        });
        await resume();
        await tick();
        await tick();
        const queued = await run();
        const mailId = String(queued.steps[7]!.result!.resultRef);
        expect(queued).toMatchObject({
          cursor: 7,
          errorCode: "ERP_WORKFLOW_INVOICE_MAIL_QUEUED",
          steps: [
            ...steps
              .slice(0, 7)
              .map(({ action }) => ({ action, state: "succeeded" })),
            {
              action: "email_invoice",
              state: "waiting",
              result: { status: "planned", resultRef: mailId },
            },
          ],
        });
        testDelivery.mockClear();
        await sendQueuedEmail(fixture.scope(), mailId);
        await sendQueuedEmail(fixture.scope(), mailId);
        await resume();
        await tick();
        const completed = await run();
        expect(completed).toMatchObject({
          versionId: published.activeVersionId,
          state: "succeeded",
          refs: { orderId, deliveryId, invoiceId: expect.any(String) },
          guided: { decisions: [{ branch: "yes", value: method.id }] },
        });
        expect(completed.steps[7]).toMatchObject({
          result: { status: "test", resultRef: mailId },
        });
        expect(testDelivery).toHaveBeenCalledTimes(1);
        const [message] = testDelivery.mock.calls[0]!;
        expect(message.to).toEqual(["workflow-billing@example.invalid"]);
        expect(smtpSend).not.toHaveBeenCalled();
        await fixture.run(async (tx, s) => {
          const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
          const invoiceId = String(completed.refs.invoiceId);
          const allocations = await tx.salesInvoiceAllocation.findMany({
            where: { ...scope, orderId, deliveryId },
          });
          expect(
            allocations.map(({ invoiceId: id, quantity }) => ({
              id,
              quantity: quantity.toNumber(),
            })),
          ).toEqual([{ id: invoiceId, quantity: 2 }]);
          const invoice = await tx.financeIssuedInvoice.findFirstOrThrow({
            where: { ...scope, id: invoiceId },
          });
          expect(
            createHash("sha256")
              .update(message.attachment!.content)
              .digest("hex"),
          ).toBe(invoice.sha256);
          expect(
            await tx.financeDelivery.count({ where: { ...scope, orderId } }),
          ).toBe(1);
          expect(
            await tx.financeShipment.count({ where: { ...scope, deliveryId } }),
          ).toBe(2);
          expect(
            await tx.financeStockMovement.findMany({
              where: { ...scope, itemId, delta: { lt: 0 } },
              select: { delta: true },
            }),
          ).toEqual([{ delta: -2 }]);
          expect(
            await tx.financeStockItem.findFirstOrThrow({
              where: { ...scope, id: itemId },
            }),
          ).toMatchObject({ onHand: 0, reserved: 0 });
        });
      } finally {
        await app.close();
      }
    });
  },
);
