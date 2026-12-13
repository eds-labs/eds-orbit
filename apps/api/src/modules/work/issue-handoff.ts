import { z } from "zod";
import type { HandoffTarget } from "../../platform/handoffs/types.ts";
import { createLink } from "../../platform/links/links.ts";
import type { WorkActor } from "./common.ts";
import { requireWork } from "./gate.ts";
import { WORK_WRITE } from "./permissions.ts";
import { createTask } from "./tasks.ts";

// A task from an issue (ADR 0018, plan §2.6): the issue center hands in
// the issue's redacted, curated fields; the task links to the issue with
// `implements`, so the issue follows the task's progress. Work never reads
// the issue itself and never changes it.

const input = z
  .object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(20_000).optional(),
    initiativeId: z.uuid().optional(),
    priority: z.enum(["urgent", "high", "medium", "low", "none"]).optional(),
  })
  .strict();

export const taskFromIssue: HandoffTarget = {
  label: { en: "Development task", de: "Entwicklungsaufgabe" },
  accepts: ["issues.issue"],
  permission: WORK_WRITE,
  risk: "W0_internal",
  input,
  async create(tx, scope, from, raw, actor) {
    await requireWork(tx, scope);
    const brief = input.parse(raw);
    const task = await createTask(tx, scope, brief, actor as WorkActor, "issue");
    await createLink(tx, scope, { source: { type: "work.task", id: task.id }, target: from, relation: "implements" }, actor);
    return { target: { type: "work.task", id: task.id } };
  },
};

/** SEO hands off a reviewed internal brief and follows the linked task. */
export const taskFromSeo: HandoffTarget = {
  label: { en: "SEO optimization task", de: "SEO-Optimierungsaufgabe" },
  accepts: ["seo.recommendation", "seo.audit_finding", "seo.strategy_measure"],
  permission: WORK_WRITE,
  risk: "W0_internal",
  input,
  async create(tx, scope, from, raw, actor) {
    await requireWork(tx, scope);
    const source = actor.kind === "mcp" ? "mcp" : actor.kind === "agent" ? "assistant" : "manual";
    const task = await createTask(tx, scope, input.parse(raw), actor as WorkActor, source);
    await createLink(tx, scope, { source: { type: "work.task", id: task.id }, target: from, relation: "implements" }, actor);
    return { target: { type: "work.task", id: task.id } };
  },
};

const mailInput = z
  .object({ title: input.shape.title, mailboxId: z.uuid() })
  .strict();
export const taskFromMail: HandoffTarget = {
  label: { en: "Work task", de: "Work-Aufgabe" },
  accepts: ["webmail.intake"],
  permission: WORK_WRITE,
  risk: "W0_internal",
  input: mailInput,
  async create(tx, scope, from, raw, actor) {
    await requireWork(tx, scope);
    const brief = mailInput.parse(raw);
    const task = await createTask(
      tx,
      scope,
      { title: brief.title },
      actor as WorkActor,
      "import",
      {
        originPath:
          "/p/" +
          scope.projectId +
          "/work/collaboration?mailbox=" +
          brief.mailboxId +
          "#intake-" +
          from.id,
      },
    );
    return { target: { type: "work.task", id: task.id } };
  },
};
