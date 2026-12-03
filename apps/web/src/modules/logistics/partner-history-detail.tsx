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
import { PageHead } from "@/platform/ui/collection";
import type { LogisticsPartnerHistoryDetail } from "../../../../../packages/schemas/src/logistics-partner-history";
import { financePath } from "./api";
import { shippingText } from "./shipping-text";

const selection = z.object({
  partnerId: z.uuid(),
  kind: z.enum(["shipment", "return"]),
  recordId: z.uuid(),
});

type Selection = z.output<typeof selection>;

const text = {
  de: {
    title: "Logistikdetails",
    shipment: "Sendungsdetails",
    return: "Retourendetails",
    overview: "Logistikübersicht",
    unavailable: "Dieser Logistikdatensatz ist nicht verfügbar.",
    error: "Der Logistikdatensatz konnte nicht geladen werden.",
    retry: "Erneut versuchen",
    loading: "Logistikdatensatz wird geladen …",
    state: "Status",
    booking: "Buchungsstatus",
    created: "Angelegt am",
    received: "Eingegangen am",
    lastEvent: "Letztes Sendungsereignis",
    origin: "Ursprüngliche Sendung",
    tracking: "Sendungsverlauf",
    emptyTracking: "Keine Sendungsereignisse vorhanden",
    latestEvents: "Die letzten 25 Ereignisse werden angezeigt.",
  },
  en: {
    title: "Logistics details",
    shipment: "Shipment details",
    return: "Return details",
    overview: "Logistics overview",
    unavailable: "This logistics record is unavailable.",
    error: "The logistics record could not be loaded.",
    retry: "Try again",
    loading: "Loading logistics record…",
    state: "Status",
    booking: "Booking status",
    created: "Created on",
    received: "Received on",
    lastEvent: "Latest tracking event",
    origin: "Original shipment",
    tracking: "Tracking history",
    emptyTracking: "No tracking events yet",
    latestEvents: "Showing the 25 most recent events.",
  },
};

export function LogisticsPartnerHistoryDetailView() {
  const { locale, project, revision } = useWorkspace();
  const { hrefOf, modules } = useShell();
  const search = useSearchParams();
  const selected = selection.safeParse({
    partnerId: search?.get("partnerId"),
    kind: search?.get("kind"),
    recordId: search?.get("recordId"),
  });
  const logistics = modules.find((module) => module.id === "logistics");
  const allowed =
    logistics &&
    moduleUsable(logistics) &&
    accessReaches(logistics.access, "editor");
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
      <PageHead
        title={selected.success ? labels[selected.data.kind] : labels.title}
        description=""
      >
        {allowed && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={hrefOf("logistics")}>{labels.overview}</AppLink>
          </Button>
        )}
      </PageHead>
      {!allowed || !selected.success ? (
        <Alert>{labels.unavailable}</Alert>
      ) : visible ? (
        <LogisticsRecord
          key={`${project.id}:${selected.data.partnerId}:${selected.data.kind}:${selected.data.recordId}:${logistics.access}:${revision}`}
          selected={selected.data}
        />
      ) : null}
    </div>
  );
}

function LogisticsRecord({ selected }: { selected: Selection }) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const labels = text[locale];
  const de = locale === "de";
  const { partnerId, recordId, kind } = selected;
  const path = `${financePath(project.id)}/shipping/partners/${partnerId}/history/${recordId}?${new URLSearchParams({ kind })}`;
  const resource = useResource<LogisticsPartnerHistoryDetail>(path);
  const loaded =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (loaded) heading.current?.focus();
  }, [loaded]);

  if (error) {
    if ([401, 403, 404].includes(error.status))
      return <Alert>{labels.unavailable}</Alert>;
    return (
      <Alert kind="error">
        <p>{labels.error}</p>
        <Button size="sm" variant="outline" onClick={resource.refresh}>
          {labels.retry}
        </Button>
      </Alert>
    );
  }
  if (!loaded) return <Loading label={labels.loading} />;

  const { record, origin, tracking, hasEarlierTracking } = loaded;
  const time = (value: string) => (
    <time dateTime={value}>{when(value, locale, project.timezone)}</time>
  );
  const originHref =
    origin &&
    `${hrefOf("logistics-record")}?${new URLSearchParams({
      partnerId,
      kind: "shipment",
      recordId: origin.id,
    })}`;
  return (
    <div className="work-stack">
      <section className="panel" aria-labelledby="logistics-reference">
        <div className="panel-head">
          <h2
            id="logistics-reference"
            ref={heading}
            tabIndex={-1}
            className="break-all"
          >
            {record.reference}
          </h2>
        </div>
        <div className="panel-body">
          <dl className="record-detail">
            <div>
              <dt>{labels.state}</dt>
              <dd>
                <Badge>{shippingText(record.state, de)}</Badge>
              </dd>
            </div>
            <div>
              <dt>{labels.created}</dt>
              <dd>{time(record.createdAt)}</dd>
            </div>
            {record.kind === "shipment" &&
              record.bookingState !== record.state && (
                <div>
                  <dt>{labels.booking}</dt>
                  <dd>{shippingText(record.bookingState, de)}</dd>
                </div>
              )}
            {record.kind === "shipment" && record.lastEventAt && (
              <div>
                <dt>{labels.lastEvent}</dt>
                <dd>{time(record.lastEventAt)}</dd>
              </div>
            )}
            {record.kind === "return" && record.receivedAt && (
              <div>
                <dt>{labels.received}</dt>
                <dd>{time(record.receivedAt)}</dd>
              </div>
            )}
            {origin && originHref && (
              <div>
                <dt>{labels.origin}</dt>
                <dd className="break-all">
                  <AppLink href={originHref} className="text-link">
                    {origin.reference}
                  </AppLink>
                </dd>
              </div>
            )}
          </dl>
        </div>
      </section>
      <section className="panel" aria-labelledby="logistics-tracking">
        <div className="panel-head">
          <h2 id="logistics-tracking">{labels.tracking}</h2>
        </div>
        <div className="panel-body work-stack">
          {tracking.length ? (
            <ol className="work-stack">
              {tracking.map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-baseline gap-2"
                >
                  <Badge>{shippingText(event.state, de)}</Badge>
                  {time(event.occurredAt)}
                </li>
              ))}
            </ol>
          ) : (
            <Empty title={labels.emptyTracking} />
          )}
          {hasEarlierTracking && <p className="muted">{labels.latestEvents}</p>}
        </div>
      </section>
    </div>
  );
}
