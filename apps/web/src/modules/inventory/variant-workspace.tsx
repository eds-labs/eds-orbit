"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { PageHead } from "@/platform/ui/collection";
import type { Locale } from "@/lib/i18n";
import { useInventoryAccess } from "./access";
import { inventoryPath, unitCatalogPath, type UnitCatalog } from "./api";
import { articleHref } from "./article-navigation";
import { MediaPanel } from "./media-panel";
import { InventoryRequestError } from "./inventory-request-error";
import { unitLabel } from "./unit-label";
import { useInventoryQuery } from "./use-inventory-query";
import {
  createVariantGroup,
  maxVariantAxes,
  updateVariantGroup,
  variantAxesPath,
  variantGroupDetailPath,
  variantGroupHref,
  variantGroupPath,
  type VariantAxis,
  type VariantGroup,
  type VariantGroupDetail,
} from "./variant-api";
import { variantErrorText } from "./variant-feedback";
import { VariantGenerator } from "./variant-generator";
import styles from "./variants.module.css";

type VariantWorkspaceProps = {
  projectId: string;
  locale: Locale;
  write: boolean;
};

function GroupStatus({ active, locale }: { active: boolean; locale: Locale }) {
  return (
    <Badge tone={active ? "success" : "neutral"}>
      {active
        ? locale === "de"
          ? "Aktiv"
          : "Active"
        : locale === "de"
          ? "Archiviert"
          : "Archived"}
    </Badge>
  );
}

export function VariantWorkspace() {
  const { project, identity, locale } = useWorkspace();
  const { write } = useInventoryAccess();
  const pathname = usePathname().replace(/\/$/, "");
  const root = variantGroupHref(project.id);
  const scope = [project.workspaceId, project.id, identity.user.id].join(":");
  const shared = { projectId: project.id, locale, write };
  if (pathname === root) return <VariantDirectory key={scope} {...shared} />;
  const recordId = pathname.startsWith(root + "/")
    ? pathname.slice(root.length + 1)
    : "";
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(recordId))
    return (
      <VariantGroupPage
        key={scope + ":" + recordId}
        {...shared}
        id={recordId.toLowerCase()}
      />
    );
  return (
    <div className="work-stack">
      <h1>
        {locale === "de"
          ? "Variantengruppe nicht verfügbar"
          : "Variant group unavailable"}
      </h1>
      <GroupBack projectId={project.id} locale={locale} />
    </div>
  );
}

function GroupBack({
  projectId,
  locale,
}: Pick<VariantWorkspaceProps, "projectId" | "locale">) {
  return (
    <div>
      <Button asChild size="sm" variant="outline">
        <Link href={variantGroupHref(projectId)}>
          <ArrowLeft size={16} aria-hidden="true" />
          {locale === "de"
            ? "Zu den Variantengruppen"
            : "Back to variant groups"}
        </Link>
      </Button>
    </div>
  );
}

