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
import { createPaymentCondition } from "../src/modules/finance/payment-conditions.ts";
import { prepareManagedShipment } from "../src/modules/logistics/managed-shipment.ts";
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

    async function bookedDelivery() {
      return fixture.run(async (tx, scope) => {
        const term = await createPaymentCondition(tx, scope, {
          kind: "term",
          code: "WF06-TERM",
          name: "Synthetic payment term",
          validFrom: null,
          validUntil: null,
          dueDays: 14,
          discount: null,
        });
        const offer = await createOffer(tx, scope, {
          ...fixture.offerInput,
          paymentConditions: { termId: term.id },
        });
        await acceptOffer(tx, scope, offer.id);
        const order = await createOrder(tx, scope, offer.id);
        await reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
        });
        const carrier = await saveShippingCarrier(tx, scope, {
          code: "WF06-MANUAL",
          name: "Synthetic manual carrier",
          logoFileId: null,
          trackingUrlTemplate: null,
        });
        const account = await saveShippingAccount(tx, scope, {
          code: "WF06-MANUAL-ACCOUNT",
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
          code: "WF06-MANUAL-SENDER",
          name: "Synthetic workflow dispatch",
          address: fixture.parcel.sender,
        });
        const method = await saveShippingMethod(tx, scope, {
          code: "WF06-MANUAL-METHOD",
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
  },
);
