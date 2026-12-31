"use client";

import { useId, useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type {
  salesPriceRulePage,
  SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import type { z } from "zod";
import type { Customer } from "./customer-profile";
import { CustomerDiscountMembership } from "./pricing-drafts";
import { PriceRuleEditor } from "./pricing-editors";

type Localize = (de: string, en: string) => string;
type AssignmentPage = z.output<typeof salesPriceRulePage>;
type Assignment = AssignmentPage["items"][number];

export function CustomerPricing({
  customer,
  base,
  write,
  L,
}: {
  customer: Pick<
    Customer,
    "id" | "name" | "groupId" | "groupName" | "active" | "blocked"
  >;
  base: string;
  write: boolean;
  L: Localize;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  return (
    <section className="min-w-0 rounded-ods-control border border-border p-[var(--ods-space-12)]">
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        {L(
          "Kundenpreise und Rabattgruppe",
          "Customer pricing and discount group",
        )}
      </Button>
      <div id={panelId} hidden={!open}>
        {open && (
          <div className="mt-[var(--ods-space-16)] grid min-w-0 gap-ods-16">
            <dl>
              <dt className="[font-weight:var(--ods-weight-semibold)]">
                {L("Kundengruppe", "Customer group")}
              </dt>
              <dd className="wrap-anywhere">
                {customer.groupName ??
                  L("Keine Kundengruppe", "No customer group")}
              </dd>
            </dl>
            <AssignmentList
              base={base}
              subject={{ scope: "customer", id: customer.id }}
              title={L("Eigene Preislisten", "Customer price lists")}
              empty={L(
                "Keine eigene Preisliste zugeordnet.",
                "No customer price list assigned.",
              )}
              write={write}
              allowCreate={customer.active && !customer.blocked}
              L={L}
            />
            {customer.groupId && (
              <AssignmentList
                key={customer.groupId}
                base={base}
                subject={{ scope: "group", id: customer.groupId }}
                title={L(
                  "Standardpreislisten der Kundengruppe",
                  "Customer group default price lists",
                )}
                empty={L(
                  "Keine Preisliste für diese Kundengruppe.",
                  "No price list assigned to this customer group.",
                )}
                L={L}
              />
            )}
            <CustomerDiscountMembership
              customer={{ id: customer.id, label: customer.name }}
              write={write && customer.active && !customer.blocked}
              L={L}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function AssignmentList({
  base,
  subject,
  title,
  empty,
  write = false,
  allowCreate = false,
  L,
}: {
  base: string;
  subject: { scope: "customer" | "group"; id: string };
  title: string;
  empty: string;
  write?: boolean;
  allowCreate?: boolean;
  L: Localize;
}) {
  const heading = useId();
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<SalesPriceRuleRevision | "new" | null>(null);
  const [published, setPublished] = useState<number | null>(null);
  const endpoint = base + "/pricing/conditions";
  const query = new URLSearchParams({
    kind: "assignment",
    [subject.scope === "customer" ? "customerId" : "groupId"]: subject.id,
    page: String(page),
    pageSize: "10",
  });
  const path = endpoint + "?" + query;
  const result = useResource<AssignmentPage>(path);
  const data = result.path === path ? result.data : null;
  const error = result.errorPath === path ? result.error : null;

  function openEditor(next: SalesPriceRuleRevision | "new") {
    setPublished(null);
    setEdit(next);
  }

  return (
    <section
      className="grid min-w-0 gap-ods-12 border-t border-border pt-3"
      aria-labelledby={heading}
    >
      <div className="flex flex-wrap items-center justify-between gap-ods-8">
        <h3 id={heading} className="[font-weight:var(--ods-weight-semibold)]">
          {title}
        </h3>
        {write && allowCreate && data && !error && (
          <Button type="button" size="sm" onClick={() => openEditor("new")}>
            {L("Eigene Preisliste zuordnen", "Assign customer price list")}
          </Button>
        )}
      </div>
      {published !== null && (
        <Alert kind="success">
          {L(
            `Version ${published} freigegeben.`,
            `Revision ${published} published.`,
          )}
        </Alert>
      )}
      {error ? (
        <Alert kind="error">
          <p>
            {error.status === 403
              ? L(
                  "Der Zugriff auf diese Preislistenzuordnungen wurde verweigert.",
                  "Access to these price list assignments was denied.",
                )
              : L(
                  "Preislistenzuordnungen konnten nicht geladen werden.",
                  "Price list assignments could not be loaded.",
                )}
          </p>
          {error.status !== 403 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={result.refresh}
            >
              {L("Erneut versuchen", "Try again")}
            </Button>
          )}
        </Alert>
      ) : !data ? (
        <Loading
          label={L("Zuordnungen werden geladen …", "Loading assignments…")}
        />
      ) : data.items.length ? (
        <ul className="grid min-w-0 gap-ods-8">
          {data.items.map((row) => (
            <AssignmentRow
              key={row.id}
              row={row}
              L={L}
              edit={write ? () => openEditor(row) : undefined}
            />
          ))}
        </ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
      {data && data.total > data.pageSize && (
        <div className="flex flex-wrap items-center gap-ods-8">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <span>
            {L("Seite", "Page")} {page} /{" "}
            {Math.ceil(data.total / data.pageSize)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page * data.pageSize >= data.total}
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
      {write && edit && (
        <PriceRuleEditor
          assignmentOnly
          conditions
          endpoint={endpoint}
          list={null}
          selected={edit === "new" ? null : edit}
          subject={subject}
          owner
          L={L}
          onClose={() => setEdit(null)}
          onPublish={(row) => {
            setEdit(null);
            setPublished(row.version);
            setPage(1);
            result.refresh();
          }}
        />
      )}
    </section>
  );
}

function AssignmentRow({
  row,
  edit,
  L,
}: {
  row: Assignment;
  edit?: (() => void) | undefined;
  L: Localize;
}) {
  const label = row.list
    ? row.list.code + " · " + row.list.name
    : L("Preisliste nicht verfügbar", "Price list unavailable");
  const exclusive = row.value.kind === "assignment" && row.value.exclusive;
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-8)]">
      <div className="grid min-w-0 gap-ods-4">
        <strong className="wrap-anywhere">
          {label} · {row.currency}
        </strong>
        <span className="text-ods-label">
          {row.validFrom}
          {row.validUntil
            ? " – " + row.validUntil
            : " – " + L("unbefristet", "no end date")}
        </span>
        <span className="muted text-ods-label">
          {L("Version", "Revision")} {row.version} ·{" "}
          {L("Priorität", "Priority")} {row.priority}
          {row.archived && " · " + L("Archiviert", "Archived")}
          {row.list?.archived &&
            " · " + L("Preisliste archiviert", "Price list archived")}
          {exclusive && " · " + L("Exklusiv", "Exclusive")}
        </span>
      </div>
      {edit && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={edit}
          aria-label={L(
            `Zuordnung bearbeiten: ${label}`,
            `Edit assignment: ${label}`,
          )}
        >
          {L("Zuordnung bearbeiten", "Edit assignment")}
        </Button>
      )}
    </li>
  );
}
