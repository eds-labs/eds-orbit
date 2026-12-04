"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import { formText } from "@/platform/ui/action-form";
import {
  requestDirectFulfillment,
  type DirectFulfillmentSummary,
  type DirectSalesView,
} from "../../../../../packages/schemas/src/direct-fulfillment";
import type { Localize } from "./offer-suggestions";

const requestTitle = (L: Localize) =>
  L("Direktversand anfragen", "Request dropshipping");

function stateLabel(state: DirectFulfillmentSummary["state"], L: Localize) {
  return {
    requested: L("Beim Einkauf angefragt", "Requested from Purchasing"),
    released: L("Für den Lieferanten freigegeben", "Released for supplier"),
    dispatched: L("Vom Lieferanten versandt", "Dispatched by supplier"),
    cancelled: L("Direktversand storniert", "Dropshipping canceled"),
  }[state];
}

function trackingLabel(state: string, L: Localize) {
  switch (state) {
    case "in_transit":
      return L("Unterwegs", "In transit");
    case "out_for_delivery":
      return L("In Zustellung", "Out for delivery");
    case "delivered":
      return L("Zugestellt", "Delivered");
    default:
      return state;
  }
}

function requestError(error: ApiError, L: Localize) {
  switch (error.code) {
    case "PARTNER_BLOCKED":
      return L(
        "Der Geschäftspartner ist für neue Direktversandaufträge gesperrt.",
        "This business partner is blocked from starting direct fulfillment.",
      );
    case "ORDER_VERSION_CONFLICT":
      return L(
        "Der Auftrag wurde geändert. Lade die Auftragsübersicht neu und prüfe das Zielland.",
        "The order has changed. Reload the Sales overview and check the destination.",
      );
    case "ORDER_DIRECT_FULFILLMENT":
    case "RETRY_CONFLICT":
      return L(
        "Für diesen Auftrag liegt bereits eine Übergabe vor. Lade die Auftragsübersicht neu.",
        "A handoff already exists for this order. Reload the Sales overview.",
      );
    case "ORDER_DIRECT_DESTINATION_REQUIRED":
    case "SHIPMENT_DESTINATION_MISMATCH":
      return L(
        "Der Auftrag muss eine Lieferung im Land der Versandadresse vorsehen.",
        "The order must specify a delivery in the country of the shipping address.",
      );
    case "ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT":
      return L(
        "Direktversand ist nur für vollständig offene Aufträge mit einzeln beschaffbaren Artikeln verfügbar.",
        "Dropshipping requires a wholly outstanding order with individually purchasable items.",
      );
    case "MODULE_DISABLED":
    case "MODULE_DEPENDENCY_DISABLED":
    case "MODULE_ENTITLEMENT_REQUIRED":
    case "ORGANIZATION_MODULE_DISABLED":
      return L(
        "Direktversand ist in diesem Projekt nicht verfügbar.",
        "Dropshipping is unavailable in this project.",
      );
    default:
      return L(
        "Die Anfrage konnte nicht gespeichert werden. Prüfe Auftrag, Artikel und deine Berechtigungen.",
        "The request could not be saved. Check the order, items and your permissions.",
      );
  }
}

