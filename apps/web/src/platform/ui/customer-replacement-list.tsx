import type { Locale } from "@/lib/i18n";
import { Badge } from "@/components/ui/primitives";
import type { CustomerReplacement } from "../../../../../packages/schemas/src/customer-return-replacement";
import { AppLink } from "./app-link";

const labels = {
  de: {
    original: "Originalauftrag",
    replacement: "Ersatzauftrag",
    noCharge: "Kostenfreier Ersatz",
    claimed: "Freigegebene Menge",
    ordered: "Auftragsmenge",
    reason: "Freigabegrund",
    reserved: "Reserviert",
    delivered: "Geliefert",
    open: "Offene Menge",
    shortage: "Fehlbestand",
    unknown: "Nicht verfügbar",
    note: "Lieferscheine",
    return: "Retoure",
    combined: "Separate Korrektur ausdrücklich erlaubt",
  },
  en: {
    original: "Original order",
    replacement: "Replacement order",
    noCharge: "No-charge replacement",
    claimed: "Approved quantity",
    ordered: "Ordered quantity",
    reason: "Approval reason",
    reserved: "Reserved",
    delivered: "Delivered",
    open: "Open quantity",
    shortage: "Stock shortage",
    unknown: "Unavailable",
    note: "Delivery notes",
    return: "Return",
    combined: "Separate correction explicitly allowed",
  },
} as const;

export function CustomerReplacementList({
  approvals,
  locale,
  salesRecordHref,
  returnHref,
  currentOrderId,
}: {
  approvals: readonly CustomerReplacement[];
  locale: Locale;
  salesRecordHref: string;
  returnHref?: (id: string) => string;
  currentOrderId?: string;
}) {
  const copy = labels[locale];
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const units = (quantity: string | number, code: string | null | undefined) =>
    [format.format(Number(quantity)), code].filter(Boolean).join(" ");
  const salesHref = (kind: "order" | "delivery", id: string) =>
    `${salesRecordHref}?${new URLSearchParams({ kind, id })}`;
  function orderReference(id: string, value: string) {
    return currentOrderId === id ? (
      <strong className="[overflow-wrap:anywhere]">{value}</strong>
    ) : (
      <AppLink
        href={salesHref("order", id)}
        className="text-link inline-flex min-h-11 items-center [overflow-wrap:anywhere] sm:min-h-9"
      >
        {value}
      </AppLink>
    );
  }
  return (
    <ul className="m-0 list-none space-y-3 p-0">
      {approvals.map((approval) => {
        const { fulfillment } = approval;
        const quantities = [
          [copy.claimed, units(approval.quantity, approval.unitCode)],
          ...(fulfillment
            ? [
                ...(approval.unitCode !== fulfillment.unitCode ||
                approval.quantity !== Number(fulfillment.orderedQuantity)
                  ? [
                      [
                        copy.ordered,
                        units(
                          fulfillment.orderedQuantity,
                          fulfillment.unitCode,
                        ),
                      ],
                    ]
                  : []),
                [
                  copy.reserved,
                  units(fulfillment.reservedQuantity, fulfillment.unitCode),
                ],
                [
                  copy.delivered,
                  units(fulfillment.deliveredQuantity, fulfillment.unitCode),
                ],
                [
                  copy.open,
                  units(fulfillment.openQuantity, fulfillment.unitCode),
                ],
              ]
            : []),
        ];
        return (
          <li
            key={approval.id}
            className="surface-panel work-stack min-w-0 p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{copy.noCharge}</Badge>
              {approval.resolution === "replacement_and_correction" && (
                <Badge>{copy.combined}</Badge>
              )}
            </div>
            <dl className="record-detail min-w-0">
              <div>
                <dt>{copy.original}</dt>
                <dd>
                  {orderReference(
                    approval.originalOrderId,
                    approval.originalOrderReference,
                  )}
                </dd>
              </div>
              <div>
                <dt>{copy.replacement}</dt>
                <dd>
                  {fulfillment
                    ? orderReference(
                        approval.replacementOrderId,
                        fulfillment.orderReference,
                      )
                    : copy.unknown}
                </dd>
              </div>
              {returnHref && approval.returnReference && (
                <div>
                  <dt>{copy.return}</dt>
                  <dd>
                    <AppLink
                      href={returnHref(approval.returnCaseId)}
                      className="text-link inline-flex min-h-11 items-center [overflow-wrap:anywhere] sm:min-h-9"
                    >
                      {approval.returnReference}
                    </AppLink>
                  </dd>
                </div>
              )}
              {quantities.map(([label, amount]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{amount}</dd>
                </div>
              ))}
              <div>
                <dt>{copy.shortage}</dt>
                <dd>
                  {fulfillment?.shortageQuantity == null ? (
                    copy.unknown
                  ) : Number(fulfillment.shortageQuantity) > 0 ? (
                    <Badge tone="warning">
                      {units(
                        fulfillment.shortageQuantity,
                        fulfillment.unitCode,
                      )}
                    </Badge>
                  ) : (
                    units(fulfillment.shortageQuantity, fulfillment.unitCode)
                  )}
                </dd>
              </div>
              {approval.reason && (
                <div>
                  <dt>{copy.reason}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {approval.reason}
                  </dd>
                </div>
              )}
              {fulfillment && fulfillment.deliveries.length > 0 && (
                <div>
                  <dt>{copy.note}</dt>
                  <dd className="flex min-w-0 flex-wrap gap-x-3">
                    {fulfillment.deliveries.map(({ id, reference }) => (
                      <AppLink
                        key={id}
                        href={salesHref("delivery", id)}
                        className="text-link inline-flex min-h-11 items-center [overflow-wrap:anywhere] sm:min-h-9"
                      >
                        {reference}
                      </AppLink>
                    ))}
                  </dd>
                </div>
              )}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
