"use client";
import { useWorkspace } from "@/components/workspace-context";
import { Loading, Empty } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { ActionForm, formNumber as n } from "@/platform/ui/action-form";
import { useFinanceAccess } from "./access";
import styles from "@/platform/ui/operations.module.css";
type Item = {
  id: string;
  sku: string;
  variant: string;
  location: string;
  onHand: number;
  reserved: number;
};
export function InventoryView() {
  const { project, locale } = useWorkspace();
  const { write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/inventory`;
  const data = useResource<{ items: Item[] }>(base + "/items");
  const act = async (path: string, body: unknown) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const s = data.data;
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Warenwirtschaft", "Inventory")}
        description={L(
          "Artikel, Bestände und Bestandsbewegungen.",
          "Items, stock and stock movements.",
        )}
      />
      {write && (
        <details className="panel">
          <summary>{L("Artikel anlegen", "Create item")}</summary>
          <ActionForm
            title="item"
            submit={L("Artikel speichern", "Save item")}
            fields={[
              { name: "sku", label: "SKU" },
              {
                name: "variant",
                label: L("Bezeichnung / Variante", "Name / variant"),
              },
              {
                name: "unit",
                label: L("Einheit", "Unit"),
                value: L("Stück", "piece"),
              },
              { name: "location", label: L("Lagerort", "Location") },
            ]}
            onSubmit={(f, requestKey) => act("/items", Object.fromEntries(f))}
          />
        </details>
      )}
      <section className="panel work-stack">
        <h2>{L("Bestand", "Stock")}</h2>
        {!s.items.length && (
          <Empty title={L("Noch keine Artikel.", "No items yet.")} />
        )}
        {s.items.map((item) => (
          <article className="panel work-stack" key={item.id}>
            <h3>
              {item.sku} · {item.variant}
            </h3>
            <p>
              {item.location} · {L("Bestand", "On hand")}: {item.onHand} ·{" "}
              {L("Reserviert", "Reserved")}: {item.reserved} ·{" "}
              {L("Verfügbar", "Available")}: {item.onHand - item.reserved}
            </p>
            {write && (
              <ActionForm
                title={item.sku}
                submit={L("Lagerbewegung buchen", "Record stock movement")}
                fields={[
                  {
                    name: "kind",
                    label: L("Bewegung", "Movement"),
                    options: [
                      { value: "receipt", label: L("Wareneingang", "Receipt") },
                      { value: "return", label: L("Retoure", "Return") },
                      {
                        value: "withdrawal",
                        label: L("Entnahme", "Withdrawal"),
                      },
                      {
                        value: "adjustment",
                        label: L("Inventurkorrektur", "Count correction"),
                      },
                    ],
                  },
                  {
                    name: "delta",
                    label: L(
                      "Mengenänderung (Entnahme negativ)",
                      "Quantity change (negative for withdrawal)",
                    ),
                    type: "number",
                  },
                  { name: "reason", label: L("Begründung", "Reason") },
                ]}
                onSubmit={(f, requestKey) =>
                  act(`/items/${item.id}/movements`, {
                    ...Object.fromEntries(f),
                    delta: n(f, "delta"),
                    externalKey: requestKey,
                  })
                }
              />
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
