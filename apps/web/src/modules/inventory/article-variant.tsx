import Link from "next/link";
import { Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { Locale } from "@/lib/i18n";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import {
  articleVariantPath,
  variantGroupHref,
  type ArticleVariant,
} from "./variant-api";
import {
  VariantChildMasterPanel,
  type VariantChildDraftState,
} from "./variant-master-form";
import styles from "./variants.module.css";

export function ArticleVariantInfo({
  base,
  articleId,
  locale,
  editable,
  compact = false,
  onSaved,
  onDraftStateChange,
}: {
  base: string;
  articleId: string;
  locale: Locale;
  editable: boolean;
  compact?: boolean;
  onSaved?: () => void;
  onDraftStateChange?: (state: VariantChildDraftState) => void;
}) {
  const { project } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const loaded = useInventoryQuery<ArticleVariant>(
    articleVariantPath(base, articleId, locale),
  );
  if (loaded.error)
    return (
      <InventoryRequestError
        error={loaded.error}
        retry={loaded.refresh}
        locale={locale}
      />
    );
  if (!loaded.data)
    return <Loading label={L("Variante wird geladen …", "Loading variant…")} />;
  if (!loaded.data.variant)
    return (
      <p>
        {L(
          "Dieser Artikel gehört zu keiner Variantengruppe.",
          "This article belongs to no variant group.",
        )}
      </p>
    );
  const { group, child } = loaded.data.variant;
  return (
    <div className={styles.stack}>
      <div>
        <strong>{L("Variantengruppe", "Variant group")}</strong>{" "}
        <Link
          className={styles.link}
          href={variantGroupHref(project.id, group.id)}
        >
          {group.name}
        </Link>
        {!group.active && (
          <span className={styles.meta}> · {L("Archiviert", "Archived")}</span>
        )}
      </div>
      <p>{child.label}</p>
      {!compact && (
        <VariantChildMasterPanel
          base={base}
          articleId={articleId}
          locale={locale}
          editable={editable}
          onSaved={onSaved}
          onDraftStateChange={onDraftStateChange}
        />
      )}
    </div>
  );
}
