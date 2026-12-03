import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Plus, Search } from "lucide-react";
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
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  RelationKindView,
  RelationTarget,
  RelationView,
} from "../../../../../packages/schemas/src/inventory-relations.ts";
import { masterValueLabel } from "./article-master-api";
import { articleHref } from "./article-navigation";
import { InventoryRequestError } from "./inventory-request-error";
import { mediaBytes, mediaPath } from "./media-api";
import { useInventoryQuery } from "./use-inventory-query";
import { variantGroupHref } from "./variant-api";
import {
  inheritedKinds,
  isInheritedKind,
  relationConflict,
  relationKinds,
  relationPath,
  type RelationDraft,
} from "./relation-draft";
import styles from "./relation-panel.module.css";

const labels = {
  accessory: ["Zubehör", "Accessories"],
  spare_part: ["Ersatzteile", "Spare parts"],
  alternative: ["Alternativartikel", "Alternatives"],
  cross_sell: ["Cross-Selling", "Cross-selling"],
  up_sell: ["Up-Selling", "Up-selling"],
  compatible: ["Kompatibilität", "Compatibility"],
  successor: ["Nachfolge", "Successor"],
} satisfies Record<RelationKindView, [string, string]>;

const text = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;
const label = (kind: RelationKindView, locale: Locale) =>
  labels[kind][locale === "de" ? 0 : 1];
const pageSize = 15;

type PickerProps = {
  base: string;
  locale: Locale;
  projectId: string;
  contentLocale?: string;
  location: string;
  excluded: ReadonlySet<string>;
  onClose: () => void;
  onPick: (target: RelationTarget) => void;
};

function Pager({
  locale,
  page,
  total,
  onPage,
}: {
  locale: Locale;
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const L = text(locale);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div
      className={styles.actions}
      role="group"
      aria-label={L("Seitennavigation", "Pagination")}
    >
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <span className="field-hint" role="status">
        {L(
          `Seite ${page} von ${pages} · ${total} Treffer`,
          `Page ${page} of ${pages} · ${total} results`,
        )}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}

function TargetPicker({
  base,
  locale,
  projectId,
  contentLocale,
  location,
  excluded,
  onClose,
  onPick,
}: PickerProps) {
  const L = text(locale);
  const id = useId();
  const [input, setInput] = useState("");
  const [criteria, setCriteria] = useState({ q: "", page: 1 });
  const params = new URLSearchParams({
    q: criteria.q,
    page: String(criteria.page),
    pageSize: String(pageSize),
  });
  if (contentLocale) params.set("locale", contentLocale);
  if (location) params.set("location", location);
  const results = useInventoryQuery<{ items: RelationTarget[]; total: number }>(
    `${base}/relation-targets?${params}`,
  );
  return (
    <Modal
      title={L("Zielartikel auswählen", "Choose related article")}
      onClose={onClose}
    >
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          setCriteria({ q: input.trim(), page: 1 });
        }}
      >
        <div className={styles.search}>
          <Field>
            <FieldLabel htmlFor={id}>
              {L("Zielartikel suchen", "Search for related articles")}
            </FieldLabel>
            <Input
              id={id}
              type="search"
              value={input}
              maxLength={160}
              onChange={(event) => setInput(event.currentTarget.value)}
            />
          </Field>
          <Button type="submit" variant="outline">
            <Search size={16} aria-hidden="true" />
            {L("Suchen", "Search")}
          </Button>
        </div>
        {results.error && (
          <InventoryRequestError
            error={results.error}
            locale={locale}
            retry={results.refresh}
          />
        )}
        {results.loading && !results.data && (
          <Loading label={L("Artikel werden geladen …", "Loading articles…")} />
        )}
        {results.data?.items.length === 0 && (
          <Empty title={L("Keine Artikel gefunden", "No articles found")} />
        )}
        {results.data && results.data.items.length > 0 && (
          <>
            <ul
              className={styles.list}
              aria-label={L("Gefundene Artikel", "Matching articles")}
            >
              {results.data.items.map((row) => {
                const unavailable =
                  row.lifecycle === "archived" || excluded.has(row.id);
                return (
                  <li key={row.id} className={styles.row}>
                    <Target target={row} {...{ base, locale, projectId }} />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={unavailable}
                      onClick={() => onPick(row)}
                    >
                      {excluded.has(row.id)
                        ? L("Bereits gewählt", "Already selected")
                        : unavailable
                          ? L("Archiviert", "Archived")
                          : L("Auswählen", "Select")}
                      <span className="sr-only"> {row.sku}</span>
                    </Button>
                  </li>
                );
              })}
            </ul>
            <Pager
              locale={locale}
              total={results.data.total}
              page={criteria.page}
              onPage={(page) => setCriteria({ ...criteria, page })}
            />
          </>
        )}
      </form>
    </Modal>
  );
}

