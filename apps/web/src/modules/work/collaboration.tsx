"use client";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { TeamSearch } from "@/platform/assistant/team-search";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { post, put, useResource } from "@/lib/api";
import { Meetings } from "./meeting-view";
import { TeamChat } from "./team-chat-view";
import { useWorkLists } from "./shared";
import { Form, Field, useWords } from "./collaboration-forms";
type Metric = {
  source: string;
  value: string | null;
  unit: string;
  formula: string;
  dataThrough: string | null;
  href: string;
  timezone: string | null;
};
function Report() {
  const { project, locale } = useWorkspace(),
    w = useWords();
  const today = new Date().toISOString().slice(0, 10),
    [from, setFrom] = useState(today),
    [to, setTo] = useState(today);
  const path = "/projects/" + project.id + "/team-report",
    query = "?" + new URLSearchParams({ from, to });
  const report = useResource<{ metrics: Metric[] }>(path + query);
  return (
    <section className="panel work-stack">
      <h2>{w("Projektbericht", "Project report")}</h2>
      <div className="support-controls">
        <Field
          label={w("Von", "From")}
          type="date"
          value={from}
          max={to}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Field
          label={w("Stichtag", "As of")}
          type="date"
          value={to}
          min={from}
          max={today}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      <ResourceError error={report.error} retry={report.refresh} />
      {report.path === path + query &&
        report.data?.metrics.map((m) => (
          <article key={m.source}>
            <h3>
              {m.source === "Work"
                ? w("Offene Aufgaben", "Open tasks")
                : m.source === "Finance"
                  ? w("Offene Forderungen", "Open receivables")
                  : w("Website-Sitzungen", "Website sessions")}
            </h3>
            <strong>
              {m.value === null
                ? w("Messlücke", "Data gap")
                : m.unit.endsWith(" micros")
                  ? new Intl.NumberFormat(locale, {
                      style: "currency",
                      currency: m.unit.split(" ")[0],
                    }).format(Number(m.value) / 1000000)
                  : m.value}
            </strong>
            <p>
              <a className="text-link" href={m.href}>
                {m.source}
              </a>{" "}
              · {m.dataThrough ?? "—"} {m.timezone} · {m.formula}
            </p>
          </article>
        ))}
      <a href={"/api" + path + ".csv" + query} className="text-link">
        {w("Bericht exportieren", "Export report")}
      </a>
    </section>
  );
}
type Mailbox = {
  id: string;
  displayName: string | null;
  address: string;
  capabilities: { convert: boolean };
  workRuleBindingId?: string | null;
};
function MailIntake({ initial }: { initial: string | null }) {
  const { project, isOwner } = useWorkspace(),
    w = useWords(),
    base = "/projects/" + project.id;
  const boxes = useResource<{ mailboxes: Mailbox[] }>(
      base + "/webmail/mailboxes",
    ),
    [selected, setSelected] = useState(initial ?? "");
  const states: Record<string, string> = {
    proposed: w("Zur Freigabe", "Ready for review"),
    approved: w("Freigegeben", "Approved"),
    rejected: w("Abgelehnt", "Rejected"),
    sending: w("Wird übermittelt", "Sending"),
    accepted: w("Vom Workflow angenommen", "Accepted by workflow"),
    running: w("Workflow läuft", "Workflow running"),
    failed: w("Workflow fehlgeschlagen", "Workflow failed"),
    outcome_unknown: w(
      "Rückmeldung ausstehend, Ergebnis unklar",
      "Awaiting reconciliation after an uncertain outcome",
    ),
  };
  const box = boxes.data?.mailboxes.find(
    (b) => b.id === selected && b.capabilities.convert,
  );
  const path = base + "/webmail/mailboxes/" + selected;
  const rules = useResource<{
    items: { id: string; label: string; contract: string }[];
  }>(isOwner && box ? base + "/workflow-bindings" : null);
  const rows = useResource<{
    items: {
      id: string;
      title: string;
      state: string;
      taskId: string | null;
    }[];
  }>(box ? path + "/work-intake" : null);
  return (
    <section className="panel work-stack">
      <h2>{w("Mail-Eingang für Work", "Mail intake for Work")}</h2>
      <label>
        {w("Postfach", "Mailbox")}
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">—</option>
          {boxes.data?.mailboxes
            .filter((b) => b.capabilities.convert)
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.displayName || b.address}
              </option>
            ))}
        </select>
      </label>
      <ResourceError
        error={boxes.error || rows.error}
        retry={() => {
          boxes.refresh();
          rows.refresh();
        }}
      />
      {box && isOwner && (
        <details>
          <summary>
            {w("Regel für n8n konfigurieren", "Configure n8n rule")}
          </summary>
          <p>
            {w(
              "Bei Eingang mit [Work] im Betreff erhält der gewählte Workflow den Aufgabentitel und die Vorgangsreferenz.",
              "For incoming subjects starting with [Work], the selected workflow receives the task title and event reference.",
            )}
          </p>
          <Form
            label={w("Regel speichern", "Save rule")}
            changed={boxes.refresh}
            submit={(d) =>
              put(path + "/work-rule", { bindingId: d.get("binding") || null })
            }
          >
            <label>
              Workflow
              <select
                key={box.id + String(box.workRuleBindingId)}
                name="binding"
                defaultValue={box.workRuleBindingId ?? ""}
              >
                <option value="">{w("Deaktiviert", "Disabled")}</option>
                {rules.data?.items
                  .filter((r) => r.contract === "automation.v1")
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
              </select>
            </label>
          </Form>
        </details>
      )}
      {box &&
        rows.path === path + "/work-intake" &&
        rows.data?.items.map((r) => (
          <article id={"intake-" + r.id} key={r.id}>
            <strong>{r.title}</strong> · {states[r.state] ?? r.state}
            {r.state === "proposed" &&
              [true, false].map((approve) => (
                <Form
                  key={String(approve)}
                  label={
                    approve
                      ? w("Work-Aufgabe freigeben", "Approve Work task")
                      : w("Ablehnen", "Reject")
                  }
                  changed={rows.refresh}
                  submit={() =>
                    post(path + "/work-intake/" + r.id, { approve })
                  }
                />
              ))}
            {r.taskId && (
              <a href={"/p/" + project.id + "/work/tasks?task=" + r.taskId}>
                {w("Aufgabe öffnen", "Open task")}
              </a>
            )}
          </article>
        ))}
    </section>
  );
}
export function Collaboration() {
  const { project, locale } = useWorkspace(),
    w = useWords(),
    params = useSearchParams(),
    lists = useWorkLists();
  const mail = useShell().modules.some(
    (m) => m.id === "webmail" && m.enabled && m.access !== "none",
  );
  return (
    <div className="support-page">
      <PageHead title={w("Zusammenarbeit", "Collaboration")} description="" />
      <Meetings initial={params.get("session")} members={lists.members} />
      <TeamChat initial={params.get("room")} members={lists.members} />
      {mail && <MailIntake initial={params.get("mailbox")} />}
      <div className="panel">
        <TeamSearch projectId={project.id} de={locale === "de"} />
      </div>
      <Report />
    </div>
  );
}
