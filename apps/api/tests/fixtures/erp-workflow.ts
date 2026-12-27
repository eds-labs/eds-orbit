import { erpWorkflowJob } from "../../src/modules/erp-workflows/worker.ts";
import { data } from "../../src/platform/shared.ts";
import type { shippingFixture } from "./customer-shipping.ts";

/** Dispatch one persisted step without wall-clock polling in integration tests. */
export async function runErpWorkflowStep(
  fixture: Pick<Awaited<ReturnType<typeof shippingFixture>>, "run">,
  id: string,
) {
  const context = await fixture.run(async (tx, s) => {
    const row = await tx.erpWorkflowRun.findFirstOrThrow({
      where: { projectId: s.projectId, id },
    });
    const job = await tx.entity.findFirstOrThrow({
      where: { projectId: s.projectId, id: row.jobId!, kind: "jobs" },
    });
    const claimed = {
      ...data(job),
      status: "running",
      worker: "test-erp-workflow",
      attempts: 1,
      leaseUntil: new Date(Date.now() + 120_000).toISOString(),
    };
    await tx.entity.update({
      where: { id: job.id },
      data: { data: claimed },
    });
    return {
      scope: { ...s, userId: "worker", role: "owner" as const },
      job: claimed,
      jobId: job.id,
      executionMode: "test" as const,
    };
  });
  await erpWorkflowJob.handler(context);
  return context;
}