function Target({
  target,
  base,
  projectId,
  locale,
}: {
  target: RelationTarget;
  base: string;
  projectId: string;
  locale: Locale;
}) {
  const L = text(locale);
  const [missingImage, setMissingImage] = useState<string>();
  const image = target.mainImage;
  const thumbnail =
    image &&
    mediaBytes(
      mediaPath(base, "articles", target.id),
      image.assignmentId,
      image.versionId,
      "thumbnail",
    );
  return (
    <div className={styles.identity}>
      {thumbnail && thumbnail !== missingImage && (
        // eslint-disable-next-line @next/next/no-img-element -- Inventory mediates access to this authenticated thumbnail.
        <img
          className={styles.thumbnail}
          src={thumbnail}
          alt=""
          width={44}
          height={44}
          loading="lazy"
          onError={() => setMissingImage(thumbnail)}
        />
      )}
      <div>
        <Link className="text-link" href={articleHref(projectId, target.id)}>
          {target.name}
        </Link>
        <p>{target.sku}</p>
        {target.available !== null && (
          <p>
            {L("Verfügbar", "Available")} ·{" "}
            {new Intl.NumberFormat(locale).format(target.available)}{" "}
            {target.unit}
          </p>
        )}
      </div>
      <div className={styles.badges}>
        <Badge tone={target.lifecycle === "active" ? "success" : "neutral"}>
          {masterValueLabel(target.lifecycle, locale)}
        </Badge>
        {target.saleBlocked && (
          <Badge tone="warning">{L("Verkauf gesperrt", "Sales blocked")}</Badge>
        )}
      </div>
    </div>
  );
}

type Props = {
  base: string;
  id: string;
  owner?: "articles" | "variant-groups";
  projectId: string;
  locale: Locale;
  draft: RelationDraft;
  write: boolean;
  location?: string;
  locations?: string[];
  contentLocale?: string;
};

type OwnerRow = RelationView["own"][number];

