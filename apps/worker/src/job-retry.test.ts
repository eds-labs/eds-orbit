import { Backoffs } from "bullmq";
import { describe, expect, it, vi } from "vitest";
import { registeredJobs } from "../../api/src/platform/modules/contributions.ts";
import {
  jobRetryBackoff,
  shouldReportJobException,
} from "../../api/src/platform/jobs/retry.ts";
import type { JobDef } from "../../api/src/platform/jobs/types.ts";

describe("worker retry policy", () => {
  it("waits for a full quota window even with the shortest SEO retry jitter", () => {
    const { type, delay, jitter } = jobRetryBackoff(
      registeredJobs().get("seo_intelligence")!,
    );
    const strategy = Backoffs.builtinStrategies[type]!(delay, jitter);
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      const job = {} as Parameters<typeof strategy>[3];
      const first = strategy(1, type, new Error(), job);
      const second = strategy(2, type, new Error(), job);
      expect(first).toBeGreaterThan(60_000);
      expect(second).toBe(Number(first) * 2);
    } finally {
      random.mockRestore();
    }
  });

  it("reserves SEO inbox exceptions for failures that will not be retried", () => {
    const seoJob = registeredJobs().get("seo_intelligence")!;
    expect(shouldReportJobException(seoJob, true)).toBe(false);
    expect(shouldReportJobException(seoJob, false)).toBe(true);
  });

  it("preserves retry behavior for queues with no override", () => {
    const other: JobDef = { queueClass: "other", async handler() {} };
    expect(jobRetryBackoff(other)).toEqual({
      type: "exponential",
      delay: 2000,
      jitter: undefined,
    });
    expect(shouldReportJobException(other, true)).toBe(true);
    expect(shouldReportJobException(other, false)).toBe(true);
  });
});
