import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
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
  listPrintJobs,
  queuePrint,
  readPrintPdf,
  reconcilePrint,
  reprint,
  savePrintRoute,
} from "../src/modules/erp-workflows/output/print.ts";
import { listSalesDocumentSenders } from "../src/modules/sales/document-dispatch.ts";
import { listApprovedInvoiceIssuers } from "../src/modules/sales/invoice-issuance.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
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
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { connectEmail } from "../src/platform/email/connection.ts";
import { EMAIL_KIND, sendQueuedEmail } from "../src/platform/email/send.ts";
import { setMailFactoriesForTests } from "../src/platform/email/transport.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { registeredConnectionProvider } from "../src/platform/modules/contributions.ts";
import { data, entity, update } from "../src/platform/shared.ts";
import { actorScope } from "../src/platform/tenancy/member-scope.ts";
import { setMemberModuleRoles } from "../src/platform/tenancy/module-roles.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.06 Finance action adapters",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let editor: Scope;
    const testDelivery = vi.fn(async () => {});
    const smtpSend = vi.fn(async () => {
      throw new Error(
        "This test uses the local email receipt, with SMTP disabled",
      );
    });

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_ERP_WORKFLOWS: "true",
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
        const method = await saveShippingMethod(tx, scope, {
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
  },
);
