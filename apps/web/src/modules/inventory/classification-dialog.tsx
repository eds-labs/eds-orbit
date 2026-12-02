import { useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { normalizeErpTagName } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import {
  ERP_TAG_COLORS,
  saveClassification,
  type ClassificationKind,
  type ClassificationRecord,
  type ErpTagColor,
} from "./classification-api";
import { colorLabel, TagChip } from "./classification-chips";
import styles from "./classification.module.css";

export function ClassificationDialog({
  base,
  kind,
  locale,
  original,
  inline = false,
  onClose,
  onSaved,
}: {
  base: string;
  kind: ClassificationKind;
  locale: Locale;
  original?: ClassificationRecord;
  inline?: boolean;
  onClose: () => void;
  onSaved: (record: ClassificationRecord) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const group = kind === "item-groups";
  const id = useId();
  const [name, setName] = useState(original?.name ?? "");
  const [description, setDescription] = useState(original?.description ?? "");
  const [active, setActive] = useState(original?.active ?? true);
  const [number, setNumber] = useState(
    original && "groupNumber" in original ? original.groupNumber : "",
  );
  const [order, setOrder] = useState(
    original && "sortOrder" in original ? String(original.sortOrder) : "0",
  );
  const [color, setColor] = useState<ErpTagColor>(
    original && "color" in original ? original.color : "gray",
  );
  const mutation = useMutation();
  const title = group
    ? original
      ? L("Warengruppe bearbeiten", "Edit item group")
      : L("Warengruppe anlegen", "Create item group")
    : original
      ? L("Artikel-Tag bearbeiten", "Edit article tag")
      : L("Artikel-Tag anlegen", "Create article tag");
  const currentName = group ? name.trim() : normalizeErpTagName(name);
  const groupNumber = number.trim();
  const invalidOrder =
    order === "" ||
    !Number.isInteger(Number(order)) ||
    Number(order) < 0 ||
    Number(order) > 10_000;
  const valid =
    currentName.length > 0 &&
    currentName.length <= (group ? 160 : 60) &&
    (!group ||
      (!invalidOrder &&
        (!groupNumber
          ? !original
          : /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(groupNumber))));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!valid || mutation.pending) return;
    const saved = await mutation.run(async () => {
      try {
        return await saveClassification(
          base,
          kind,
          {
            name: currentName,
            active,
            description: description.trim() || null,
            ...(group
              ? {
                  ...(groupNumber ? { groupNumber } : {}),
                  sortOrder: Number(order),
                }
              : { color }),
          },
          original,
        );
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === "INVENTORY_ITEM_GROUP_NUMBER_CONFLICT")
            throw new Error(
              L(
                "Diese Warengruppennummer ist bereits vergeben.",
                "This item group number is already in use.",
              ),
            );
          if (error.code === "ERP_TAG_NAME_CONFLICT")
            throw new Error(
              L(
                "Dieser Tag-Name ist bereits vergeben.",
                "This tag name is already in use.",
              ),
            );
          if (
            error.code === "INVENTORY_ITEM_GROUP_VERSION_CONFLICT" ||
            error.code === "ERP_TAG_VERSION_CONFLICT"
          )
            throw new Error(
              L(
                "Der Eintrag wurde inzwischen geändert. Prüfe den aktuellen Eintrag, bevor du erneut bearbeitest.",
                "This entry changed while you were editing. Review the current entry before editing again.",
              ),
            );
        }
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return createPortal(
    <Modal title={title} onClose={() => !mutation.pending && onClose()}>
      <form className={styles.stack} onSubmit={(event) => void submit(event)}>
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>
            {group
              ? L("Warengruppenname", "Item group name")
              : L("Tag-Name", "Tag name")}
          </FieldLabel>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={group ? 160 : 60}
            required
          />
        </Field>
        {group ? (
          <div className={styles.grid}>
            <Field>
              <FieldLabel htmlFor={`${id}-number`}>
                {L("Warengruppennummer", "Item group number")}
              </FieldLabel>
              <Input
                id={`${id}-number`}
                value={number}
                placeholder={
                  original
                    ? undefined
                    : L("Automatische Vergabe", "Assign automatically")
                }
                onChange={(event) => setNumber(event.currentTarget.value)}
                maxLength={32}
                required={Boolean(original)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-order`}>
                {L("Sortierreihenfolge", "Sort order")}
              </FieldLabel>
              <Input
                id={`${id}-order`}
                type="number"
                min={0}
                max={10000}
                step={1}
                value={order}
                onChange={(event) => setOrder(event.currentTarget.value)}
                required
              />
            </Field>
          </div>
        ) : (
          <Field>
            <FieldLabel htmlFor={`${id}-color`}>
              {L("Farbe", "Color")}
            </FieldLabel>
            <select
              id={`${id}-color`}
              className="input"
              value={color}
              onChange={(event) => {
                const selected = ERP_TAG_COLORS.find(
                  (option) => option === event.currentTarget.value,
                );
                if (selected) setColor(selected);
              }}
            >
              {ERP_TAG_COLORS.map((item) => (
                <option key={item} value={item}>
                  {colorLabel(item, locale)}
                </option>
              ))}
            </select>
            <TagChip
              tag={{
                id,
                name: currentName || colorLabel(color, locale),
                color,
                active,
              }}
              locale={locale}
            />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-description`}>
            {L("Beschreibung", "Description")}
          </FieldLabel>
          <Textarea
            id={`${id}-description`}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            maxLength={4000}
            rows={3}
          />
        </Field>
        {!inline && (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.currentTarget.checked)}
            />
            {L("Aktiv", "Active")}
          </label>
        )}
        {original && !active && original.active && (
          <Alert kind="warning">
            {L(
              `${original.articleCount} zugeordnete Artikel behalten den inaktiven Eintrag. Neue Zuordnungen sind gesperrt.`,
              `${original.articleCount} assigned items keep the inactive entry. It cannot be newly assigned.`,
            )}
          </Alert>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={!valid || mutation.pending}>
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : original
                ? L("Speichern", "Save")
                : L("Anlegen", "Create")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}
