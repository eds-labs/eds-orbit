"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useResource, when } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import { ResourceError } from "@/platform/ui/collection";
import type { CrmPartnerChangeHistory } from "../../../../../packages/schemas/src/crm-partner-history";

type Cursor = NonNullable<CrmPartnerChangeHistory["next"]>;

const operationLabels = {
  update_identity: ["Stammdaten aktualisiert", "Master data updated"],
  save_address: ["Adresse gespeichert", "Address saved"],
  remove_address: ["Adresse entfernt", "Address removed"],
  save_contact: ["Ansprechpartner gespeichert", "Contact saved"],
  remove_contact: ["Ansprechpartner entfernt", "Contact removed"],
  create_sales_customer: [
    "Kundenprofil angelegt",
    "Sales customer profile created",
  ],
  update_sales_customer: [
    "Kundenprofil aktualisiert",
    "Sales customer profile updated",
  ],
  assign_sales_legacy_number: [
    "Frühere Kundennummer zugeordnet",
    "Legacy customer number assigned",
  ],
  create_purchasing_supplier: [
    "Lieferantenprofil angelegt",
    "Supplier profile created",
  ],
  update_purchasing_supplier: [
    "Lieferantenprofil aktualisiert",
    "Supplier profile updated",
  ],
  assign_supplier_legacy_number: [
    "Frühere Lieferantennummer zugeordnet",
    "Legacy supplier number assigned",
  ],
} as const;

export function PartnerChangeHistory({ partnerId }: { partnerId: string }) {
  const { project, revision } = useWorkspace();
  const visible = useDocumentVisible();
  if (!visible) return null;
  return (
    <ChangeHistory
      key={`${project.id}:${partnerId}:${revision}`}
      partnerId={partnerId}
    />
  );
}

function ChangeHistory({ partnerId }: { partnerId: string }) {
  const { project, locale } = useWorkspace();
  const german = locale === "de";
  const label = german ? "Änderungshistorie" : "Change history";
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams({ limit: "10" });
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
  }
  const path = `/projects/${project.id}/crm/partners/${partnerId}/changes?${query}`;
  const resource = useResource<CrmPartnerChangeHistory>(path);
  if (resource.errorPath === path && resource.error) {
    return [401, 403, 404].includes(resource.error.status) ? (
      <Alert>
        {german
          ? "Änderungshistorie nicht verfügbar."
          : "Change history is unavailable."}
      </Alert>
    ) : (
      <ResourceError error={resource.error} retry={resource.refresh} />
    );
  }
  if (!resource.data || resource.loading || resource.path !== path)
    return <Loading />;
  const { items, next } = resource.data;
  return (
    <section aria-label={label} className="work-stack">
      {items.length ? (
        <ul className="work-stack">
          {items.map(({ id, operation, createdAt }) => (
            <li
              key={id}
              className="flex flex-wrap justify-between gap-2 rounded border border-border p-3"
            >
              <strong>{operationLabels[operation][german ? 0 : 1]}</strong>
              <time dateTime={createdAt}>
                {when(createdAt, locale, project.timezone)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          title={german ? "Keine Änderungen erfasst." : "No recorded changes."}
        />
      )}
      {(cursors.length > 1 || next) && (
        <div className="button-row">
          <Button
            variant="outline"
            disabled={cursors.length === 1}
            onClick={() => setCursors((pages) => pages.slice(0, -1))}
          >
            {german ? "Vorherige Seite" : "Previous page"}
          </Button>
          <span role="status">
            {german ? "Seite" : "Page"} {cursors.length}
          </span>
          <Button
            variant="outline"
            disabled={!next}
            onClick={() => next && setCursors((pages) => [...pages, next])}
          >
            {german ? "Nächste Seite" : "Next page"}
          </Button>
        </div>
      )}
    </section>
  );
}