export function SalesDirectFulfillment({
  orderId,
  expectedVersion,
  country,
  claimed,
  canRequest,
  purchaseQueue,
  refreshOrder,
}: {
  orderId: string;
  expectedVersion: number;
  country: string | null;
  claimed: boolean;
  canRequest: boolean;
  purchaseQueue?: string;
  refreshOrder: () => void;
}) {
  const { project, locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const path = `/projects/${project.id}/fulfillment/dropshipping/sales/${orderId}`;
  const status = useResource<DirectSalesView>(claimed ? path : null);
  const [dialog, setDialog] = useState(false);
  if (!claimed && !canRequest) return null;
  const fulfillment = status.data?.fulfillment;
  const tracking = fulfillment?.tracking;
  return (
    <section
      className="work-stack"
      aria-label={L("Direktversand", "Dropshipping")}
    >
      {claimed ? (
        <>
          <h3>{L("Direktversand", "Dropshipping")}</h3>
          {status.loading && (
            <Loading
              label={L("Direktversand wird geladen …", "Loading dropshipping…")}
            />
          )}
          {status.error && (
            <Alert kind="error">
              {L(
                "Der Versandstatus konnte nicht geladen werden.",
                "The fulfillment status could not be loaded.",
              )}
            </Alert>
          )}
          {fulfillment && (
            <>
              <div aria-live="polite">
                <Badge
                  tone={
                    fulfillment.state === "dispatched" ? "success" : "neutral"
                  }
                >
                  {stateLabel(fulfillment.state, L)}
                </Badge>
              </div>
              {tracking && (
                <div className="work-stack">
                  <p className="work-task-title">
                    {L("Sendungsnummer", "Tracking number")} {tracking.number} ·{" "}
                    {tracking.carrier}
                  </p>
                  <p>
                    {trackingLabel(tracking.state, L)}
                    {tracking.lastEventAt && (
                      <>
                        {" · "}
                        <time dateTime={tracking.lastEventAt}>
                          {new Date(tracking.lastEventAt).toLocaleString(
                            locale,
                            {
                              dateStyle: "medium",
                              timeStyle: "short",
                              timeZone: project.timezone,
                            },
                          )}
                        </time>
                      </>
                    )}
                  </p>
                </div>
              )}
              {purchaseQueue && (
                <Link
                  className="text-link"
                  href={`${purchaseQueue}?fulfillment=${encodeURIComponent(fulfillment.id)}`}
                >
                  {L(
                    "Direktversand im Einkauf öffnen",
                    "Open dropshipping in Purchasing",
                  )}
                </Link>
              )}
            </>
          )}
          <div className="work-inline">
            <Button
              type="button"
              variant="outline"
              disabled={status.loading}
              onClick={refreshOrder}
            >
              {L("Versandstatus aktualisieren", "Refresh fulfillment status")}
            </Button>
          </div>
        </>
      ) : country ? (
        <div className="work-inline">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDialog(true)}
          >
            {requestTitle(L)}
          </Button>
        </div>
      ) : null}
      {dialog && country && (
        <DirectRequestDialog
          path={path}
          expectedVersion={expectedVersion}
          country={country}
          L={L}
          close={() => setDialog(false)}
          saved={() => {
            setDialog(false);
            refreshOrder();
          }}
        />
      )}
    </section>
  );
}

function DirectRequestDialog({
  path,
  expectedVersion,
  country,
  L,
  close,
  saved,
}: {
  path: string;
  expectedVersion: number;
  country: string;
  L: Localize;
  close: () => void;
  saved: () => void;
}) {
  type Request = ReturnType<typeof requestDirectFulfillment.parse>;
  const last = useRef<{ signature: string; body: Request } | null>(null);
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (!uncertain) {
      const form = new FormData(event.currentTarget);
      const address = {
        name: formText(form, "name").trim(),
        street: formText(form, "street").trim(),
        postalCode: formText(form, "postalCode").trim(),
        city: formText(form, "city").trim(),
        country,
      };
      const signature = JSON.stringify({ expectedVersion, address });
      if (last.current?.signature !== signature) {
        const parsed = requestDirectFulfillment.safeParse({
          requestId: crypto.randomUUID(),
          expectedVersion,
          address,
        });
        if (!parsed.success) {
          setError(
            L(
              "Prüfe die vollständige Versandadresse.",
              "Check the complete shipping address.",
            ),
          );
          return;
        }
        last.current = { signature, body: parsed.data };
      }
    }
    const body = last.current?.body;
    if (!body) return;
    sending.current = true;
    setPending(true);
    setError(null);
    try {
      await post<DirectSalesView>(path, body);
      saved();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status < 500) {
        setUncertain(false);
        setError(requestError(reason, L));
      } else {
        setUncertain(true);
        setError(
          L(
            "Für diese Anfrage kam keine Bestätigung zurück. Sende dieselbe Anfrage erneut, um ihren Status zu klären.",
            "No confirmation came back for this request. Retry the same request to resolve its status.",
          ),
        );
      }
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={requestTitle(L)}
      onClose={() => {
        if (!sending.current) close();
      }}
    >
      <form className="work-stack" onSubmit={submit}>
        <fieldset
          className="work-stack"
          style={{ minInlineSize: 0 }}
          disabled={pending || uncertain}
        >
          <legend>{L("Versandadresse", "Shipping address")}</legend>
          <label className="work-grow">
            {L("Empfänger", "Recipient")}
            <Input name="name" autoComplete="off" maxLength={250} required />
          </label>
          <label className="work-grow">
            {L("Straße und Hausnummer", "Street and house number")}
            <Input name="street" autoComplete="off" maxLength={250} required />
          </label>
          <label className="work-grow">
            {L("Postleitzahl", "Postal code")}
            <Input
              name="postalCode"
              autoComplete="off"
              maxLength={250}
              required
            />
          </label>
          <label className="work-grow">
            {L("Ort", "City")}
            <Input name="city" autoComplete="off" maxLength={250} required />
          </label>
          <label className="work-grow">
            {L("Bestimmungsland", "Destination country")}
            <Input name="country" value={country} readOnly />
          </label>
        </fieldset>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="work-inline">
          <Button type="submit" disabled={pending}>
            {uncertain
              ? L("Anfrage erneut senden", "Retry request")
              : L("An Einkauf übergeben", "Send to Purchasing")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
