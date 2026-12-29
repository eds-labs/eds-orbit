"use client";

import { useEffect, useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import { DataList } from "@/platform/ui/collection";
import {
  commercePartnerContextPath,
  commercePartnerText,
  useCommercePartnerRead,
} from "@/platform/commerce/partner-source";
import type {
  CommercePartnerChannelPage,
  CommercePartnerIdentityPage,
} from "../../../../../packages/schemas/src/commerce-partner-history";
import styles from "./partner-context.module.css";

const text = {
  de: {
    identities: "Externe Kunden-IDs und Plattformkonten",
    channels: "Verkaufskanäle",
    emptyIdentities: "Keine externen Kunden-IDs zugeordnet.",
    emptyChannels: "Keine Verkaufskanäle zugeordnet.",
    unavailable:
      "E-Commerce-Daten sind für dich in diesem Projekt nicht verfügbar.",
    error: "E-Commerce-Daten konnten nicht geladen werden.",
    loading: "E-Commerce-Daten werden geladen …",
    retry: "Erneut versuchen",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
    statuses: { active: "Aktiv", inactive: "Inaktiv", archived: "Archiviert" },
  },
  en: {
    identities: "External customer IDs and platform accounts",
    channels: "Sales channels",
    emptyIdentities: "No external customer IDs are linked.",
    emptyChannels: "No sales channels are linked.",
    unavailable: "E-commerce data is unavailable to you in this project.",
    error: "Could not load e-commerce data.",
    loading: "Loading e-commerce data…",
    retry: "Try again",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    statuses: { active: "Active", inactive: "Inactive", archived: "Archived" },
  },
} as const;

export function CommercePartnerContext({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { identity, project, revision, locale } = useWorkspace();
  const allowed = useCommercePartnerRead();
  const visible = useDocumentVisible();
  const [expanded, setExpanded] = useState(false);
  const title = commercePartnerText[locale].title;
  if (!allowed) {
    return collapsible ? null : <Alert>{text[locale].unavailable}</Alert>;
  }
  const scope = `${identity.user.id}:${project.workspaceId}:${project.id}:${partnerId}:${revision}`;
  const content = visible && (!collapsible || expanded) && (
    <section
      aria-label={title}
      className="work-stack min-w-0"
      data-testid="commerce-partner-context"
    >
      <CommerceContextList
        key={scope + ":identities"}
        partnerId={partnerId}
        kind="identities"
      />
      <CommerceContextList
        key={scope + ":channels"}
        partnerId={partnerId}
        kind="channels"
      />
    </section>
  );
  return collapsible ? (
    <Disclosure
      title={title}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      {content}
    </Disclosure>
  ) : (
    content
  );
}

type ContextItem =
  | CommercePartnerIdentityPage["items"][number]
  | CommercePartnerChannelPage["items"][number];

function CommerceContextList({
  partnerId,
  kind,
}: {
  partnerId: string;
  kind: "identities" | "channels";
}) {
  const { project, locale } = useWorkspace();
  const copy = text[locale];
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const path = commercePartnerContextPath(
    project.id,
    partnerId,
    kind,
    cursors.at(-1),
  );
  const resource = useResource<
    CommercePartnerIdentityPage | CommercePartnerChannelPage
  >(path);
  const error = resource.errorPath === path && resource.error;
  const data = !resource.loading && resource.path === path && resource.data;
  const { refresh } = resource;
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  return (
    <section aria-label={copy[kind]} className="work-stack min-w-0">
      <h3 className={styles.heading}>{copy[kind]}</h3>
      {error ? (
        [401, 403, 404].includes(error.status) ? (
          <Alert>{copy.unavailable}</Alert>
        ) : (
          <Alert kind="error">
            <p>{copy.error}</p>
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              {copy.retry}
            </Button>
          </Alert>
        )
      ) : !data ? (
        <Loading label={copy.loading} />
      ) : (
        <>
          <DataList<ContextItem>
            items={data.items}
            getKey={(item) => item.id}
            empty={
              kind === "identities" ? copy.emptyIdentities : copy.emptyChannels
            }
            render={(item) => {
              const isIdentity = "externalCustomerId" in item;
              const status = isIdentity ? item.account.status : item.status;
              return (
                <div className={styles.item}>
                  <div className="min-w-0">
                    <strong className={styles.identifier}>
                      {isIdentity ? item.externalCustomerId : item.name}
                    </strong>
                    <p className={`${styles.account} text-muted-foreground`}>
                      {item.account.name} · {item.account.platformType}
                      {!isIdentity &&
                        ` · ${commercePartnerText[locale].origins[item.kind]}`}
                    </p>
                  </div>
                  <Badge tone={status === "active" ? "success" : "neutral"}>
                    {copy.statuses[status]}
                  </Badge>
                </div>
              );
            }}
          />
          {(cursors.length > 1 || data.next) && (
            <nav aria-label={copy[kind]} className="button-row">
              <Button
                type="button"
                variant="outline"
                disabled={cursors.length === 1}
                onClick={() => setCursors((pages) => pages.slice(0, -1))}
              >
                {copy.previous}
              </Button>
              <span role="status">
                {copy.page} {cursors.length}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={!data.next}
                onClick={() => setCursors((pages) => [...pages, data.next])}
              >
                {copy.next}
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