export function RelationPanel({
  base,
  id,
  owner = "articles",
  projectId,
  locale,
  draft,
  write,
  location = "",
  locations = [],
  contentLocale,
}: Props) {
  const L = text(locale);
  const fieldId = useId();
  const group = owner === "variant-groups";
  const [kind, setKind] = useState<RelationKindView>(
    draft.local?.kind ?? "accessory",
  );
  const [incoming, setIncoming] = useState(false);
  const [locationOverride, setLocationOverride] = useState<string>();
  const stockLocation = locationOverride ?? location;
  const [input, setInput] = useState("");
  const [criteria, setCriteria] = useState({ q: "", page: 1 });
  const [editing, setEditing] = useState(draft.dirty);
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const direction =
    kind === "compatible"
      ? "compatibility"
      : incoming
        ? "incoming"
        : "outgoing";
  const params = new URLSearchParams({
    kind,
    direction,
    page: String(criteria.page),
    pageSize: String(pageSize),
  });
  if (criteria.q) params.set("q", criteria.q);
  if (stockLocation) params.set("location", stockLocation);
  if (contentLocale) params.set("locale", contentLocale);
  const view = useInventoryQuery<RelationView>(
    `${relationPath(base, owner, id)}?${params}`,
  );
  const current = view.data ?? view.last;
  const fields = draft.local ?? current;
  const own = fields?.own.filter((entry) => entry.kind === kind) ?? [];
  const templates =
    current?.templates.filter((entry) => entry.kind === kind && entry.active) ??
    [];
  const editableKind =
    kind === "successor" || (incoming && kind !== "compatible") ? null : kind;
  const stale = Boolean(
    draft.local &&
    view.fresh &&
    (draft.local.version !== view.fresh.version ||
      draft.local.groupVersion !== view.fresh.groupVersion),
  );
  const editable = write && !draft.saving && !stale && !view.error && current;
  const replace =
    isInheritedKind(kind) && Boolean(fields?.replaceKinds.includes(kind));
  const activeSection = Boolean(editing && editableKind && current && fields);

  function update(
    patch: Partial<Pick<RelationView, "own" | "replaceKinds" | "exclusions">>,
  ) {
    if (!editable || !editableKind) return;
    setSaved(false);
    draft.update(editable, editableKind, patch);
  }
  function updateRow(
    row: OwnerRow,
    patch: Partial<Pick<OwnerRow, "note" | "active">>,
  ) {
    if (!fields) return;
    update({
      own: fields.own.map((item) =>
        item.target.id === row.target.id && item.kind === row.kind
          ? { ...item, ...patch }
          : item,
      ),
    });
  }
  function move(row: OwnerRow, step: number) {
    if (!fields) return;
    const active = own.filter((entry) => entry.active);
    const neighbor =
      active[
        active.findIndex((entry) => entry.target.id === row.target.id) + step
      ];
    if (!neighbor) return;
    update({
      own: fields.own.map((item) =>
        item === row ? neighbor : item === neighbor ? row : item,
      ),
    });
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || !draft.dirty) return;
    if (await draft.save()) setSaved(true);
    view.refresh();
  }
  function selectKind(next: RelationKindView) {
    setKind(next);
    setIncoming(false);
    setCriteria((current) => ({ ...current, page: 1 }));
  }

  return (
    <section
      className={styles.stack}
      aria-label={
        group
          ? L("Gruppenempfehlungen", "Group recommendations")
          : L("Artikelbeziehungen", "Article relationships")
      }
    >
      {group && (
        <p className="field-hint">
          {L(
            "Gruppenempfehlungen gelten für bestehende und künftige Varianten, soweit diese sie erben.",
            "Group recommendations apply to existing and future variants that inherit them.",
          )}
        </p>
      )}
      <div className={styles.filters}>
        <Field>
          <FieldLabel htmlFor={fieldId + "-kind"}>
            {L("Beziehungstyp", "Relationship type")}
          </FieldLabel>
          <select
            className="input"
            id={fieldId + "-kind"}
            value={kind}
            onChange={(event) =>
              selectKind(event.currentTarget.value as RelationKindView)
            }
          >
            {(group
              ? inheritedKinds
              : [...relationKinds, "successor" as const]
            ).map((value) => (
              <option key={value} value={value}>
                {label(value, locale)}
              </option>
            ))}
          </select>
        </Field>
        {!group && kind !== "compatible" && (
          <Field>
            <FieldLabel htmlFor={fieldId + "-view"}>
              {L("Ansicht", "View")}
            </FieldLabel>
            <select
              className="input"
              id={fieldId + "-view"}
              value={direction}
              onChange={(event) => {
                setIncoming(event.currentTarget.value === "incoming");
                setCriteria((current) => ({ ...current, page: 1 }));
              }}
            >
              <option value="outgoing">{L("Ausgehend", "Outgoing")}</option>
              <option value="incoming">
                {L("Rückansicht", "Reverse view")}
              </option>
            </select>
          </Field>
        )}
        {locations.length > 0 && (
          <Field>
            <FieldLabel htmlFor={fieldId + "-stock"}>
              {L("Lagerort für Verfügbarkeit", "Stock location")}
            </FieldLabel>
            <select
              className="input"
              id={fieldId + "-stock"}
              value={stockLocation}
              onChange={(event) =>
                setLocationOverride(event.currentTarget.value)
              }
            >
              <option value="">
                {L("Ohne Lagerkontext", "No location selected")}
              </option>
              {locations.map((name) => (
                <option value={name} key={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {incoming && (
        <p className="field-hint">
          {L(
            "Bearbeite die Zuordnung am jeweiligen Quellartikel.",
            "Edit the relationship on its source article.",
          )}
        </p>
      )}
      {kind === "compatible" && (
        <p className="field-hint">
          {L(
            "Gepflegte Angabe zur Kompatibilität. Nicht aufgeführte Paare sind nicht beurteilt.",
            "Recorded compatibility. Unlisted pairs have not been assessed.",
          )}
        </p>
      )}
      {kind === "successor" && (
        <p className="field-hint">
          {L(
            "Nachfolger werden in den Freigaben des Quellartikels gepflegt.",
            "Manage successors in the source article's Permissions section.",
          )}
        </p>
      )}
      <form
        className={styles.search}
        onSubmit={(event) => {
          event.preventDefault();
          setCriteria({ q: input.trim(), page: 1 });
        }}
      >
        <Field>
          <FieldLabel htmlFor={fieldId + "-search"}>
            {L("Beziehungen durchsuchen", "Search relationships")}
          </FieldLabel>
          <Input
            id={fieldId + "-search"}
            type="search"
            maxLength={160}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
          />
        </Field>
        <Button type="submit" variant="outline">
          <Search size={16} aria-hidden="true" />
          {L("Suchen", "Search")}
        </Button>
      </form>
      {view.error && (
        <InventoryRequestError
          error={view.error}
          locale={locale}
          retry={() => view.refresh()}
        />
      )}
      {view.loading && !view.data && (
        <Loading
          label={L("Beziehungen werden geladen …", "Loading relationships…")}
        />
      )}
      {view.data?.total === 0 && (
        <Empty
          title={L("Keine wirksamen Beziehungen", "No effective relationships")}
        />
      )}
      {view.data && view.data.total > 0 && (
        <>
          <ul
            className={styles.list}
            aria-label={L("Wirksame Beziehungen", "Effective relationships")}
          >
            {view.data.items.map((item) => (
              <li
                key={`${item.id}:${item.target.id}:${item.origin}`}
                className={styles.row}
              >
                <div className={styles.stack}>
                  <Target
                    target={item.target}
                    {...{ base, locale, projectId }}
                  />
                  {item.note && <p className={styles.note}>{item.note}</p>}
                </div>
                <div className={styles.badges}>
                  {item.origin === "group" && item.sourceGroupId ? (
                    <Link
                      className="text-link"
                      href={variantGroupHref(projectId, item.sourceGroupId)}
                    >
                      {L("Gruppenempfehlung", "Group recommendation")}
                    </Link>
                  ) : (
                    <Badge tone="neutral">
                      {item.origin === "compatibility"
                        ? L("Für beide Artikel", "Applies to both articles")
                        : item.origin === "successor"
                          ? L("Nachfolge", "Successor")
                          : L("Eigener Eintrag", "Own relationship")}
                    </Badge>
                  )}
                  {incoming && (
                    <Badge tone="neutral">
                      {L("Rückansicht", "Reverse view")}
                    </Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pager
            locale={locale}
            total={view.data.total}
            page={view.data.page}
            onPage={(page) => setCriteria({ ...criteria, page })}
          />
        </>
      )}
      {current?.suppressedSelfKinds.some((value) => value === kind) && (
        <Alert kind="warning">
          {L(
            "Eine Gruppenempfehlung würde diesen Artikel mit sich selbst verknüpfen und wird unterdrückt.",
            "A group recommendation would link this article to itself and is suppressed.",
          )}
        </Alert>
      )}
      {write && editableKind && !editing && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!editable}
            onClick={() => setEditing(true)}
          >
            {L("Beziehungen bearbeiten", "Edit relationships")}
          </Button>
        </div>
      )}
      {activeSection && editableKind && current && fields && (
        <form className={styles.stack} onSubmit={(event) => void save(event)}>
          <h3>
            {L("Beziehungen bearbeiten", "Edit relationships")} ·{" "}
            {label(kind, locale)}
          </h3>
          {(stale || draft.local?.error) && (
            <Alert kind="warning">
              {stale ? relationConflict(locale) : draft.local?.error}
            </Alert>
          )}
          {saved && (
            <Alert kind="success">
              {L("Beziehungen gespeichert.", "Relationships saved.")}
            </Alert>
          )}
          {!group && current.groupId && isInheritedKind(kind) && (
            <Field>
              <FieldLabel htmlFor={fieldId + "-inherit"}>
                {L("Vererbung", "Inheritance")}
              </FieldLabel>
              <select
                className="input"
                id={fieldId + "-inherit"}
                value={replace ? "replace" : "inherit"}
                disabled={!editable}
                onChange={(event) => {
                  const wanted = event.currentTarget.value === "replace";
                  update({
                    replaceKinds: wanted
                      ? [...fields.replaceKinds, kind]
                      : fields.replaceKinds.filter((item) => item !== kind),
                  });
                }}
              >
                <option value="inherit">
                  {L("Erben und ergänzen", "Inherit and extend")}
                </option>
                <option value="replace">
                  {L("Individuell ersetzen", "Replace with own relationships")}
                </option>
              </select>
            </Field>
          )}
          {own.length > 0 && (
            <ul
              className={styles.list}
              aria-label={L("Eigene Beziehungen", "Own relationships")}
            >
              {own.map((row) => {
                const position = own
                  .filter((item) => item.active)
                  .findIndex(({ target }) => target.id === row.target.id);
                const mayReappear =
                  row.active &&
                  !replace &&
                  templates.some(({ target }) => row.target.id === target.id) &&
                  !fields.exclusions.some(
                    ({ kind, targetId }) =>
                      kind === row.kind && targetId === row.target.id,
                  );
                return (
                  <li key={row.target.id} className={styles.editRow}>
                    <div className={styles.row}>
                      <Target
                        target={row.target}
                        {...{ base, locale, projectId }}
                      />
                      <div className={styles.actions}>
                        {row.active && kind !== "compatible" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!editable || position <= 0}
                              onClick={() => move(row, -1)}
                              aria-label={`${L("Nach oben", "Move up")} · ${row.target.sku}`}
                            >
                              <ArrowUp size={16} aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={
                                !editable ||
                                position >=
                                  own.filter(({ active }) => active).length - 1
                              }
                              onClick={() => move(row, 1)}
                              aria-label={`${L("Nach unten", "Move down")} · ${row.target.sku}`}
                            >
                              <ArrowDown size={16} aria-hidden="true" />
                            </Button>
                          </>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!editable}
                          onClick={() =>
                            updateRow(row, { active: !row.active })
                          }
                        >
                          {row.active
                            ? L("Archivieren", "Archive")
                            : L("Wiederherstellen", "Restore")}
                          <span className="sr-only"> {row.target.sku}</span>
                        </Button>
                      </div>
                    </div>
                    {!row.active && (
                      <Badge tone="neutral">
                        {L("Zuordnung archiviert", "Archived relationship")}
                      </Badge>
                    )}
                    {mayReappear && (
                      <p className="field-hint">
                        {L(
                          "Beim Archivieren wird die Gruppenempfehlung wieder wirksam.",
                          "Archiving this link restores the inherited recommendation.",
                        )}
                      </p>
                    )}
                    <Field>
                      <FieldLabel
                        htmlFor={`${fieldId}-${kind}-${row.target.id}`}
                      >
                        {L("Interner Hinweis", "Internal note")} ·{" "}
                        {row.target.sku}
                      </FieldLabel>
                      <Textarea
                        id={`${fieldId}-${kind}-${row.target.id}`}
                        value={row.note ?? ""}
                        maxLength={800}
                        disabled={!editable || !row.active}
                        rows={2}
                        onChange={(event) =>
                          updateRow(row, {
                            note: event.currentTarget.value || null,
                          })
                        }
                      />
                    </Field>
                  </li>
                );
              })}
            </ul>
          )}
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable}
              onClick={() => setAdding(true)}
            >
              <Plus size={16} aria-hidden="true" />
              {L("Zielartikel hinzufügen", "Add related article")}
            </Button>
          </div>
          {isInheritedKind(kind) && templates.length > 0 && (
            <>
              <h4>
                {L(
                  "Empfehlungen der Variantengruppe",
                  "Variant group recommendations",
                )}
              </h4>
              <ul className={styles.list}>
                {templates
                  .filter(({ target }) => target.id !== id)
                  .map((row) => {
                    const excluded = fields.exclusions.some(
                      ({ kind: type, targetId }) =>
                        type === kind && targetId === row.target.id,
                    );
                    const ownEntry = own.some(
                      ({ target, active }) =>
                        active && target.id === row.target.id,
                    );
                    return (
                      <li key={row.id} className={styles.row}>
                        <div className={styles.stack}>
                          <Target
                            target={row.target}
                            {...{ base, locale, projectId }}
                          />
                          {replace ? (
                            <Badge tone="neutral">
                              {L(
                                "Individuell ersetzt",
                                "Replaced by own relationships",
                              )}
                            </Badge>
                          ) : excluded ? (
                            <Badge tone="warning">
                              {L("Ausgeschlossen", "Excluded")}
                            </Badge>
                          ) : ownEntry ? (
                            <Badge tone="neutral">
                              {L(
                                "Eigener Eintrag hat Vorrang",
                                "Own relationship takes precedence",
                              )}
                            </Badge>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!editable || replace}
                          onClick={() => {
                            const exclusions = fields.exclusions.filter(
                              ({ kind: type, targetId }) =>
                                type !== kind || targetId !== row.target.id,
                            );
                            update({
                              exclusions: excluded
                                ? exclusions
                                : [
                                    ...exclusions,
                                    { kind, targetId: row.target.id },
                                  ],
                            });
                          }}
                        >
                          {excluded
                            ? L(
                                "Ausschluss aufheben",
                                "Restore inherited recommendation",
                              )
                            : L(
                                "Gruppenempfehlung ausschließen",
                                "Exclude group recommendation",
                              )}
                          <span className="sr-only"> {row.target.sku}</span>
                        </Button>
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={!editable || !draft.dirty}>
              {draft.saving
                ? L("Wird gespeichert …", "Saving…")
                : L("Beziehungen speichern", "Save relationships")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={draft.saving}
              onClick={() => {
                draft.discard();
                setSaved(false);
                view.refresh();
                setEditing(false);
              }}
            >
              {draft.dirty
                ? L("Entwurf verwerfen", "Discard draft")
                : L("Bearbeitung schließen", "Close editor")}
            </Button>
          </div>
        </form>
      )}
      {adding && editableKind && fields && (
        <TargetPicker
          {...{ base, locale, projectId, contentLocale }}
          location={stockLocation}
          excluded={new Set([id, ...own.map(({ target }) => target.id)])}
          onClose={() => setAdding(false)}
          onPick={(target) => {
            update({
              own: [
                ...fields.own,
                {
                  id: target.id,
                  kind: editableKind,
                  active: true,
                  note: null,
                  target,
                },
              ],
            });
            setAdding(false);
          }}
        />
      )}
    </section>
  );
}
