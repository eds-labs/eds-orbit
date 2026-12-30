"use client";

import { useState } from "react";
import type { z } from "zod";
import type { shipmentCostList } from "../../../../../packages/schemas/src/logistics-shipment-costs";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import styles from "./shipping-settings.module.css";

type Costs = z.infer<typeof shipmentCostList>;
type Ref = { id: string; name: string; code?: string };
type Localize = (de: string, en: string) => string;

function CostSummary({
  base,
  projectId,
  L,
}: {
  base: string;
  projectId: string;
  L: Localize;
}) {
  const [active, setActive] = useState(false);
  const [methodId, setMethod] = useState("");
  const [carrier, setCarrier] = useState("");
  const [channelId, setChannel] = useState("");
  const [orderId, setOrder] = useState("");
  const [page, setPage] = useState(1);
  const refs = {
    methods: useResource<{ items: Ref[] }>(
      active ? base + "/master/methods" : null,
    ),
    carriers: useResource<{ items: Ref[] }>(
      active ? base + "/master/carriers" : null,
    ),
    channels: useResource<{ items: Ref[] }>(
      active ? base + "/tariffs/rules/channels" : null,
    ),
  };
  const query = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries({
    methodId,
    carrier,
    channelId,
    orderId,
  })) {
    if (value) query.set(key, value);
  }
  const costs = useResource<Costs>(
    active ? base + "/costs?" + query.toString() : null,
  );
  const any = L("Alle", "All");
  const amount = (cost?: { amount: string; currency: string } | null) =>
    cost ? `${cost.amount} ${cost.currency}` : "—";

  return (
    <details
      className="panel work-stack"
      onToggle={(event) => setActive(event.currentTarget.open)}
    >
      <summary>{L("Interne Versandkosten", "Internal shipping costs")}</summary>
      {active && (
        <>
          <div className={`flex flex-wrap ${styles.filterGroup}`}>
            <label>
              {L("Versandart", "Shipping method")}
              <select
                className="input"
                value={methodId}
                onChange={(event) => {
                  setMethod(event.currentTarget.value);
                  setPage(1);
                }}
              >
                <option value="">{any}</option>
                {refs.methods.data?.items.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {L("Versanddienstleister", "Carrier")}
              <select
                className="input"
                value={carrier}
                onChange={(event) => {
                  setCarrier(event.currentTarget.value);
                  setPage(1);
                }}
              >
                <option value="">{any}</option>
                {refs.carriers.data?.items.map(({ id, code, name }) => (
                  <option key={id} value={code?.toLowerCase() ?? ""}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {!!refs.channels.data?.items.length && (
              <label>
                {L("Verkaufskanal", "Sales channel")}
                <select
                  className="input"
                  value={channelId}
                  onChange={(event) => {
                    setChannel(event.currentTarget.value);
                    setPage(1);
                  }}
                >
                  <option value="">{any}</option>
                  {refs.channels.data.items.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {orderId && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOrder("");
                  setPage(1);
                }}
              >
                {L("Auftragsfilter aufheben", "Clear order filter")}
              </Button>
            )}
          </div>
          {costs.loading && <Loading />}
          {costs.error && (
            <Alert kind="error">
              {L(
                "Kosten konnten nicht geladen werden.",
                "Could not load shipping costs.",
              )}
            </Alert>
          )}
          {costs.data?.customerFreight && (
            <p>
              {L(
                "Vereinbarte Kundenfracht brutto",
                "Agreed customer freight incl. tax",
              )}{" "}
              {costs.data.customerFreight.gross}{" "}
              {costs.data.customerFreight.currency}
            </p>
          )}
          {costs.data?.items.length ? (
            <div className="table-wrap">
              <table
                className="table-plain-head"
                aria-label={L("Kosten je Sendung", "Costs by shipment")}
              >
                <thead>
                  <tr>
                    <th scope="col">{L("Sendung", "Shipment")}</th>
                    <th scope="col">
                      {L("Kalkulierter Transport", "Estimated transport")}
                    </th>
                    <th scope="col">
                      {L("Tatsächlicher Transport", "Actual transport")}
                    </th>
                    <th scope="col">{L("Verpackung", "Packaging")}</th>
                    <th scope="col">{L("Abweichung", "Variance")}</th>
                    <th scope="col">{L("Auftrag", "Order")}</th>
                  </tr>
                </thead>
                <tbody>
                  {costs.data.items.map((row) => (
                    <tr key={row.shipmentId}>
                      <td>
                        <AppLink
                          href={`/p/${projectId}/logistics?view=shipments&shipment=${row.shipmentId}`}
                        >
                          {row.shipmentReference}
                        </AppLink>
                      </td>
                      <td>
                        {row.estimate?.total == null
                          ? "—"
                          : amount({
                              amount: row.estimate.total,
                              currency: row.estimate.currency,
                            })}
                      </td>
                      <td>{amount(row.actual)}</td>
                      <td>{amount(row.packaging)}</td>
                      <td>{amount(row.transportVariance)}</td>
                      <td>
                        {row.orderReferences.map(({ id, reference }) => (
                          <Button
                            key={id}
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setOrder(id);
                              setPage(1);
                            }}
                          >
                            {reference}
                          </Button>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            !costs.loading &&
            !costs.error && (
              <Empty
                title={L(
                  "Keine passenden Sendungen.",
                  "No matching shipments.",
                )}
              />
            )
          )}
          {(page > 1 || costs.data?.nextPage) && (
            <div className={`flex ${styles.paging}`}>
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!costs.data?.nextPage}
                onClick={() => setPage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
          )}
        </>
      )}
    </details>
  );
}

export function ShippingDashboard() {
  const { project, locale } = useWorkspace();
  const { owner } = useFinanceAccess();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const href = `/p/${project.id}/logistics`;
  return (
    <div className={`support-page work-stack ${styles.workspace}`}>
      <PageHead
        title={L("Versandübersicht", "Shipping dashboard")}
        description=""
      >
        <ErpPageStar />
      </PageHead>
      <div className={`flex flex-wrap ${styles.filterGroup}`}>
        <AppLink href={href + "?view=shipments"}>
          {L("Sendungen", "Shipments")}
        </AppLink>
        {owner && (
          <AppLink href={href + "?view=prices"}>
            {L("Versandkostenprofile", "Shipping cost profiles")}
          </AppLink>
        )}
      </div>
      {owner && (
        <CostSummary
          base={financePath(project.id) + "/shipping"}
          projectId={project.id}
          L={L}
        />
      )}
    </div>
  );
}
