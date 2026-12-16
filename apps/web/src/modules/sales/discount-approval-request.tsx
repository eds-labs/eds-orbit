"use client";

import { useState } from "react";
import { z } from "zod";
import { Alert, Button, Textarea } from "@/components/ui/primitives";
import type {
  ActionRequestRenderer,
  ActionRequestRendererProps,
} from "@/platform/assistant/extensions";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { salesDiscountApprovalLine } from "../../../../../packages/schemas/src/sales-discount-approval";
import { salesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles";
import { DiscountApprovalLines, discountPercent } from "./discount-approval";
import { offerRecordHref } from "./offer-links";

const operation = z.object({
  kind: z.literal("sales_discount_approval"),
  sourceKind: z.enum(["draft_release", "immediate_sale", "offer_order"]),
  sourceId: z.uuid(),
  sourceVersion: z.int().positive(),
  destinationKind: z.enum(["delivery", "pickup", "service"]).optional(),
  soldOn: z.iso.date().optional(),
  processProfileKind: salesProcessKind.optional(),
  reference: z.string().min(1),
  customerName: z.string().nullish(),
  thresholdBasisPoints: z.int().min(0).max(10_000),
  lines: z.array(salesDiscountApprovalLine).min(1).max(100),
});

const copy = {
  de: {
    title: "Rabattfreigabe prüfen",
    source: "Beleg",
    version: "Belegversion",
    threshold: "Rabattgrenze",
    destination: "Erfüllungsart",
    soldOn: "Verkaufsdatum",
    process: "Verkaufsprozess",
    automatic: "Automatisch",
    destinations: {
      delivery: "Lieferung",
      pickup: "Abholung",
      service: "Dienstleistung",
    },
    processes: {
      b2b: "B2B",
      prepayment: "Vorkasse",
      service: "Dienstleistung",
      direct_sale: "Direktverkauf",
    },
    reason: "Entscheidungsgrund",
    approve: "Rabatt genehmigen",
    reject: "Rabatt ablehnen",
    invalid:
      "Die genaue Rabattfreigabe konnte nicht angezeigt werden. Lade die Seite neu.",
    sourceLink: "Beleg öffnen",
    effects: {
      draft_release:
        "Die Genehmigung erlaubt die Freigabe der geprüften Auftragsfassung als eigenen Schritt.",
      immediate_sale:
        "Die Genehmigung erlaubt die Buchung des geprüften Direktverkaufs als eigenen Schritt.",
      offer_order:
        "Die Genehmigung erlaubt das Erstellen des Auftrags aus der geprüften Angebotsfassung als eigenen Schritt.",
    },
  },
  en: {
    title: "Review discount approval",
    source: "Document",
    version: "Document version",
    threshold: "Discount threshold",
    destination: "Fulfillment",
    soldOn: "Sold on",
    process: "Sales process",
    automatic: "Automatic",
    destinations: {
      delivery: "Delivery",
      pickup: "Pickup",
      service: "Service",
    },
    processes: {
      b2b: "B2B",
      prepayment: "Prepayment",
      service: "Service",
      direct_sale: "Direct sale",
    },
    reason: "Decision reason",
    approve: "Approve discount",
    reject: "Reject discount",
    invalid:
      "The exact discount approval could not be displayed. Reload this page.",
    sourceLink: "Open document",
    effects: {
      draft_release:
        "Approval allows the reviewed order revision to be released in a separate step.",
      immediate_sale:
        "Approval allows the reviewed direct sale to be booked in a separate step.",
      offer_order:
        "Approval allows an order to be created from the reviewed offer revision in a separate step.",
    },
  },
};

function DiscountApprovalRequest({
  item,
  de,
  pending,
  decide,
}: ActionRequestRendererProps) {
  const { hrefOf } = useShell();
  const [reason, setReason] = useState("");
  const locale = de ? "de" : "en";
  const labels = copy[locale];
  const reviewed = operation.safeParse(item.summary?.operation);
  if (!reviewed.success) return <Alert kind="error">{labels.invalid}</Alert>;
  const source = reviewed.data;
  const link =
    source.sourceKind === "offer_order"
      ? offerRecordHref(hrefOf("sales-record"), { id: source.sourceId })
      : `${hrefOf("sales-record")}?${new URLSearchParams({ kind: "order", id: source.sourceId })}`;
  const text = reason.trim();
  return (
    <article
      className="action-request work-stack min-w-0"
      data-testid="sales-discount-decision"
    >
      <h3>{labels.title}</h3>
      <dl className="approval-fields">
        <div>
          <dt>{labels.source}</dt>
          <dd className="[overflow-wrap:anywhere]">
            {source.reference}
            {source.customerName && ` · ${source.customerName}`}
          </dd>
        </div>
        <div>
          <dt>{labels.version}</dt>
          <dd>{source.sourceVersion}</dd>
        </div>
        {source.sourceKind === "draft_release" && (
          <div>
            <dt>{labels.destination}</dt>
            <dd>
              {source.destinationKind
                ? labels.destinations[source.destinationKind]
                : labels.automatic}
            </dd>
          </div>
        )}
        {source.soldOn && (
          <div>
            <dt>{labels.soldOn}</dt>
            <dd>
              <time dateTime={source.soldOn}>{source.soldOn}</time>
            </dd>
          </div>
        )}
        {source.sourceKind === "offer_order" && (
          <div>
            <dt>{labels.process}</dt>
            <dd>
              {source.processProfileKind
                ? labels.processes[source.processProfileKind]
                : labels.automatic}
            </dd>
          </div>
        )}
        <div>
          <dt>{labels.threshold}</dt>
          <dd>{discountPercent(source.thresholdBasisPoints, locale)}</dd>
        </div>
      </dl>
      <DiscountApprovalLines lines={source.lines} locale={locale} />
      <AppLink href={link} className="text-link">
        {labels.sourceLink}
      </AppLink>
      <p>{labels.effects[source.sourceKind]}</p>
      <label>
        <span>{labels.reason}</span>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          required
          maxLength={500}
          rows={3}
          disabled={pending}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={pending || !text}
          onClick={() => decide("approve", undefined, text)}
        >
          {labels.approve}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending || !text}
          onClick={() => decide("reject", undefined, text)}
        >
          {labels.reject}
        </Button>
      </div>
    </article>
  );
}

export const salesDiscountApprovalRenderer: ActionRequestRenderer = {
  // An unrecognized discount review has no generic decision path.
  accepts: () => true,
  component: DiscountApprovalRequest,
};
