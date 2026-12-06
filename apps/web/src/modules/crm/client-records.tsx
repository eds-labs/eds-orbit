"use client";
import Link from "next/link";
import { ActionForm, formText } from "@/platform/ui/action-form";
import { useFinanceAccess } from "./access";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { api, post, put, useMutation, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import { BusinessWorkspaceNavigation } from "@/platform/shell/business-workspace-navigation";
import { useShell } from "@/platform/shell/shell-context";
import { financePath } from "./api";
import { PartnerCalendarHistory } from "./partner-calendar-history";
import { PartnerContractHistory } from "./partner-contract-history";
import { PartnerFinanceHistory } from "./partner-finance-history";
import { PartnerLogisticsHistory } from "./partner-logistics-history";
import { PartnerSalesHistory } from "./partner-sales-history";
import { PartnerSupportHistory } from "./partner-support-history";
import { PartnerWorkHistory } from "./partner-work-history";

type Company = {
  id: string;
  name: string;
  counterpartyId: string;
};
type Contact = { id: string; name: string; email: string; companyId: string };
type Document = {
  id: string;
  companyId: string;
  title: string;
  manage: boolean;
  versions: {
    number: number;
    released: boolean;
    sha256: string;
    href: string;
  }[];
};
type Records = {
  companies: Company[];
  contacts: Contact[];
  documents: Document[];
};
type ImportRow = {
  company: string;
  contact: string;
  email: string;
  existingContact: boolean;
};

export function ClientRecords() {
  const { locale } = useWorkspace();
  const de = locale === "de";
  return (
    <RecordWorkspace
      navigation={<BusinessWorkspaceNavigation activeKey="crm" />}
    >
      <PageHead
        title={de ? "Kontakte & Dokumente" : "Contacts & documents"}
        description={
          de
            ? "Importierte CRM-Kontakte und freigegebene Dokumente je Geschäftspartner."
            : "Imported CRM contacts and released documents for each business partner."
        }
      />
      <ClientRecordContent />
    </RecordWorkspace>
  );
}

function ClientRecordContent() {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const de = locale === "de";
  const base = financePath(project.id);
  const records = useResource<Records>(base + "/clients");
  const partners = useResource<{
    items: { id: string; name: string }[];
  }>(base + "/counterparties");
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<{
    csv: string;
    items: ImportRow[];
  } | null>(null);
  const mutation = useMutation();
  const header = "externalKey,company,counterpartyId,contact,email";
  if (records.loading) return <Loading />;
  if (records.error)
    return <ResourceError error={records.error} retry={records.refresh} />;
  const clients = records.data;
  if (!clients) return null;
  return (
    <div className="work-stack">
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <details className="panel">
        <summary>
          {de
            ? "Firmen und Kontakte importieren"
            : "Import companies and contacts"}
        </summary>
        <form
          className="support-form work-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void mutation.run(async () => {
              const response = await post<{ items: ImportRow[] }>(
                base + "/clients/import",
                { csv, confirm: false },
              );
              setPreview({ csv, items: response.items });
            });
          }}
        >
          <label>
            CSV · {header}
            <Textarea
              required
              value={csv}
              rows={4}
              onChange={(e) => {
                setCsv(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <details>
            <summary>
              {de ? "Kennungen der Geschäftspartner" : "Business partner IDs"}
            </summary>
            {partners.loading && <Loading />}
            {partners.error && (
              <ResourceError error={partners.error} retry={partners.refresh} />
            )}
            {partners.data?.items.map((p) => (
              <p key={p.id}>
                {p.name} · <code>{p.id}</code>
              </p>
            ))}
          </details>
          <Button type="submit" disabled={!csv.trim() || mutation.pending}>
            {de ? "Vorschau" : "Preview"}
          </Button>
        </form>
        {preview?.csv === csv && preview && (
          <div>
            {preview.items.map((item, i) => (
              <p key={i}>
                {item.company} · {item.contact} · {item.email} ·{" "}
                {item.existingContact
                  ? de
                    ? "Vorhanden"
                    : "Existing"
                  : de
                    ? "Neu"
                    : "New"}
              </p>
            ))}
            <Button
              disabled={mutation.pending}
              onClick={() =>
                mutation.run(async () => {
                  await post(base + "/clients/import", { csv, confirm: true });
                  setPreview(null);
                  setCsv("");
                  records.refresh();
                })
              }
            >
              {de ? "Import bestätigen" : "Confirm import"}
            </Button>
          </div>
        )}
      </details>
      {write && (
        <details className="panel">
          <summary>
            {de
              ? "Partner mit CRM-Kennzeichnung anlegen"
              : "Create a partner with CRM labels"}
          </summary>
          <ActionForm
            title="business-partner"
            submit={de ? "Geschäftspartner anlegen" : "Create business partner"}
            fields={[
              { name: "name", label: "Name" },
              {
                name: "role",
                label: de ? "CRM-Kennzeichnung" : "CRM label",
                options: [
                  { value: "customer", label: de ? "Kunde" : "Customer" },
                  { value: "supplier", label: de ? "Lieferant" : "Supplier" },
                  {
                    value: "both",
                    label: de ? "Kunde und Lieferant" : "Customer and supplier",
                  },
                ],
              },
            ]}
            onSubmit={async (f) => {
              const role = formText(f, "role");
              await post(base + "/counterparties", {
                name: formText(f, "name"),
                roles: role === "both" ? ["customer", "supplier"] : [role],
              });
              partners.refresh();
            }}
          />
        </details>
      )}
      {!clients.companies.length && (
        <Empty
          title={de ? "Noch keine CRM-Akten vorhanden" : "No CRM records yet"}
          description={
            de
              ? "Importiere Firmen und Kontakte, um CRM-Akten anzulegen."
              : "Import companies and contacts to create CRM records."
          }
        />
      )}
      {clients.companies.map((c) => (
        <section
          className="panel"
          key={c.id}
          aria-labelledby={`crm-company-${c.id}`}
        >
          <h2 id={`crm-company-${c.id}`}>{c.name}</h2>
          <Link
            href={`${hrefOf("crm-partners")}?partner=${encodeURIComponent(c.counterpartyId)}`}
          >
            {de ? "Geschäftspartner öffnen" : "Open business partner"}
          </Link>
          <h3>{de ? "CRM-Kontakte" : "CRM contacts"}</h3>
          {!clients.contacts.some((contact) => contact.companyId === c.id) && (
            <p>{de ? "Noch keine CRM-Kontakte." : "No CRM contacts yet."}</p>
          )}
          {clients.contacts
            .filter((contact) => contact.companyId === c.id)
            .map((contact) => (
              <p key={contact.id}>
                {contact.name} · {contact.email}
              </p>
            ))}
          <h3>{de ? "Dokumente" : "Documents"}</h3>
          {!clients.documents.some((doc) => doc.companyId === c.id) && (
            <p>{de ? "Noch keine Dokumente." : "No documents yet."}</p>
          )}
          {clients.documents
            .filter((doc) => doc.companyId === c.id)
            .map((doc) => (
              <div key={doc.id} className="work-stack">
                <h3>{doc.title}</h3>
                {doc.versions.map((v) => (
                  <div key={v.number}>
                    <a href={v.href}>
                      {de ? "Belegverweis" : "Evidence link"} · V{v.number}
                    </a>
                    {" · "}
                    {v.released
                      ? de
                        ? "Freigegeben"
                        : "Released"
                      : de
                        ? "Entwurf"
                        : "Draft"}
                    {doc.manage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutation.pending}
                        onClick={() =>
                          mutation.run(async () => {
                            await put(
                              base +
                                "/client-documents/" +
                                doc.id +
                                "/versions/" +
                                v.number +
                                "/release",
                              { released: !v.released },
                            );
                            records.refresh();
                          })
                        }
                      >
                        {v.released
                          ? de
                            ? "Freigabe entziehen"
                            : "Withdraw release"
                          : de
                            ? "Freigeben"
                            : "Release"}
                      </Button>
                    )}
                    <details>
                      <summary>SHA-256</summary>
                      <code style={{ overflowWrap: "anywhere" }}>
                        {v.sha256}
                      </code>
                    </details>
                  </div>
                ))}
                {doc.manage && (
                  <form
                    className="support-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const file = new FormData(e.currentTarget).get("file");
                      if (!(file instanceof File) || !file.size) return;
                      void mutation.run(async () => {
                        await api(
                          base + "/client-documents/" + doc.id + "/versions",
                          {
                            method: "POST",
                            body: file,
                            headers: {
                              "Content-Type": "application/octet-stream",
                              "x-file-type":
                                file.type || "application/octet-stream",
                              "x-file-name": encodeURIComponent(file.name),
                            },
                          },
                        );
                        records.refresh();
                      });
                    }}
                  >
                    <label>
                      {de ? "Neue Dateiversion" : "New file version"}
                      <Input type="file" name="file" required />
                    </label>
                    <Button type="submit" disabled={mutation.pending}>
                      {de ? "Version hochladen" : "Upload version"}
                    </Button>
                  </form>
                )}
              </div>
            ))}
          <form
            className="support-form"
            onSubmit={(e) => {
              e.preventDefault();
              const title = new FormData(e.currentTarget).get("title");
              void mutation.run(async () => {
                await post(base + "/client-documents", {
                  companyId: c.id,
                  title,
                });
                records.refresh();
              });
            }}
          >
            <label>
              {de ? "Dokumenttitel" : "Document title"}
              <Input name="title" required maxLength={160} />
            </label>
            <Button variant="outline" type="submit" disabled={mutation.pending}>
              {de ? "Dokument anlegen" : "Create document"}
            </Button>
          </form>
          <PartnerSalesHistory partnerId={c.counterpartyId} />
          <PartnerFinanceHistory partnerId={c.counterpartyId} collapsible />
          <PartnerLogisticsHistory partnerId={c.counterpartyId} collapsible />
          <PartnerContractHistory partnerId={c.counterpartyId} collapsible />
          <PartnerSupportHistory partnerId={c.counterpartyId} collapsible />
          <PartnerWorkHistory partnerId={c.counterpartyId} collapsible />
          <PartnerCalendarHistory partnerId={c.counterpartyId} collapsible />
        </section>
      ))}
    </div>
  );
}
