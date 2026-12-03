"use client";

import { useEffect, useRef, useState } from "react";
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
import { ResourceError } from "@/platform/ui/collection";
import type { ContractsPartnerHistory } from "../../../../../packages/schemas/src/contracts-partner-history";

type Cursor = NonNullable<ContractsPartnerHistory["next"]>;

const text = {
  de: {
    title: "Vertragshistorie",
    unavailable:
      "Die Vertragshistorie ist für dich in diesem Projekt nicht verfügbar.",
    empty: "Keine sichtbaren Verträge vorhanden.",
    refresh: "Vertragshistorie aktualisieren",
    kind: { supplier: "Lieferantenvertrag", customer: "Kundenvertrag" },
    created: "Angelegt am",
    revision: "Aktuelle Fassung",
    deadline: "Vertragsfrist",
    open: "Vertrag öffnen",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
  },
  en: {
    title: "Contract history",
    unavailable: "Contract history is unavailable to you in this project.",
    empty: "There are no visible contracts.",
    refresh: "Refresh contract history",
    kind: { supplier: "Supplier contract", customer: "Customer contract" },
    created: "Created on",
    revision: "Current revision",
    deadline: "Contract deadline",
    open: "Open contract",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
  },
};

export function PartnerContractHistory({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const contracts = useShell().modules.find(({ id }) => id === "contracts");
  const allowed =
    contracts &&
    moduleUsable(contracts) &&
    accessReaches(contracts.access, "editor");
  const [expanded, setExpanded] = useState(false);
  const title = text[locale].title;
  const content = allowed ? (
    <ContractHistory
      key={`${project.id}:${partnerId}:${contracts.access}`}
      partnerId={partnerId}
    />
  ) : (
    <Alert>{text[locale].unavailable}</Alert>
  );

  return collapsible ? (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer px-5 py-3">{title}</summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section aria-label={title}>{content}</section>
  );
}

function ContractHistory({ partnerId }: { partnerId: string }) {
  const { locale, project, revision: workspaceRevision } = useWorkspace();
  const copy = text[locale];
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [refresh, setRefresh] = useState(0);
  const [visible, setVisible] = useState(true);
  const results = useRef<HTMLDivElement>(null);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams({ limit: "10" });
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
  }
  const path = `/projects/${encodeURIComponent(project.id)}/finance/contracts/partners/${encodeURIComponent(partnerId)}/history?${query}`;

  useEffect(() => {
    const visibilityChanged = () =>
      setVisible(document.visibilityState === "visible");
    visibilityChanged();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () =>
      document.removeEventListener("visibilitychange", visibilityChanged);
  }, []);

  return (
    <div className="work-stack">
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setCursors([null]);
            setRefresh((value) => value + 1);
          }}
        >
          {copy.refresh}
        </Button>
      </div>
      <div ref={results} tabIndex={-1} className="work-stack">
        {visible && (
          <ContractHistoryPage
            key={`${path}:${workspaceRevision}:${refresh}`}
            path={path}
            page={cursors.length}
            onPrevious={() => {
              results.current?.focus();
              setCursors((pages) => pages.slice(0, -1));
            }}
            onNext={(next) => {
              results.current?.focus();
              setCursors((pages) => [...pages, next]);
            }}
          />
        )}
      </div>
    </div>
  );
}

function ContractHistoryPage({
  path,
  page,
  onNext,
  onPrevious,
}: {
  path: string;
  page: number;
  onNext: (cursor: Cursor) => void;
  onPrevious: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const resource = useResource<ContractsPartnerHistory>(path);
  const { error, data: history } = resource;
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!history || resource.loading) return <Loading />;

  const { next } = history;
  return (
    <>
      {history.items.length ? (
        <ul className="work-stack" aria-label={copy.title}>
          {history.items.map((row) => (
            <li
              key={row.id}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="break-all">{row.title}</strong>
                <Badge>{copy.kind[row.kind]}</Badge>
              </div>
              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                <div>
                  <dt>{copy.created}</dt>
                  <dd>
                    <time dateTime={row.createdAt}>
                      {when(row.createdAt, locale, project.timezone)}
                    </time>
                  </dd>
                </div>
                {row.activeRevision && (
                  <>
                    <div>
                      <dt>{copy.revision}</dt>
                      <dd>{row.activeRevision.number}</dd>
                    </div>
                    <div>
                      <dt>{copy.deadline}</dt>
                      <dd>
                        <time dateTime={row.activeRevision.deadlineAt}>
                          {when(
                            row.activeRevision.deadlineAt,
                            locale,
                            row.activeRevision.timeZone,
                          )}
                        </time>
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              <AppLink
                className="text-link inline-flex min-h-11 items-center"
                aria-label={`${copy.open} ${row.title}`}
                href={`${hrefOf("contracts-record")}?${new URLSearchParams({
                  contractId: row.id,
                })}`}
              >
                {copy.open}
              </AppLink>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={copy.empty} />
      )}
      {(page > 1 || next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={page === 1}
            onClick={onPrevious}
          >
            {copy.previous}
          </Button>
          <span aria-live="polite">
            {copy.page} {page}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!next}
            onClick={() => next && onNext(next)}
          >
            {copy.next}
          </Button>
        </div>
      )}
    </>
  );
}
