"use client";

import { useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing";
import type {
  SalesPricingDraftKind,
  SalesPricingDraftRevision,
} from "../../../../../packages/schemas/src/sales-pricing-drafts";
import {
  PricingDraftEditor,
  pricingDraftAmount,
  pricingDraftError,
  pricingDraftLabel,
  type PricingDraftSubject,
  type PricingLocalize,
} from "./pricing-draft-editor";
import { PricingField } from "./pricing-editors";
import type { PricingPublication } from "./pricing-publication";

type LabeledRevision = SalesPricingDraftRevision;
type DraftPage = {
  items: LabeledRevision[];
  page: number;
  pageSize: number;
  total: number;
};
type DraftKind = Exclude<SalesPricingDraftKind, "derivation">;

function scopeSection(kind: DraftKind, L: PricingLocalize) {
  switch (kind) {
    case "customerDiscountGroup":
      return L("Kundenrabattgruppen", "Customer discount groups");
    case "articleDiscountGroup":
      return L("Artikelrabattgruppen", "Article discount groups");
    case "customerDiscountMembership":
      return L("Kundenzuordnungen", "Customer assignments");
    case "articleDiscountMembership":
      return L("Artikelzuordnungen", "Article assignments");
    case "matrix":
      return L("Rabattmatrix", "Discount matrix");
  }
}

export function PricingDraftWorkspace({
  write,
  conditions,
  publication,
  L,
}: {
  write: boolean;
  conditions: boolean;
  publication: PricingPublication;
  L: PricingLocalize;
}) {
  const available: DraftKind[] = [
    ...(conditions ? (["customerDiscountGroup"] as const) : []),
    "articleDiscountGroup",
    ...(conditions ? (["customerDiscountMembership"] as const) : []),
    "articleDiscountMembership",
    ...(conditions ? (["matrix"] as const) : []),
  ];
  const [selected, setSelected] = useState<DraftKind>();
  const kind =
    selected && available.includes(selected) ? selected : available[0]!;
  return (
    <div className="my-[var(--ods-space-16)] grid min-w-0 gap-ods-16">
      <div className="max-w-sm">
        <PricingField name={L("Regelbereich", "Rule section")}>
          <Select
            density="compact"
            className="w-full min-w-0"
            value={kind}
            onChange={(event) => {
              const next = available.find(
                (item) => item === event.target.value,
              );
              if (next) setSelected(next);
            }}
          >
            {available.map((item) => (
              <option key={item} value={item}>
                {scopeSection(item, L)}
              </option>
            ))}
          </Select>
        </PricingField>
      </div>
      <DraftSection
        key={kind}
        kind={kind}
        write={write}
        canArchive={kind !== "articleDiscountGroup" || conditions}
        publication={publication}
        L={L}
      />
    </div>
  );
}

export function PriceListDerivations({
  list,
  write,
  publication,
  L,
  onSelectReference,
}: {
  list: SalesPriceListRevision;
  write: boolean;
  publication: PricingPublication;
  L: PricingLocalize;
  onSelectReference?: (listId: string) => void;
}) {
  return (
    <DraftSection
      key={list.listId}
      kind="derivation"
      write={write}
      list={list}
      publication={publication}
      {...(onSelectReference && { onSelectReference })}
      L={L}
    />
  );
}

export function CustomerDiscountMembership({
  customer,
  write,
  L,
}: {
  customer: PricingDraftSubject;
  write: boolean;
  L: PricingLocalize;
}) {
  return (
    <DraftSection
      key={customer.id}
      kind="customerDiscountMembership"
      write={write}
      subject={customer}
      L={L}
    />
  );
}

function DraftSection({
  kind,
  write,
  L,
  list,
  subject,
  canArchive = true,
  publication,
  onSelectReference,
}: {
  kind: SalesPricingDraftKind;
  write: boolean;
  L: PricingLocalize;
  list?: SalesPriceListRevision;
  subject?: PricingDraftSubject;
  canArchive?: boolean;
  publication?: PricingPublication;
  onSelectReference?: (listId: string) => void;
}) {
  const { project, locale } = useWorkspace();
  const base = `/projects/${project.id}`;
  const endpoint = `${base}/sales/pricing/drafts`;
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<LabeledRevision | "new" | null>(null);
  const [history, setHistory] = useState<LabeledRevision | null>(null);
  const [saved, setSaved] = useState(false);
  const headingFocus = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLButtonElement | null>(null);

  function restoreFocus() {
    const target = previousFocus.current;
    previousFocus.current = null;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else headingFocus.current?.focus();
    });
  }

  const key = list?.listId ?? subject?.id;
  const path = `${endpoint}?${new URLSearchParams({
    kind,
    page: String(page),
    pageSize: "10",
    ...(key ? { subjectId: key } : {}),
    ...(query.trim() ? { q: query.trim() } : {}),
    archived: filter || "all",
  })}`;
  const resource = useResource<DraftPage>(path);
  const data = resource.path === path ? resource.data : null;
  const failed = resource.errorPath === path && resource.error;
  const heading = list
    ? L("Listenformeln", "List formulas")
    : subject
      ? L("Kundenrabattgruppe", "Customer discount group")
      : kind === "derivation"
        ? L("Listenformeln", "List formulas")
        : scopeSection(kind, L);
  const rowTitle = pricingDraftLabel(kind, L);
  const canCreate = write && !list?.archived && (!subject || data?.total === 0);
  const search =
    kind === "articleDiscountGroup" || kind === "customerDiscountGroup";
  return (
    <section
      className="grid min-w-0 gap-ods-12 rounded-ods-control border border-border p-[var(--ods-space-12)] sm:p-[var(--ods-space-16)]"
      aria-label={heading}
      ref={headingFocus}
      tabIndex={-1}
    >
      <div className="flex flex-wrap items-start justify-between gap-ods-8">
        <div className="min-w-0">
          <h3 className="[font-weight:var(--ods-weight-semibold)]">{heading}</h3>
          <p className="text-ods-label text-ods-muted-text">
            {L(
              "Freigegebene Versionen gelten für neue Preisentscheidungen.",
              "Published revisions apply to new price decisions.",
            )}
          </p>
        </div>
        {canCreate && (
          <Button
            type="button"
            variant="outline"
            onClick={(event) => {
              previousFocus.current = event.currentTarget;
              setSaved(false);
              setEditing("new");
            }}
          >
            {subject
              ? L("Rabattgruppe zuordnen", "Assign discount group")
              : L(`${rowTitle} anlegen`, `Create ${rowTitle.toLowerCase()}`)}
          </Button>
        )}
      </div>
      {!subject && !list && (
        <div className="grid gap-ods-12 sm:grid-cols-2">
          {search && (
            <PricingField
              name={L("Code oder Name suchen", "Find code or name")}
            >
              <Input
                value={query}
                maxLength={120}
                onChange={(event) => {
                  setPage(1);
                  setQuery(event.target.value);
                }}
              />
            </PricingField>
          )}
          <PricingField name={L("Entwurfsstatus", "Draft status")}>
            <Select
              density="compact"
              className="w-full min-w-0"
              value={filter}
              onChange={(event) => {
                setPage(1);
                setFilter(event.target.value);
              }}
            >
              <option value="">{L("Alle", "All")}</option>
              <option value="false">{L("Entwurf", "Draft")}</option>
              <option value="true">{L("Archiviert", "Archived")}</option>
            </Select>
          </PricingField>
        </div>
      )}
      {saved && (
        <Alert kind="success">
          {L("Entwurfsversion gespeichert.", "Draft revision saved.")}
        </Alert>
      )}
      {resource.loading && (
        <Loading label={L("Entwürfe werden geladen …", "Loading drafts…")} />
      )}
      {failed && (
        <div className="grid justify-items-start gap-ods-8">
          <Alert kind="error">{pricingDraftError(failed, L)}</Alert>
          <Button type="button" variant="outline" onClick={resource.refresh}>
            {L("Erneut laden", "Reload")}
          </Button>
        </div>
      )}
      {!resource.loading && data?.total === 0 && (
        <Empty
          title={
            subject
              ? L("Keine Rabattgruppe zugeordnet", "No discount group assigned")
              : list
                ? L(
                    "Festpreise · keine Listenformel",
                    "Fixed prices · no list formula",
                  )
                : L("Keine Entwürfe vorhanden", "No drafts available")
          }
        />
      )}
      {data && (
        <>
          <ul className="grid min-w-0 gap-ods-8">
            {data.items.map((row) => {
              const activeVersion = publication?.activeVersion(row.draftId);
              const selected = publication?.selection.find(
                (item) => item.row.draftId === row.draftId,
              );
              const canQueue =
                publication?.owner &&
                Boolean(publication.state) &&
                (selected || publication.selection.length < publication.limit);
              return (
                <li
                  key={row.draftId}
                  className="grid min-w-0 gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-12)] md:grid-cols-[minmax(0,1fr)_auto] md:items-start"
                >
                  <DraftSummary
                    row={row}
                    activeVersion={activeVersion}
                    L={L}
                    subject={subject}
                    list={list}
                  />
                  <div className="flex flex-wrap gap-ods-8">
                    {onSelectReference &&
                      row.value.kind === "derivation" &&
                      activeVersion === row.version && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            if (row.value.kind === "derivation")
                              onSelectReference(row.value.referenceListId);
                          }}
                        >
                          {L("Referenzliste öffnen", "Open reference list")}
                        </Button>
                      )}
                    {canQueue &&
                      !row.archived &&
                      activeVersion !== row.version && (
                        <Button
                          type="button"
                          variant="outline"
                          aria-pressed={
                            selected?.active === true &&
                            selected.row.version === row.version
                          }
                          onClick={() => publication.select(row, true)}
                        >
                          {L("Für Freigabe auswählen", "Select for release")}
                        </Button>
                      )}
                    {canQueue && activeVersion !== undefined && (
                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={
                          selected?.active === false &&
                          selected.row.version === row.version
                        }
                        onClick={() => publication.select(row, false)}
                      >
                        {L(
                          "Für Deaktivierung auswählen",
                          "Select for deactivation",
                        )}
                      </Button>
                    )}
                    {write && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={(event) => {
                          previousFocus.current = event.currentTarget;
                          setSaved(false);
                          setEditing(row);
                        }}
                      >
                        {L("Entwurf bearbeiten", "Edit draft")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={(event) => {
                        previousFocus.current = event.currentTarget;
                        setHistory(row);
                      }}
                    >
                      {L("Entwurfshistorie", "Draft history")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <DraftPager data={data} L={L} onPage={setPage} />
        </>
      )}
      {editing && (
        <PricingDraftEditor
          base={base}
          kind={kind}
          current={editing === "new" ? null : editing}
          L={L}
          onClose={() => {
            setEditing(null);
            resource.refresh();
            restoreFocus();
          }}
          onSave={() => {
            setEditing(null);
            setSaved(true);
            setFilter("");
            setQuery("");
            setPage(1);
            resource.refresh();
            restoreFocus();
          }}
          {...(list ? { list } : {})}
          {...(subject ? { subject } : {})}
          canArchive={canArchive}
        />
      )}
      {history && (
        <DraftHistory
          key={history.draftId}
          endpoint={endpoint}
          row={history}
          locale={locale}
          L={L}
          onClose={() => {
            setHistory(null);
            restoreFocus();
          }}
          {...(list ? { list } : {})}
          {...(subject ? { subject } : {})}
        />
      )}
    </section>
  );
}

function DraftSummary({
  row,
  activeVersion,
  L,
  subject,
  list,
}: {
  row: LabeledRevision;
  activeVersion?: number | undefined;
  L: PricingLocalize;
  subject?: PricingDraftSubject | undefined;
  list?: SalesPriceListRevision | undefined;
}) {
  const { value } = row;
  const ref = (
    field: keyof NonNullable<LabeledRevision["labels"]>,
    id: string,
  ) => row.labels?.[field] ?? id;
  let title = pricingDraftLabel(value.kind, L);
  let detail = "";
  if (
    value.kind === "customerDiscountGroup" ||
    value.kind === "articleDiscountGroup"
  )
    title = `${value.code} · ${value.name}`;
  else if (value.kind === "matrix") {
    title = `${ref("customerGroup", value.customerGroupId)} × ${ref("articleGroup", value.articleGroupId)}`;
    detail =
      `${pricingDraftAmount(value)} · ${L("Priorität", "Priority")} ${value.priority}` +
      ` · ${value.combinable ? L("Kombinierbar", "Combinable") : L("Einzelrabatt", "Single discount")}`;
  } else if (value.kind === "derivation") {
    title =
      L("Abgeleitet", "Derived") +
      ` · ${ref("referenceList", value.referenceListId)}`;
    detail =
      pricingDraftAmount(value) +
      (value.adjustment.type === "fixed" && list ? ` ${list.currency}` : "");
  } else if (
    value.kind === "customerDiscountMembership" ||
    value.kind === "articleDiscountMembership"
  ) {
    title = ref(
      value.kind === "customerDiscountMembership"
        ? "customerGroup"
        : "articleGroup",
      value.groupId,
    );
    detail =
      subject?.label ??
      (value.kind === "customerDiscountMembership"
        ? ref("customer", value.customerId)
        : ref("article", value.articleId));
  }
  return (
    <div className="min-w-0 break-words">
      <p className="[font-weight:var(--ods-weight-medium)] [overflow-wrap:anywhere]">{title}</p>
      <div className="my-[var(--ods-space-4)] flex flex-wrap items-center gap-ods-8">
        {activeVersion === row.version ? (
          <Badge tone="success">{L("Freigegeben", "Published")}</Badge>
        ) : (
          <Badge tone={row.archived ? "neutral" : "warning"}>
            {row.archived ? L("Archiviert", "Archived") : L("Entwurf", "Draft")}
          </Badge>
        )}
        {activeVersion !== undefined && activeVersion !== row.version && (
          <Badge tone="success">
            {L(
              `Version ${activeVersion} aktiv`,
              `Revision ${activeVersion} active`,
            )}
          </Badge>
        )}
        <span className="text-ods-label">
          {L("Version", "Revision")} {row.version}
        </span>
      </div>
      {detail && <p className="text-ods-label [overflow-wrap:anywhere]">{detail}</p>}
      {(value.kind === "matrix" || value.kind === "derivation") && (
        <p className="text-ods-label text-ods-muted-text">
          {L("Gültig", "Effective")} {value.validFrom} –{" "}
          {value.validUntil ?? L("offen", "open")}
        </p>
      )}
    </div>
  );
}

function DraftHistory({
  endpoint,
  row,
  locale,
  L,
  onClose,
  subject,
  list,
}: {
  endpoint: string;
  row: LabeledRevision;
  locale: string;
  L: PricingLocalize;
  onClose: () => void;
  subject?: PricingDraftSubject;
  list?: SalesPriceListRevision;
}) {
  const [page, setPage] = useState(1);
  const path = `${endpoint}/${row.draftId}/history?page=${page}&pageSize=10`;
  const resource = useResource<DraftPage>(path);
  const data = resource.path === path ? resource.data : null;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <Modal
      title={L("Entwurfshistorie", "Draft history")}
      onClose={onClose}
      wide
    >
      <div className="grid min-w-0 gap-ods-12">
        {resource.loading && (
          <Loading label={L("Historie wird geladen …", "Loading history…")} />
        )}
        {resource.errorPath === path && resource.error && (
          <Alert kind="error">{pricingDraftError(resource.error, L)}</Alert>
        )}
        {data && (
          <>
            <ol className="grid gap-ods-8">
              {data.items.map((revision) => (
                <li
                  className="grid min-w-0 gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-12)]"
                  key={revision.id}
                >
                  <DraftSummary
                    row={revision}
                    L={L}
                    subject={subject}
                    list={list}
                  />
                  <p className="text-ods-label text-ods-muted-text [overflow-wrap:anywhere]">
                    {date.format(new Date(revision.recordedAt))} ·{" "}
                    {revision.recordedBy}
                  </p>
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {revision.reason}
                  </p>
                </li>
              ))}
            </ol>
            <DraftPager data={data} L={L} onPage={setPage} />
          </>
        )}
        <div>
          <Button type="button" variant="outline" onClick={onClose}>
            {L("Schließen", "Close")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DraftPager({
  data,
  L,
  onPage,
}: {
  data: DraftPage;
  L: PricingLocalize;
  onPage: (page: number) => void;
}) {
  if (data.page === 1 && data.total <= data.pageSize) return null;
  return (
    <div className="flex flex-wrap items-center gap-ods-8">
      <Button
        type="button"
        variant="ghost"
        disabled={data.page <= 1}
        onClick={() => onPage(data.page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <span>
        {L("Seite", "Page")} {data.page}
      </span>
      <Button
        type="button"
        variant="ghost"
        disabled={data.page * data.pageSize >= data.total}
        onClick={() => onPage(data.page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}
