import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { formattedSalesDocumentAddress } from "../../../../../packages/schemas/src/sales-document-addresses";
import { DeliveryDetailsReadout, deliveryFields } from "./delivery-details";
import { DocumentAddressDetails } from "./document-address-fields";
import type { Localize } from "./offer-suggestions";
import styles from "./order-record-summary.module.css";

type OrderAddress = Pick<
  NonNullable<SalesRecord["draftAddress"]>,
  "postalCode" | "city" | "countryCode"
>;

function locality(address: OrderAddress) {
  return [
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.countryCode,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function OrderRecordSummary({
  record,
  paymentMethod,
  paymentTerm,
  L,
}: {
  record: SalesRecord;
  paymentMethod?: string;
  paymentTerm?: string;
  L: Localize;
}) {
  const billing = record.documentAddresses?.billing;
  const shipping = record.documentAddresses?.shipping;
  const draftAddress = billing ? undefined : record.draftAddress;
  const orderAddress = draftAddress && {
    ...draftAddress,
    houseNumber: draftAddress.houseNumber ?? null,
    extra: draftAddress.extra ?? null,
    region: draftAddress.region ?? null,
  };
  const hasDelivery = Boolean(record.deliveryDetails?.shippingMethod) || deliveryFields.some(
    ([key]) => record.deliveryDetails?.[key],
  );
  return (
    <section
      className={styles.summary}
      aria-label={L("Adressen und Konditionen", "Addresses and terms")}
      data-testid="sales-order-workspace-summary"
    >
      {(billing || shipping || orderAddress) && (
        <div className={styles.addresses}>
          <dl className={styles.addressSummary}>
            {orderAddress && (
              <div>
                <dt>{L("Auftragsanschrift", "Order address")}</dt>
                <dd>{locality(orderAddress)}</dd>
              </div>
            )}
            {billing && (
              <div>
                <dt>{L("Rechnungsanschrift", "Billing address")}</dt>
                <dd>{locality(billing)}</dd>
              </div>
            )}
            {shipping && (
              <div>
                <dt>{L("Lieferanschrift", "Shipping address")}</dt>
                <dd>{locality(shipping)}</dd>
              </div>
            )}
          </dl>
          <details className={styles.details}>
            <summary>{L("Vollständige Adressen", "Full addresses")}</summary>
            <div className={styles.detailBody}>
              {orderAddress && (
                <p className={styles.fullAddress}>
                  {formattedSalesDocumentAddress(orderAddress)}
                  {"\n"}
                  {orderAddress.countryCode}
                </p>
              )}
              <DocumentAddressDetails
                addresses={record.documentAddresses}
                L={L}
              />
            </div>
          </details>
        </div>
      )}
      {record.customerReferences && (
        <dl className={styles.values}>
          {record.customerReferences.yourReference && (
            <div>
              <dt>{L("Ihr Zeichen", "Your reference")}</dt>
              <dd>{record.customerReferences.yourReference}</dd>
            </div>
          )}
          {record.customerReferences.customerPurchaseOrderNumber && (
            <div>
              <dt>{L("Bestellnummer des Bestellers", "Customer purchase order number")}</dt>
              <dd>{record.customerReferences.customerPurchaseOrderNumber}</dd>
            </div>
          )}
        </dl>
      )}
      {(paymentMethod || paymentTerm || record.contentLanguage || hasDelivery) && (
        <div className={styles.terms}>
          {(paymentMethod || paymentTerm || record.contentLanguage) && (
            <dl className={styles.values}>
              {(paymentMethod || paymentTerm) && (
                <div>
                  <dt>{L("Zahlung", "Payment")}</dt>
                  <dd>{[paymentMethod, paymentTerm].filter(Boolean).join(" · ")}</dd>
                </div>
              )}
              {record.contentLanguage && (
                <div>
                  <dt>{L("Belegsprache", "Document language")}</dt>
                  <dd>{record.contentLanguage.toUpperCase()}</dd>
                </div>
              )}
            </dl>
          )}
          {hasDelivery && (
            <div className={styles.delivery}>
              <details className={styles.details}>
                <summary>{L("Lieferangaben", "Delivery details")}</summary>
                <div className={styles.detailBody}>
                  <DeliveryDetailsReadout
                    details={record.deliveryDetails}
                    L={L}
                  />
                </div>
              </details>
              {record.deliveryDetails?.deliveryTerms && (
                <p className={styles.termsSummary}>
                  {record.deliveryDetails.deliveryTerms}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function OrderDispatchNote({
  value,
  L,
}: {
  value: string;
  L: Localize;
}) {
  return (
    <details className={styles.quickNote}>
      <summary>
        {L("Interne Versandhinweise", "Internal dispatch instructions")}
      </summary>
      <p className={styles.fullAddress}>{value}</p>
    </details>
  );
}
