import { Disclosure } from "@/components/ui/disclosure";
import { ArticleGroupFilters } from "./article-group-filters";
import type { StudioTableFilterState } from "../../../../../packages/studio/src/table.ts";
import { useId, useState } from "react";
import type { Locale } from "@/lib/i18n";
import type { ArticleTag } from "./api";
import type { ListContext } from "./article-navigation";
import {
  ArticleTagPicker,
  ItemGroupPicker,
  ResolvedTagChip,
} from "./classification-fields";
import styles from "./classification.module.css";

type Filters = Pick<
  ListContext,
  "itemGroupId" | "tagIds" | "withoutItemGroup" | "withoutTags"
>;

export function ArticleClassificationFilter({
  base,
  locale,
  value,
  onChange,
  initiallyOpen,
  studioFilters,
}: {
  base: string;
  locale: Locale;
  value: Filters;
  initiallyOpen?: boolean;
  studioFilters?: readonly StudioTableFilterState[];
  onChange: (changes: Partial<Filters>) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const ids = value.tagIds ?? [];
  const [picked, setPicked] = useState<Record<string, ArticleTag>>({});
  const [open, setOpen] = useState(() =>
    initiallyOpen ?? Boolean(
      value.itemGroupId ||
      ids.length ||
      value.withoutItemGroup ||
      value.withoutTags,
    ),
  );
  return (
    <Disclosure
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      title={L("Warengruppen und Tags filtern", "Filter by item group and tags")}
    >
      {open && (
        <div className={styles.filter}>
          <ArticleGroupFilters filters={studioFilters} groupClassName={styles.filter} locale={locale}>
            <ItemGroupPicker key="itemGroupId"
              base={base}
              locale={locale}
              id={`${id}-group`}
              showInactive
              label={L("Nach Warengruppe filtern", "Filter by item group")}
              value={value.itemGroupId ?? null}
              onChange={(choice) =>
                onChange({ itemGroupId: choice?.id, withoutItemGroup: false })
              }
            />
            <label key="withoutItemGroup" className={styles.check}>
              <input
                type="checkbox"
                checked={Boolean(value.withoutItemGroup)}
                onChange={(event) =>
                  onChange({
                    withoutItemGroup: event.currentTarget.checked,
                    itemGroupId: undefined,
                  })
                }
              />
              {L("Ohne Warengruppe", "Without item group")}
            </label>
          <div key="tagIds" className={styles.stack}>
            <ArticleTagPicker
              base={base}
              locale={locale}
              id={`${id}-tags`}
              showInactive
              label={L("Nach Tags filtern", "Filter by tags")}
              selectedIds={ids}
              disabled={ids.length >= 100}
              onPick={(tag) => {
                setPicked((current) => ({ ...current, [tag.id]: tag }));
                onChange({ tagIds: [...ids, tag.id], withoutTags: false });
              }}
            />
            {ids.length > 0 && (
              <div className={styles.chips}>
                {ids.map((tagId) => (
                  <ResolvedTagChip
                    key={tagId}
                    base={base}
                    locale={locale}
                    id={tagId}
                    known={picked[tagId]}
                    onRemove={() =>
                      onChange({ tagIds: ids.filter((id) => id !== tagId) })
                    }
                  />
                ))}
              </div>
            )}
            {ids.length > 1 && (
              <span>
                {L(
                  "Alle ausgewählten Tags müssen vorhanden sein.",
                  "Items must have all selected tags.",
                )}
              </span>
            )}
          </div>
            <label key="withoutTags" className={styles.check}>
              <input
                type="checkbox"
                checked={Boolean(value.withoutTags)}
                onChange={(event) =>
                  onChange({
                    withoutTags: event.currentTarget.checked,
                    tagIds: undefined,
                  })
                }
              />
              {L("Ohne Tags", "Without tags")}
            </label>
          </ArticleGroupFilters>
        </div>
      )}
    </Disclosure>
  );
}
