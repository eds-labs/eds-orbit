import { api } from "@/lib/api";

type Job = {
  controller: AbortController;
  refs: number;
  promise: Promise<unknown>;
  run: () => void;
};

const MAX_CONCURRENT = 4;

/** The mounted security context owns its queue. Share pending results only. */
export class DashboardRequests {
  private pending = new Map<string, Job>();
  private queue: Job[] = [];
  private running = 0;

  acquire<T>(path: string) {
    let job = this.pending.get(path);
    if (!job) {
      const controller = new AbortController();
      let resolve!: (value: unknown) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise((ok, fail) => {
        resolve = ok;
        reject = fail;
      });
      const created: Job = {
        controller,
        refs: 0,
        promise,
        run: () => {
          void api<unknown>(path, {
            signal: controller.signal,
            cache: "no-store",
          })
            .then(resolve, reject)
            .finally(() => {
              this.running--;
              if (this.pending.get(path) === created) this.pending.delete(path);
              this.schedule();
            });
        },
      };
      controller.signal.addEventListener(
        "abort",
        () => reject(controller.signal.reason),
        { once: true },
      );
      this.pending.set(path, created);
      this.queue.push(created);
      job = created;
    }
    const current = job;
    current.refs++;
    queueMicrotask(() => this.schedule());
    return {
      promise: current.promise as Promise<T>,
      release: () => {
        current.refs--;
        if (!current.refs && this.pending.get(path) === current) {
          this.pending.delete(path);
          current.controller.abort();
          const index = this.queue.indexOf(current);
          if (index >= 0) this.queue.splice(index, 1);
        }
      },
    };
  }

  private schedule() {
    while (this.running < MAX_CONCURRENT && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      job.run();
    }
  }
}
