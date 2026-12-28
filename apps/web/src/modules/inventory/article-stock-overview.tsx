import { Alert } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail } from "./api";
import styles from "./article-details.module.css";

export type StockScope = { warehouseId?: string; locationId?: string };

export function ArticleStockOverview({
  article,
  location,
  stockScope,
  locale,
}: {
  article: ArticleDetail;
  location: string;
  stockScope?: StockScope;
  locale: Locale;
}) {
  if (article.master.articleType === "bundle") return null;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const labels = [
    L("Physischer Bestand", "Physical stock"),
    L("Prüfbestand", "Inspection stock"),
    L("Gesperrt", "Blocked"),
    L("Reserviert", "Reserved"),
    L("Verfügbar", "Available"),
    L("Veröffentlichbar (lokal)", "Publishable (local)"),
  ];
  const structured = stockScope?.warehouseId || stockScope?.locationId;
  const projectScope = !location && !structured;
  const relevant = article.positions.filter(
    (position) =>
      (!location || position.location === location) &&
      (!stockScope?.warehouseId ||
        position.warehouseId === stockScope.warehouseId) &&
      (!stockScope?.locationId ||
        position.locationId === stockScope.locationId),
  );
  const values = relevant.reduce(
    (
      [physical, inspection, blocked, reserved, available, publishable],
      position,
    ) => [
      physical +
        (position.physicalOnHand ??
          position.onHand + (position.inspectionOnHand ?? 0)),
      inspection + (position.inspectionOnHand ?? 0),
      blocked + (position.blocked ?? 0),
      reserved + position.reserved,
      available + position.available,
      publishable + (position.publishable ?? position.available),
    ],
    [0, 0, 0, 0, 0, 0],
  );
  if (projectScope && typeof article.inTransit === "number") {
    values[0] = article.projectPhysicalOnHand ?? values[0] + article.inTransit;
    labels.push(L("In Umlagerung", "In transit"));
    values.push(article.inTransit);
  }
  const bound = relevant.reduce((total, position) => total + (position.channelBound ?? 0), 0);
  if (bound > 0) {
    labels.push(L("Für Verkaufskanäle gebunden", "Bound to sales channels"));
    values.push(bound);
  }
  const countConflict = relevant.some(position => position.countConflict);
  const channelShortage = relevant.some(position => (position.channelBound ?? 0) > position.onHand - position.reserved - (position.blocked ?? 0));
  const formatter = new Intl.NumberFormat(locale);
  return (
    <>
      <div>
        <h3>
          {location
            ? L(
                `Bestandsübersicht für ${location}`,
                `Stock overview for ${location}`,
              )
            : structured
              ? L(
                  "Bestandsübersicht für die Lagerauswahl",
                  "Stock overview for the warehouse selection",
                )
              : L(
                  "Bestandsübersicht über alle Lagerorte",
                  "Stock overview across all locations",
                )}
        </h3>
        {relevant.length === 0 && (
          <p>
            {L(
              "Für diese Ansicht gibt es keine Lagerposition.",
              "There is no stock position in this view.",
            )}
          </p>
        )}
      </div>
      {countConflict && <Alert kind="warning">{L(
        "Ein offener Inventurbefund sperrt neue Reservierungen. Prüfe die betroffene Position in der Inventur.",
        "An unresolved stock count blocks new reservations. Review the affected position in stock counts.",
      )}</Alert>}
      {channelShortage && <Alert kind="warning">{L(
        "Der Bestand deckt die bestehenden Kanalbindungen nicht. Gleiche die betroffenen Zuteilungen ab.",
        "Current stock falls short of existing channel commitments. Reconcile the affected allocations.",
      )}</Alert>}
      <dl className={styles.quantities}>
        {labels.map((label, index) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {formatter.format(values[index])} {article.unit}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
