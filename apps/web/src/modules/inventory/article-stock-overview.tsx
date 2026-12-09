import type { Locale } from "@/lib/i18n";
import type { ArticleDetail } from "./api";
import styles from "./article-details.module.css";

export function ArticleStockOverview({ article, location, locale }: {
  article: ArticleDetail;
  location: string;
  locale: Locale;
}) {
  if (article.master.articleType === "bundle") return null;
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const labels = [L("Bestand", "On hand"), L("Reserviert", "Reserved"), L("Verfügbar", "Available")];
  const relevant = location
    ? article.positions.filter((position) => position.location === location)
    : article.positions;
  const values = relevant.reduce(
    ([onHand, reserved, available], position) => [
      onHand + position.onHand,
      reserved + position.reserved,
      available + position.available,
    ],
    [0, 0, 0],
  );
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
      <dl className={styles.quantities}>
        {labels.map((label, index) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{formatter.format(values[index])} {article.unit}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
