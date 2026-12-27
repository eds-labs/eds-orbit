"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, usd } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { agentPaths, requestId, useAgentAction } from "./api";
import { executionHref } from "./logic";
import { AgentError } from "./parts";
import type { AgentView, WorkOrderView } from "./types";

export function canStartManually(agent: AgentView) {
  return (
    agent.status === "active" &&
    Boolean(
      agent.activation &&
      agent.active?.triggers.some(
        ({ kind }) => kind === "manual" || kind === "schedule",
      ),
    )
  );
}

export function RunNowButton({
  agent,
  compact,
}: {
  agent: AgentView;
  compact?: boolean;
}) {
  const { project, locale, canEdit } = useWorkspace();
  const [confirm, setConfirm] = useState(false);
  if (!canEdit || project.paused || !canStartManually(agent)) return null;
  return (
    <>
      <Button
        size={compact ? "sm" : undefined}
        variant={compact ? "outline" : undefined}
        onClick={() => setConfirm(true)}
      >
        {locale === "de" ? "Jetzt ausführen" : "Run now"}
      </Button>
      {confirm && (
        <ConfirmRun agent={agent} onClose={() => setConfirm(false)} />
      )}
    </>
  );
}

function ConfirmRun({ agent, onClose }: { agent: AgentView; onClose(): void }) {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const router = useRouter();
  const de = locale === "de";
  const [goal, setGoal] = useState("");
  const [test, setTest] = useState(true);
  const [testTargetLocal, setTestTargetLocal] = useState("");
  const [id, setId] = useState(requestId);
  const action = useAgentAction();
  return (
    <Modal
      title={de ? "Agent jetzt ausführen" : "Run the agent now"}
      description={
        de
          ? `Die Ausführung handelt für dich und den Sponsor. Kostenobergrenze: ${usd(agent.active?.budget.runCeilingMicros)}.`
          : `The execution acts for you and the sponsor. Cost ceiling: ${usd(agent.active?.budget.runCeilingMicros)}.`
      }
      onClose={onClose}
    >
      <form
        className="agents-modal-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const started = await action.run(() =>
            post<WorkOrderView>(agentPaths.runs(project.id, agent.id), {
              requestId: id,
              expectedActivationVersion: agent.activation?.version,
              mode: test ? "test" : "live",
              ...(goal.trim() ? { goal: goal.trim() } : {}),
              ...(test && testTargetLocal ? { testTargetLocal } : {}),
            }),
          );
          if (started)
            router.push(
              executionHref(shell.hrefOf("agents"), agent.id, started.id),
            );
        }}
      >
        <label className="agents-field">
          <span>
            {de
              ? "Aufgabenanweisung (optional)"
              : "Run instructions (optional)"}
          </span>
          <textarea
            className="input textarea"
            rows={4}
            maxLength={2000}
            value={goal}
            disabled={action.pending}
            onChange={(e) => {
              setGoal(e.target.value);
              setId(requestId());
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={test}
            disabled={action.pending}
            onChange={(e) => {
              setTest(e.target.checked);
              setId(requestId());
            }}
          />{" "}
          {de ? "Testmodus" : "Test mode"}
        </label>
        {test && (
          <p className="agents-note">
            {de
              ? "Testet mit echten Modellaufrufen. Schreibaktionen und Freigabeanträge werden simuliert."
              : "Uses real model calls. Write actions and approval requests are simulated."}
          </p>
        )}
        {test && (
          <label className="agents-field">
            <span>
              {de ? "Zieltermin für die Vorschau" : "Test preview target"} ({project.timezone}, optional)
            </span>
            <input
              type="datetime-local"
              className="input"
              value={testTargetLocal}
              disabled={action.pending}
              onChange={(event) => {
                setTestTargetLocal(event.target.value);
                setId(requestId());
              }}
            />
          </label>
        )}
        <AgentError code={action.code} locale={locale} />
        <div className="agents-actions">
          <Button type="submit" disabled={action.pending}>
            {test
              ? de
                ? "Test starten"
                : "Start test"
              : de
                ? "Ausführen"
                : "Run"}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {de ? "Abbrechen" : "Cancel"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
