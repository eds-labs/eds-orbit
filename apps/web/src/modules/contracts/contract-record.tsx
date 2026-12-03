"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useResource, when } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { financePath } from "./api";

type ContractRecord = {
  title: string;
  kind: "supplier" | "customer";
  activeRevisionId: string | null;
  revisions: Array<{
    id: string;
    number: number;
    deadlineAt: string;
    timeZone: string;
    wording: string;
  }>;
};

const text = {
  de: {
    title: "Vertragsdetails",
    overview: "Vertragsübersicht",
    unavailable: "Dieser Vertrag ist für dich nicht verfügbar.",
    loading: "Vertrag wird geladen …",
    kind: { supplier: "Lieferantenvertrag", customer: "Kundenvertrag" },
    revisions: "Vertragsfassungen",
    revision: "Fassung",
    current: "Gültig",
    superseded: "Ersetzt",
    empty: "Keine freigegebenen Fassungen vorhanden.",
    deadline: "Vertragsfrist",
  },
  en: {
    title: "Contract details",
    overview: "Contracts overview",
    unavailable: "This contract is unavailable to you.",
    loading: "Loading contract…",
    kind: { supplier: "Supplier contract", customer: "Customer contract" },
    revisions: "Contract revisions",
    revision: "Revision",
    current: "Current",
    superseded: "Superseded",
    empty: "There are no approved revisions.",
    deadline: "Contract deadline",
  },
};

export function ContractRecordView() {
  const { locale, project, revision } = useWorkspace();
  const { hrefOf, modules } = useShell();
  const selected = z.uuid().safeParse(useSearchParams()?.get("contractId"));
  const contracts = modules.find((module) => module.id === "contracts");
  const allowed =
    contracts &&
    moduleUsable(contracts) &&
    accessReaches(contracts.access, "editor");
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const updateVisibility = () =>
      setVisible(document.visibilityState === "visible");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const labels = text[locale];
  return (
    <div className="support-page">
      <PageHead title={labels.title} description="">
        {allowed && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={hrefOf("contracts")}>{labels.overview}</AppLink>
          </Button>
        )}
      </PageHead>
      {!allowed || !selected.success ? (
        <Alert>{labels.unavailable}</Alert>
      ) : visible ? (
        <ContractRecordContent
          key={`${project.id}:${selected.data}:${contracts.access}:${revision}`}
          contractId={selected.data}
        />
      ) : null}
    </div>
  );
}

function ContractRecordContent({ contractId }: { contractId: string }) {
  const { locale, project } = useWorkspace();
  const labels = text[locale];
  const resource = useResource<ContractRecord>(
    `${financePath(project.id)}/contracts/${contractId}`,
  );
  const { data: contract, error, loading } = resource;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (contract && !loading && !error) heading.current?.focus();
  }, [contract, error, loading]);

  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{labels.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!contract || loading) return <Loading label={labels.loading} />;

  return (
    <div className="work-stack">
      <section className="panel" aria-labelledby="contract-title">
        <div className="panel-head flex-wrap">
          <h2
            id="contract-title"
            ref={heading}
            tabIndex={-1}
            className="break-all"
          >
            {contract.title}
          </h2>
          <Badge>{labels.kind[contract.kind]}</Badge>
        </div>
      </section>
      <section className="panel" aria-labelledby="contract-revisions">
        <div className="panel-head">
          <h2 id="contract-revisions">{labels.revisions}</h2>
        </div>
        <div className="panel-body">
          {contract.revisions.length ? (
            <ol className="work-stack">
              {contract.revisions.map((revision) => (
                <li
                  key={revision.id}
                  className="min-w-0 space-y-2 rounded border border-border p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3>
                      {labels.revision} {revision.number}
                    </h3>
                    <Badge>
                      {revision.id === contract.activeRevisionId
                        ? labels.current
                        : labels.superseded}
                    </Badge>
                  </div>
                  <dl>
                    <dt>{labels.deadline}</dt>
                    <dd>
                      <time dateTime={revision.deadlineAt}>
                        {when(revision.deadlineAt, locale, revision.timeZone)}
                      </time>
                    </dd>
                  </dl>
                  <p className="whitespace-pre-wrap break-words">
                    {revision.wording}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <Empty title={labels.empty} />
          )}
        </div>
      </section>
    </div>
  );
}