function VariantDirectory({ projectId, locale, write }: VariantWorkspaceProps) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const router = useRouter();
  const base = inventoryPath(projectId);
  const loaded = useInventoryQuery<{ groups: VariantGroup[] }>(
    variantGroupPath(base),
  );
  const [creating, setCreating] = useState(false);
  return (
    <div className="work-stack">
      <PageHead
        title={L("Variantengruppen", "Variant groups")}
        description={L(
          "Verkaufsfähige Artikel nach gemeinsamen Merkmalen zusammenfassen.",
          "Group sellable articles by shared attributes.",
        )}
      >
        {write && (
          <Button
            type="button"
            disabled={!loaded.data || Boolean(loaded.error)}
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" size={16} />
            {L("Variantengruppe anlegen", "Create variant group")}
          </Button>
        )}
      </PageHead>
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      {loaded.loading && !loaded.data && (
        <Loading
          label={L(
            "Variantengruppen werden geladen …",
            "Loading variant groups…",
          )}
        />
      )}
      {loaded.data?.groups.length === 0 && (
        <Empty title={L("Keine Variantengruppen", "No variant groups")} />
      )}
      {Boolean(loaded.data?.groups.length) && (
        <section
          className={`panel ${styles.section}`}
          aria-label={L("Variantengruppen", "Variant groups")}
        >
          <ul className={styles.list}>
            {loaded.data?.groups.map((group) => (
              <li key={group.id} className={styles.row}>
                <div className={styles.identity}>
                  <Link
                    className={styles.link}
                    href={variantGroupHref(projectId, group.id)}
                  >
                    {group.name}
                  </Link>
                  <GroupStatus active={group.active} locale={locale} />
                </div>
                <p className={styles.meta}>
                  {group.code} ·{" "}
                  {L(
                    `${group.axisCount} Merkmale`,
                    `${group.axisCount} attributes`,
                  )}{" "}
                  ·{" "}
                  {L(
                    `${group.variantCount} Varianten`,
                    `${group.variantCount} variants`,
                  )}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {creating && (
        <GroupDialog
          base={base}
          locale={locale}
          onClose={() => setCreating(false)}
          onSaved={(detail) => {
            setCreating(false);
            router.push(variantGroupHref(projectId, detail.group.id));
          }}
        />
      )}
    </div>
  );
}

function VariantGroupPage({
  id,
  projectId,
  locale,
  write,
}: VariantWorkspaceProps & { id: string }) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const base = inventoryPath(projectId);
  const loaded = useInventoryQuery<VariantGroupDetail>(
    variantGroupDetailPath(base, id, locale),
  );
  const units = useInventoryQuery<UnitCatalog>(
    loaded.data ? unitCatalogPath(base) : null,
  );
  const [editing, setEditing] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const detail = loaded.data;
  if (!detail)
    return (
      <div className="work-stack">
        <GroupBack projectId={projectId} locale={locale} />
        {loaded.error ? (
          <InventoryRequestError
            error={loaded.error}
            retry={loaded.refresh}
            locale={locale}
          />
        ) : (
          <Loading
            label={L(
              "Variantengruppe wird geladen …",
              "Loading variant group…",
            )}
          />
        )}
      </div>
    );
  const { group, axes, variants } = detail;
  const unit = units.data?.items.find(
    ({ code }) => code === group.baseUnitCode,
  );
  return (
    <div className="work-stack">
      <GroupBack projectId={projectId} locale={locale} />
      <PageHead title={group.name} description={group.code}>
        <GroupStatus active={group.active} locale={locale} />
        {write && !loaded.error && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditing(true)}
          >
            {L("Gruppe bearbeiten", "Edit group")}
          </Button>
        )}
      </PageHead>
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      <section className={`panel ${styles.section} ${styles.stack}`}>
        <h2>{L("Merkmale der Gruppe", "Group attributes")}</h2>
        <p>
          {L("Basismengeneinheit", "Base unit")} ·{" "}
          {unit ? unitLabel(unit, locale) : group.baseUnitCode}
        </p>
        <ul className={styles.list}>
          {axes.map((axis) => (
            <li key={axis.id} className={styles.row}>
              <div className={styles.identity}>
                <strong>{axis.name}</strong>
                <GroupStatus active={axis.active} locale={locale} />
              </div>
              <p className={styles.meta}>
                {L(
                  `${axis.options.filter(({ active }) => active).length} aktive Optionen`,
                  `${axis.options.filter(({ active }) => active).length} active options`,
                )}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section className={`panel ${styles.section} ${styles.stack}`}>
        <h2>{L("Verkaufsfähige Varianten", "Sellable variants")}</h2>
        {variants.length === 0 ? (
          <p>
            {L(
              "Für diese Gruppe gibt es noch keine Artikel.",
              "This group has no articles yet.",
            )}
          </p>
        ) : (
          <ul
            className={styles.list}
            aria-label={L("Variantenartikel", "Variant articles")}
          >
            {variants.map((variant) => (
              <li key={variant.articleId} className={styles.row}>
                <Link
                  className={styles.link}
                  href={articleHref(projectId, variant.articleId)}
                >
                  {variant.name}
                </Link>
                <p>{variant.label}</p>
                <p className={styles.meta}>
                  {variant.sku}
                  {variant.ean ? ` · EAN / GTIN ${variant.ean}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <details className={`panel ${styles.section}`} onToggle={(event) => setMediaOpen(event.currentTarget.open)}>
        <summary>{L("Medien der Variantengruppe", "Variant group media")}</summary>
        {mediaOpen && <MediaPanel base={base} owner="variant-groups" id={group.id} locale={locale}
          view="media" write={write && group.active && !loaded.error} />}
      </details>
      {write && group.active && !loaded.error && (
        <VariantGenerator
          base={base}
          projectId={projectId}
          locale={locale}
          detail={detail}
          onApplied={loaded.refresh}
          onReload={loaded.refresh}
        />
      )}
      {editing && (
        <GroupDialog
          base={base}
          locale={locale}
          group={group}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            loaded.refresh(updated);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function GroupDialog({
  base,
  locale,
  group,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  group?: VariantGroup;
  onClose: () => void;
  onSaved: (detail: VariantGroupDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const editing = group !== undefined;
  const [name, setName] = useState(group?.name ?? "");
  const [code, setCode] = useState("");
  const [active, setActive] = useState(group?.active ?? true);
  const [pickedUnit, setPickedUnit] = useState<string | null>(null);
  const [axisIds, setAxisIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const axes = useInventoryQuery<{ axes: VariantAxis[] }>(
    editing ? null : variantAxesPath(base, locale),
  );
  const units = useInventoryQuery<UnitCatalog>(
    editing ? null : unitCatalogPath(base),
  );
  const activeAxes = axes.data?.axes.filter((axis) => axis.active) ?? [];
  const unitOptions = units.data?.items ?? [];
  const baseUnitCode =
    pickedUnit ??
    (unitOptions.some(({ code }) => code === "piece") ? "piece" : "");
  const canSave =
    name.trim() &&
    (group
      ? name.trim() !== group.name || active !== group.active
      : /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(code.trim()) &&
        axisIds.length > 0 &&
        unitOptions.some(({ code }) => code === baseUnitCode) &&
        axisIds.every((axisId) => activeAxes.some(({ id }) => id === axisId)));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canSave) return;
    setSaving(true);
    setError(null);
    try {
      const detail = group
        ? await updateVariantGroup(base, group.id, {
            version: group.version,
            name: name.trim(),
            active,
          })
        : await createVariantGroup(base, {
            code: code.trim(),
            name: name.trim(),
            baseUnitCode,
            axisIds,
          });
      onSaved(detail);
    } catch (reason) {
      setError(variantErrorText(reason, locale));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={
        editing
          ? L("Variantengruppe bearbeiten", "Edit variant group")
          : L("Variantengruppe anlegen", "Create variant group")
      }
      wide={!editing}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={(event) => void save(event)}>
        <Field>
          <FieldLabel htmlFor={id + "-name"}>{L("Name", "Name")}</FieldLabel>
          <Input
            id={id + "-name"}
            required
            maxLength={160}
            value={name}
            disabled={saving}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        {editing ? (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={active}
              disabled={saving}
              onChange={(event) => setActive(event.currentTarget.checked)}
            />
            {L("Gruppe aktiv", "Group active")}
          </label>
        ) : (
          <>
            <div className={styles.fields}>
              <Field>
                <FieldLabel htmlFor={id + "-code"}>
                  {L("Gruppencode", "Group code")}
                </FieldLabel>
                <Input
                  id={id + "-code"}
                  aria-describedby={id + "-code-help"}
                  required
                  maxLength={48}
                  pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,47}"
                  autoComplete="off"
                  value={code}
                  disabled={saving}
                  onChange={(event) => setCode(event.currentTarget.value)}
                />
                <p id={id + "-code-help"} className={styles.meta}>
                  {L(
                    "Buchstaben, Ziffern, Punkt, Unterstrich oder Bindestrich.",
                    "Letters, digits, dot, underscore or hyphen.",
                  )}
                </p>
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-unit"}>
                  {L("Basismengeneinheit", "Base unit")}
                </FieldLabel>
                <select
                  id={id + "-unit"}
                  className="input"
                  required
                  value={baseUnitCode}
                  disabled={saving || !units.data}
                  onChange={(event) => setPickedUnit(event.currentTarget.value)}
                >
                  <option value="">
                    {L("Einheit wählen", "Choose a unit")}
                  </option>
                  {unitOptions.map((unit) => (
                    <option key={unit.code} value={unit.code}>
                      {unitLabel(unit, locale)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {units.error && (
              <InventoryRequestError
                error={units.error}
                retry={units.refresh}
                locale={locale}
              />
            )}
            {axes.error && (
              <InventoryRequestError
                error={axes.error}
                retry={axes.refresh}
                locale={locale}
              />
            )}
            {axes.loading && !axes.data && (
              <Loading
                label={L(
                  "Variantenmerkmale werden geladen …",
                  "Loading variant attributes…",
                )}
              />
            )}
            {axes.data && (
              <fieldset className={styles.choices} disabled={saving}>
                <legend>{L("Variantenmerkmale", "Variant attributes")}</legend>
                {activeAxes.length === 0 ? (
                  <p>
                    {L(
                      "Aktiviere zuerst ein Einzelwahlmerkmal als Variantenachse.",
                      "Enable a single-choice attribute as a variant axis first.",
                    )}
                  </p>
                ) : (
                  <>
                    <p className={styles.meta}>
                      {L(
                        "Wähle ein bis fünf Merkmale. Die Auswahl ist für diese Gruppe fest.",
                        "Choose one to five attributes. These axes are fixed for the group.",
                      )}
                    </p>
                    {activeAxes.map((axis) => {
                      const checked = axisIds.includes(axis.id);
                      return (
                        <label className={styles.check} key={axis.id}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={
                              !checked && axisIds.length >= maxVariantAxes
                            }
                            onChange={(event) => {
                              const included = event.currentTarget.checked;
                              setAxisIds((current) =>
                                included
                                  ? [...current, axis.id]
                                  : current.filter(
                                      (value) => value !== axis.id,
                                    ),
                              );
                            }}
                          />
                          {axis.name}
                        </label>
                      );
                    })}
                  </>
                )}
              </fieldset>
            )}
          </>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={!canSave || saving}>
            {saving
              ? L("Wird gespeichert …", "Saving…")
              : editing
                ? L("Änderungen speichern", "Save changes")
                : L("Gruppe anlegen", "Create group")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
