import { X } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { ArticleTag } from "./api";
import type { ErpTagColor } from "./classification-api";
import styles from "./classification.module.css";

export function colorLabel(color: ErpTagColor, locale: Locale) {
  const de: Record<ErpTagColor, string> = {
    gray: "Grau",
    blue: "Blau",
    green: "Grün",
    yellow: "Gelb",
    orange: "Orange",
    red: "Rot",
    purple: "Violett",
    pink: "Pink",
  };
  return locale === "de" ? de[color] : color[0].toUpperCase() + color.slice(1);
}

export function TagColor({
  color,
  locale,
}: {
  color: ErpTagColor;
  locale: Locale;
}) {
  return (
    <span className={styles.chip}>
      <span className={styles.swatch} data-color={color} aria-hidden="true" />
      {colorLabel(color, locale)}
    </span>
  );
}

export function TagChip({ tag, locale }: { tag: ArticleTag; locale: Locale }) {
  return (
    <Badge>
      <span className={styles.chip}>
        <span
          className={styles.swatch}
          data-color={tag.color}
          aria-hidden="true"
        />
        <span>
          {tag.name}
          {!tag.active && (locale === "de" ? " · Inaktiv" : " · Inactive")}
        </span>
      </span>
    </Badge>
  );
}

export function TagChips({
  tags,
  locale,
  onRemove,
  disabled,
}: {
  tags: ArticleTag[];
  locale: Locale;
  onRemove?: (id: string) => void;
  disabled?: boolean;
}) {
  if (!tags.length) return <span>—</span>;
  return (
    <ul className={styles.chips}>
      {tags.map((tag) => (
        <li key={tag.id} className={styles.chip}>
          <TagChip tag={tag} locale={locale} />
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label={
                locale === "de" ? `${tag.name} entfernen` : `Remove ${tag.name}`
              }
              onClick={() => onRemove(tag.id)}
            >
              <X size={14} aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
