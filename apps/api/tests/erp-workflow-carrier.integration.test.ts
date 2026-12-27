import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { executeErpWorkflowAction } from "../src/modules/erp-workflows/actions.ts";
import {
  acknowledgePrint,
  claimPrint,
  readPrintPdf,
  reprint,
  savePrintRoute,
} from "../src/modules/erp-workflows/output/print.ts";
import {
  changeDefinitionState,
  saveDefinition,
} from "../src/modules/erp-workflows/definitions.ts";
import {
  changeRun,
  findRun,
  runDetail,
  startRuns,
} from "../src/modules/erp-workflows/runs.ts";
import { erpWorkflowJob } from "../src/modules/erp-workflows/worker.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import { prepareManagedShipment } from "../src/modules/logistics/managed-shipment.ts";
import {
  saveShippingAccount,
  saveShippingCarrier,
  saveShippingMethod,
  saveShippingSender,
} from "../src/modules/logistics/shipping-master.ts";
import { readWorkflowParcel } from "../src/modules/logistics/workflow-shipment.ts";
import { deliver } from "../src/modules/sales/service.ts";
import { data } from "../src/platform/shared.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.06 carrier reconciliation",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let temp: string | undefined;
    let provider: FixtureCarrier;

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        ORBIT_LOGISTICS_SHIPMENT_WORKFLOW: "true",
        ORBIT_ERP_WORKFLOWS: "true",
        ORBIT_ERP_DOCUMENT_OUTPUT: "true",
        ORBIT_ERP_DOCUMENT_OUTPUT_TEST_EXECUTOR: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      temp = mkdtempSync(join(tmpdir(), "orbit-workflow-carrier-"));
      provider = new FixtureCarrier(join(temp, "carrier.json"));
      setShippingCarrierForTests(provider);
    });

    afterAll(async () => {
      setShippingCarrierForTests(null);
      if (temp) rmSync(temp, { recursive: true, force: true });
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

    async function shipmentRun() {
      const order = await fixture.replayShopMessage();
      return fixture.run(async (tx, scope) => {
        const carrier = await saveShippingCarrier(tx, scope, {
          code: provider.id.toUpperCase(),
          name: "Synthetic workflow carrier",
          logoFileId: null,
          trackingUrlTemplate: null,
        });
        const account = await saveShippingAccount(tx, scope, {
          code: "WF06-TEST-ACCOUNT",
          name: "Synthetic carrier account",
          carrierId: carrier.id,
          customerNumber: null,
          contractReference: null,
          connectionId: null,
          environment: "test",
          productCodes: ["parcel"],
          capabilities: { tracking: true, pdfLabel: true, insurance: false },
        });
        const sender = await saveShippingSender(tx, scope, {
          code: "WF06-TEST-SENDER",
          name: "Synthetic sender",
          address: fixture.parcel.sender,
        });
        const method = await saveShippingMethod(tx, scope, {
          code: "WF06-TEST-SHIPPING",
          name: "Synthetic test parcel",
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
        const lines = [{ lineId: order.lines[0]!.id, quantity: 2 }];
        const delivery = await deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: new Date().toISOString().slice(0, 10),
          shippingMethodId: method.id,
          lines,
        });
        const { sender: _sender, ...parcel } = fixture.parcel;
        const shipment = await prepareManagedShipment(tx, scope, {
          externalKey: randomUUID(),
          deliveryId: delivery.id,
          parcel,
          methodId: method.id,
          methodVersion: method.version,
          lines,
        });
        const definition = await saveDefinition(tx, scope, {
          name: "Test carrier label then print",
          config: {
            trigger: "manual",
            priority: 0,
            allowAutomaticBooking: false,
            conditions: {},
            steps: [{ action: "acquire_label" }, { action: "print_label" }],
          },
        });
        await changeDefinitionState(
          tx,
          scope,
          definition.id,
          definition.version,
          true,
        );
        const started = await startRuns(tx, scope, {
          definitionId: definition.id,
          orderIds: [order.id],
          requestId: randomUUID(),
          deliveryId: delivery.id,
        });
        expect(started.items).toMatchObject([
          { runId: expect.any(String), errorCode: null },
        ]);
        return {
          runId: started.items[0]!.runId!,
          parcelId: shipment.shipmentId,
        };
      });
    }

    function runStatus(id: string) {
      return fixture.run((tx, scope) => runDetail(tx, scope, id));
    }

    async function runJob(id: string) {
      const context = await fixture.run(async (tx, scope) => {
        const row = await findRun(tx, scope, id);
        const job = await tx.entity.findFirstOrThrow({
          where: { projectId: scope.projectId, id: row.jobId!, kind: "jobs" },
        });
        const claimed = {
          ...data(job),
          status: "running",
          worker: "wf06-carrier-test",
          attempts: 1,
          leaseUntil: new Date(Date.now() + 120_000).toISOString(),
        };
        await tx.entity.update({
          where: { id: job.id },
          data: { data: claimed },
        });
        return {
          scope,
          job: claimed,
          jobId: job.id,
          executionMode: "test" as const,
        };
      });
      await erpWorkflowJob.handler(context);
      return context;
    }

    it("looks up a lost booking response on explicit resume and progresses without another carrier booking", async () => {
      provider.loseNextResponse = true;
      const book = vi.spyOn(provider, "book");
      const lookup = vi.spyOn(provider, "lookup");
      const { runId, parcelId } = await shipmentRun();
      const staleJob = await runJob(runId);
      const unknown = await runStatus(runId);
      expect(unknown).toMatchObject({
        state: "reconcile_required",
        cursor: 0,
        errorCode: "ERP_WORKFLOW_EXTERNAL_RESULT_UNKNOWN",
        steps: [
          { action: "acquire_label", state: "reconcile_required" },
          { action: "print_label", state: "pending" },
        ],
      });
      expect(
        await fixture.run((tx, scope) =>
          readWorkflowParcel(tx, scope, parcelId),
        ),
      ).toMatchObject({
        bookingState: "uncertain",
        labelFileId: null,
        handedOverAt: null,
      });
      expect(Object.keys(provider.data().records)).toHaveLength(1);
      await erpWorkflowJob.handler(staleJob);
      expect(book).toHaveBeenCalledTimes(1);
      expect(lookup).toHaveBeenCalledTimes(1);

      await fixture.run((tx, scope) =>
        changeRun(tx, scope, runId, unknown.revision, "resume"),
      );
      await runJob(runId);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(book).toHaveBeenCalledTimes(1);
      const recovered = await fixture.run((tx, scope) =>
        readWorkflowParcel(tx, scope, parcelId),
      );
      expect(recovered).toMatchObject({
        bookingState: "booked",
        labelFileId: expect.any(String),
        trackingNumber: "TEST-1",
        handedOverAt: null,
      });
      await runJob(runId);
      expect(await runStatus(runId)).toMatchObject({
        state: "queued",
        cursor: 1,
        steps: [{ state: "succeeded" }, { state: "pending" }],
      });
      await runJob(runId);
      expect(await runStatus(runId)).toMatchObject({
        state: "approval_required",
        cursor: 1,
        steps: [
          { state: "succeeded" },
          {
            state: "approval_required",
            result: {
              labelUrls: [expect.stringContaining(recovered.labelFileId!)],
            },
          },
        ],
      });
      const run = await runStatus(runId);
      const location = { site: "Synthetic carrier site" };
      const route = await fixture.run((tx, s) =>
        savePrintRoute(tx, s, {
          document: "label",
          ...location,
          printer: "Synthetic label route",
          format: "pdf",
          paper: "label_100x150",
          copies: 1,
          template: "native",
          available: true,
        }),
      );
      const output = await fixture.run((tx, s) =>
        executeErpWorkflowAction(tx, s, {
          action: "print_label",
          refs: {
            deliveryId: String(run.refs.deliveryId),
            orderId: String(run.refs.orderId),
          },
          effectKey: randomUUID(),
          trigger: "manual",
          config: { action: "print_label", print: location },
        }),
      );
      expect(output).toMatchObject({
        state: "waiting",
        code: "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
        result: { printJobs: [{ id: expect.any(String), state: "queued" }] },
      });
      const job = (output.result?.printJobs as { id: string }[])[0]!;
      await fixture.run(async (tx, s) => {
        const claim = await claimPrint(tx, s, job.id, {
          executor: "test",
          routeId: route.id,
        });
        const attemptId = claim.attempts[0]!.id;
        await acknowledgePrint(tx, s, job.id, {
          attemptId,
          outcome: "printed",
          receipt: "label-fixture",
        });
        const copy = await reprint(
          tx,
          s,
          job.id,
          randomUUID(),
          "Synthetic label reprint",
        );
        const original = await readPrintPdf(tx, s, job.id);
        expect(original.bytes.subarray(0, 5).toString()).toBe("%PDF-");
        expect((await readPrintPdf(tx, s, copy.id)).bytes).toEqual(
          original.bytes,
        );
      });
      expect(provider.data().attempts).toBe(1);
    });
  },
);
