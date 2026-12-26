import { useId, useMemo, useState, type FormEvent, type RefObject } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldHint,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { Disclosure } from "@/components/ui/disclosure";
import { FormActions } from "@/platform/ui/layout-patterns";
import { ApiError, useMutation } from "@/lib/api";
import {
  trimInventoryCode,
  isInventoryCode,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Locale } from "@/lib/i18n";
import {
  categoryImpactPath,
  categoryContentPath,
  createArticle,
  createCategory,
  duplicateCategory,
  patchCategory,
  type ArticleCategory,
  type ArticleDetail,
  type ArticleList,
  type CategoryImpact,
  type CategoryContentRecord,
  type CategoryRecord,
  type UnitCatalog,
} from "./api";
import { isArticleEan } from "./article-drafts";
import { articleMasterMessage, articleTypes, masterFieldLabel, masterValueLabel, type ArticleType } from "./article-master-api";
import {
  categoryParentOptions,
  type CategoryAction,
} from "./category-navigation";
import { categoryContentEdits } from "../../../../../packages/schemas/src/inventory-content.ts";
import { applyContentEdits, editContent, minimizeContentEdits, type ContentEdits } from "./content-draft";
import { contentErrorMessage, LocalizedContentFields } from "./localized-content";
import { MediaPanel } from "./media-panel";
import { InventoryRequestError } from "./inventory-request-error";
import { unitLabel } from "./unit-label";
import { useInventoryQuery } from "./use-inventory-query";
import categoryStyles from "./category-management.module.css";
import styles from "./inventory.module.css";

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function CreateArticleDialog({
  base,
  locale,
  locations,
  unitCatalog,
  purpose,
  onClose,
  onCreated,
}: {
  base: string;
  locale: Locale;
  locations: readonly string[];
  purpose?: "sales";
  unitCatalog: ReturnType<typeof useInventoryQuery<UnitCatalog>>;
  onClose: () => void;
  onCreated: (detail: ArticleDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const id = useId();
  const baseUnitChoices = unitCatalog.data?.items ?? [];
  const [articleType, setArticleType] = useState<ArticleType>("stock");
  const [activationRequested, setActivate] = useState(false);
  const [saved, setSaved] = useState(false);
  const selection = purpose === "sales";
  const activate = selection || activationRequested;
  const types = selection
    ? articleTypes.filter((type) => type !== "bundle")
    : articleTypes;
  const bundle = articleType === "bundle";
  const needsStockPosition = !bundle && articleType !== "service";
  const [baseUnit, setBaseUnit] = useState("piece");
  function close() {
    if (!mutation.pending) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saved) return;
    const form = new FormData(event.currentTarget);
    const sku = trimInventoryCode(String(form.get("sku") ?? ""));
    const name = field(form, "name");
    const baseUnitCode = bundle ? "piece" : field(form, "baseUnitCode");
    const ean = field(form, "ean");
    const location = field(form, "location");
    const created = await mutation.run(async () => {
      if (
        !isInventoryCode(sku) ||
        !name ||
        !baseUnitChoices.some(({ code }) => code === baseUnitCode)
      )
        throw new Error(
          L(
            "Gib Artikelnummer und Bezeichnung ein und wähle eine Basiseinheit.",
            "Enter a SKU and name, and choose a base unit.",
          ),
        );
      if (selection && needsStockPosition && !location)
        throw new Error(
          L(
            "Wähle einen Lagerort für die neue Verkaufsposition.",
            "Enter a location for the new sales position.",
          ),
        );
      if (!isArticleEan(ean))
        throw new Error(
          L(
            "Gib eine EAN/GTIN mit 8, 12, 13 oder 14 Ziffern und gültiger Prüfziffer ein.",
            "Enter an EAN/GTIN with 8, 12, 13 or 14 digits and a valid check digit.",
          ),
        );
      try {
        return await createArticle(base, {
          sku,
          name,
          baseUnitCode,
          ean: ean || null,
          master: {
            articleType,
            stockMode: bundle || articleType === "service" ? "none" : "tracked",
            ...(bundle && { purchasingEnabled: false }),
          },
          ...(activate && !bundle && { activate: true }),
          ...(activate && needsStockPosition && location && { location }),
        });
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.code === "STOCK_POSITION_CONFLICT"
        )
          throw new Error(
            L(
              "Für diese Artikelnummer existiert an diesem Lagerort bereits eine Bestandsposition.",
              "A stock position already exists for this SKU at this location.",
            ),
          );
        if (error instanceof ApiError) {
          if ([401, 403, 404].includes(error.status))
            throw new Error(
              L(
                "Du kannst in diesem Projekt keine Artikel anlegen.",
                "You cannot create items in this project.",
              ),
            );
          if (error.code.startsWith("ARTICLE_ACTIVATION_"))
            throw new Error(articleMasterMessage(error.code, locale));
          const messages: Record<string, string> = {
            INVENTORY_SKU_CONFLICT: L(
              "Diese Artikelnummer ist im Projekt bereits vergeben.",
              "This SKU is already assigned in this project.",
            ),
            INVENTORY_IDENTIFIER_CONFLICT: L(
              "Diese EAN/GTIN oder Artikelnummer ist im Projekt bereits als Kennung vergeben.",
              "This EAN/GTIN or SKU is already assigned as a code in this project.",
            ),
            INVENTORY_GTIN_INVALID: L(
              "Die EAN/GTIN hat keine gültige Prüfziffer.",
              "The EAN/GTIN has an invalid check digit.",
            ),
            INVENTORY_UNIT_INVALID: L(
              "Wähle eine vorhandene Basiseinheit aus dem Einheitenstamm.",
              "Choose an existing base unit from the unit catalog.",
            ),
          };
          if (messages[error.code]) throw new Error(messages[error.code]);
        }
        throw error;
      }
    });
    if (created) {
      if (selection) setSaved(true);
      onCreated(created);
    }
  }
  return (
    <Modal
      title={L("Artikel anlegen", "Create item")}
      description={
        selection
          ? L(
              "Der Artikel wird nach der Prüfung aktiviert. Für Lagerartikel wird am angegebenen Lagerort eine Bestandsposition mit Menge 0 angelegt.",
              "The item is activated after validation. A stock item gets a stock position with quantity 0 at the specified location.",
            )
          : undefined
      }
      onClose={close}
    >
      <form
        className={styles.dialogForm}
        onSubmit={(event) => void submit(event)}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${id}-sku`}>
              {L("Artikelnummer (SKU)", "SKU")}
            </FieldLabel>
            <Input
              required
              maxLength={320}
              id={`${id}-sku`}
              name="sku"
              autoComplete="off"
              autoFocus={selection}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>
              {L("Bezeichnung", "Name")}
            </FieldLabel>
            <Input required maxLength={500} id={`${id}-name`} name="name" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-unit`}>
              {L("Basiseinheit", "Base unit")}
            </FieldLabel>
            {unitCatalog.loading && !baseUnitChoices.length ? (
              <Loading
                label={L("Einheiten werden geladen …", "Loading units…")}
              />
            ) : unitCatalog.error ? (
              <InventoryRequestError
                error={unitCatalog.error}
                locale={locale}
                retry={unitCatalog.refresh}
              />
            ) : (
              <Select
                id={`${id}-unit`}
                name="baseUnitCode"
                required
                value={bundle ? "piece" : baseUnit}
                disabled={bundle || mutation.pending}
                onChange={(event) => setBaseUnit(event.currentTarget.value)}
              >
                <option value="">
                  {L("Basiseinheit auswählen", "Select a base unit")}
                </option>
                {baseUnitChoices.map((unit) => (
                  <option key={unit.code} value={unit.code}>
                    {unitLabel(unit, locale)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-ean`}>EAN/GTIN</FieldLabel>
            <Input
              id={`${id}-ean`}
              name="ean"
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-article-type"}>
              {masterFieldLabel("articleType", locale)}
            </FieldLabel>
            <Select
              id={id + "-article-type"}
              value={articleType}
              disabled={mutation.pending}
              onChange={(event) => {
                const type = event.currentTarget.value as ArticleType;
                setArticleType(type);
                if (type === "bundle") setActivate(false);
              }}
            >
              {types.map((choice) => (
                <option key={choice} value={choice}>
                  {masterValueLabel(choice, locale)}
                </option>
              ))}
            </Select>
          </Field>
          {!selection && (
            <Field className="field-check">
              <FieldLabel htmlFor={id + "-activate"}>
                {L(
                  "Nach Prüfung sofort aktivieren",
                  "Activate immediately after validation",
                )}
              </FieldLabel>
              <Checkbox
                id={id + "-activate"}
                checked={activate}
                disabled={bundle || mutation.pending}
                aria-describedby={id + "-activate-hint"}
                onChange={(event) => setActivate(event.currentTarget.checked)}
              />
              <FieldHint id={id + "-activate-hint"}>
                {bundle
                  ? L(
                      "Setartikel verwenden die Basiseinheit Stück. Aktiviere zuerst eine Stücklistenversion.",
                      "Bundle items use pieces as their base unit. Activate a bill of materials version first.",
                    )
                  : L(
                      "Ohne Aktivierung wird ein Entwurf angelegt.",
                      "The item starts as a draft unless activated here.",
                    )}
              </FieldHint>
            </Field>
          )}
          {(!selection || needsStockPosition) && (
            <Field>
              <FieldLabel htmlFor={`${id}-location`}>
                {selection && needsStockPosition
                  ? L("Lagerort", "Location")
                  : L("Lagerort (optional)", "Location (optional)")}
              </FieldLabel>
              <Input
                id={`${id}-location`}
                name="location"
                maxLength={160}
                list={`${id}-locations`}
                disabled={
                  !activate || !needsStockPosition || mutation.pending || saved
                }
                required={selection && needsStockPosition}
                aria-describedby={selection ? undefined : `${id}-location-hint`}
              />
              <datalist id={`${id}-locations`}>
                {locations.map((location) => (
                  <option key={location} value={location} />
                ))}
              </datalist>
              {!selection && (
                <p id={`${id}-location-hint`} className={styles.help}>
                  {L(
                    "Bei sofortiger Aktivierung legt ein Lagerort eine Bestandsposition mit Menge 0 an.",
                    "For immediate activation, entering a location creates a stock position with quantity 0.",
                  )}
                </p>
              )}
            </Field>
          )}
        </FieldGroup>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        {saved && (
          <Alert kind="warning">
            {L(
              "Der Artikel wurde angelegt. Seine Verkaufsposition ist zurzeit nicht verfügbar.",
              "The item was created. Its sales position is currently unavailable.",
            )}
          </Alert>
        )}
        <FormActions>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={close}
          >
            {saved ? L("Schließen", "Close") : L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="submit"
            loading={mutation.pending}
            disabled={
              saved ||
              !baseUnitChoices.length ||
              !!unitCatalog.error
            }
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : selection
                ? L("Artikel speichern und übernehmen", "Save and select item")
                : L("Artikel speichern", "Save item")}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}

type Localize = (de: string, en: string) => string;

function ImpactSummary({
  impact,
  L,
  locale,
}: {
  impact: CategoryImpact;
  L: Localize;
  locale: Locale;
}) {
  const format = (count: number) => new Intl.NumberFormat(locale).format(count);
  return (
    <Alert kind="warning">
      <div className={categoryStyles.impact}>
        <p>
          {L(
            "Neue Zuordnungen sind für diese Kategorie und ihre Unterkategorien gesperrt. Bestehende Zuordnungen und Hauptkategorien bleiben erhalten.",
            "New assignments are blocked for this category and its subcategories. Existing assignments and primary categories remain in place.",
          )}
        </p>
        <p>
          {L(
            `${format(impact.descendants.length)} Unterkategorien · ${format(impact.articleCount)} Artikel · ${format(impact.assignmentCount)} Zuordnungen · ${format(impact.primaryArticleCount)} Hauptkategorien`,
            `${format(impact.descendants.length)} subcategories · ${format(impact.articleCount)} articles · ${format(impact.assignmentCount)} assignments · ${format(impact.primaryArticleCount)} primary categories`,
          )}
        </p>
        {impact.descendants.length > 0 && (
          <details>
            <summary>
              {L("Betroffene Unterkategorien", "Affected subcategories")}
            </summary>
            <ul
              aria-label={L(
                "Betroffene Unterkategorien",
                "Affected subcategories",
              )}
            >
              {impact.descendants.map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ul>
          </details>
        )}
        {impact.articles.length > 0 && (
          <details>
            <summary>{L("Betroffene Artikel", "Affected articles")}</summary>
            <ul aria-label={L("Betroffene Artikel", "Affected articles")}>
              {impact.articles.map(({ id, name, sku }) => (
                <li key={id}>
                  {sku} · {name}
                </li>
              ))}
            </ul>
            {impact.articles.length < impact.articleCount && (
              <p>
                {L(
                  `Die ersten ${format(impact.articles.length)} von ${format(impact.articleCount)} Artikeln werden angezeigt.`,
                  `Showing the first ${format(impact.articles.length)} of ${format(impact.articleCount)} articles.`,
                )}
              </p>
            )}
          </details>
        )}
      </div>
    </Alert>
  );
}

export function CategoryDialog({
  base,
  locale,
  categories,
  category,
  initialParent,
  action,
  onClose,
  onSaved,
  returnFocus,
}: {
  base: string;
  locale: Locale;
  categories: ArticleCategory[];
  category: ArticleCategory | null;
  initialParent: string;
  action?: Exclude<CategoryAction, "attributes">;
  onClose: () => void;
  onSaved: (category: CategoryRecord) => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const id = useId();
  const mode = action ?? (category ? "edit" : "create");
  const existing = mode === "edit" || mode === "move";
  const duplicate = mode === "duplicate";
  const lifecycle = mode === "deactivate" || mode === "reactivate";
  const copySuffix = L(" (Kopie)", " (copy)");
  const [initial] = useState(() => ({
    name: existing
      ? (category?.name ?? "")
      : duplicate
        ? (category?.name ?? "").slice(0, 500 - copySuffix.length) + copySuffix
        : "",
    categoryNumber: existing ? (category?.categoryNumber ?? "") : "",
    parentId:
      existing || duplicate
        ? (category?.parentId ?? "")
        : mode === "child"
          ? (category?.id ?? "")
          : initialParent,
    sortOrder: String(existing || duplicate ? (category?.sortOrder ?? 0) : 0),
    active: existing || duplicate ? (category?.active ?? true) : true,
  }));
  const [values, setValues] = useState(initial);
  const [contentOpen, setContentOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [copyContent, setCopyContent] = useState(false);
  const [copyMedia, setCopyMedia] = useState(false);
  const [contentEdits, setContentEdits] = useState<ContentEdits>([]);
  const content = useInventoryQuery<CategoryContentRecord>(
    mode === "edit" && category && (contentOpen || contentEdits.length > 0) ? categoryContentPath(base, category.id) : null,
  );
  const [acceptedContent, setAcceptedContent] = useState<CategoryContentRecord>();
  const contentBase = acceptedContent ?? content.data;
  const [acceptedCategory, setAcceptedCategory] = useState(category);
  const [acceptedTree, setAcceptedTree] = useState<ArticleCategory[]>();
  const [conflict, setConflict] = useState(false);
  const currentCategories = useInventoryQuery<Pick<ArticleList, "categories">>(
    conflict ? `${base}/articles?pageSize=1` : null,
  );
  const latest = currentCategories.fresh?.categories.find(
    ({ id }) => id === category?.id,
  );
  const sourceCategories =
    currentCategories.fresh?.categories ?? acceptedTree ?? categories;
  const requestedParent = values.parentId !== initial.parentId;
  const parentId =
    requestedParent || !existing ? values.parentId : acceptedCategory?.parentId;
  const parent = sourceCategories.find(({ id }) => id === parentId);
  const parentOptions = useMemo(
    () =>
      categoryParentOptions(
        sourceCategories,
        existing ? (category?.id ?? null) : null,
        locale,
      ),
    [category?.id, existing, locale, sourceCategories],
  );
  const activeChanges = mode === "edit" && values.active !== initial.active;
  const effectiveActiveAfterEdit = activeChanges
    ? values.active
    : acceptedCategory?.active;
  const deactivatesExisting =
    !!acceptedCategory &&
    (mode === "deactivate" ||
      (existing &&
        ((acceptedCategory.active && !effectiveActiveAfterEdit) ||
          (acceptedCategory.effectiveActive &&
            requestedParent &&
            parent?.effectiveActive === false))));
  const impact = useInventoryQuery<CategoryImpact>(
    deactivatesExisting ? categoryImpactPath(base, acceptedCategory.id) : null,
  );
  const title = {
    create: L("Kategorie anlegen", "Create category"),
    child: L("Unterkategorie anlegen", "Create subcategory"),
    edit: L("Kategorie bearbeiten", "Edit category"),
    move: L("Kategorie verschieben", "Move category"),
    duplicate: L("Kategorie duplizieren", "Duplicate category"),
    deactivate: L("Kategorie deaktivieren", "Deactivate category"),
    reactivate: L("Kategorie reaktivieren", "Reactivate category"),
  }[mode];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict || (deactivatesExisting && !impact.fresh) || (contentEdits.length > 0 && !contentBase)) return;
    if (
      deactivatesExisting &&
      !new FormData(event.currentTarget).has("confirmImpact")
    )
      return;
    const name = values.name.trim();
    const number = values.categoryNumber.trim();
    const sortOrder = Number(values.sortOrder);
    const parentId = values.parentId || null;
    const active = values.active;
    const saved = await mutation.run(async () => {
      if (!lifecycle && (!name || name.length > 500))
        throw new Error(
          L("Gib einen Kategorienamen ein.", "Enter a category name."),
        );
      if (
        mode !== "move" &&
        !lifecycle &&
        ((number && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(number)) ||
          (mode === "edit" && !number))
      )
        throw new Error(
          L(
            "Gib eine Kategorienummer mit bis zu 32 Buchstaben (A–Z), Ziffern, Punkten, Unterstrichen oder Bindestrichen ein.",
            "Enter a category number with up to 32 letters (A–Z), digits, dots, underscores or hyphens.",
          ),
        );
      try {
        const input = {
          name,
          parentId,
          sortOrder,
          active,
          ...(number && { categoryNumber: number.toUpperCase() }),
        };
        const textChanges = minimizeContentEdits(contentEdits, contentBase?.content ?? []);
        const canonicalLanguage = contentBase?.contentLanguages.canonicalNameLanguage ?? contentBase?.contentLanguages.defaultLanguage;
        const canonical = textChanges.find((edit) => edit.locale === canonicalLanguage && edit.fields.name != null);
        const establishedTranslation = !contentBase?.contentLanguages.canonicalNameLanguage &&
          contentBase?.content.some((row) => row.locale === canonicalLanguage && row.fields.name != null);
        if (canonical && !establishedTranslation) canonical.fields.name = name;
        const validContent = categoryContentEdits.safeParse(textChanges);
        if (!validContent.success) throw new Error(contentErrorMessage("CONTENT_INVALID", locale));
        if ((existing || duplicate || lifecycle) && acceptedCategory) {
          const expectedVersion = acceptedCategory.version;
          if (duplicate)
            return await duplicateCategory(base, acceptedCategory.id, {
              version: expectedVersion,
              name,
              parentId,
              sortOrder,
              active,
              ...(copyContent && { copyContent: true }),
              ...(copyMedia && { copyMedia: true }),
            });
          if (lifecycle)
            return await patchCategory(base, acceptedCategory.id, {
              version: expectedVersion,
              active: mode === "reactivate",
            });
          const changes = {
            ...(mode === "edit" && name !== initial.name && { name }),
            ...(mode === "edit" &&
              number.toUpperCase() !== initial.categoryNumber && {
                categoryNumber: number.toUpperCase(),
              }),
            ...(activeChanges && { active }),
            ...(validContent.data.length && { content: validContent.data }),
            ...(requestedParent && { parentId }),
            ...(values.sortOrder !== initial.sortOrder && { sortOrder }),
          };
          if (!Object.keys(changes).length) return acceptedCategory;
          return await patchCategory(base, acceptedCategory.id, {
            version: expectedVersion,
            ...changes,
          });
        }
        return await createCategory(base, input);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.code === "CATEGORY_VERSION_CONFLICT") {
          setConflict(true);
          if (contentEdits.length) content.refresh();
          throw new Error(
            L(
              "Die Kategorie wurde inzwischen geändert. Deine Eingaben sind erhalten.",
              "The category changed while you were editing. Your input is still here.",
            ),
          );
        }
        if (error.code.startsWith("CONTENT_")) throw new Error(contentErrorMessage(error.code, locale));
        const messages: Record<string, string> = {
          CATEGORY_CYCLE: L(
            "Die gewählte übergeordnete Kategorie würde einen Zyklus erzeugen.",
            "The chosen parent category would create a cycle.",
          ),
          CATEGORY_NUMBER_CONFLICT: L(
            "Diese Kategorienummer ist im Projekt bereits vergeben.",
            "This category number is already assigned in the project.",
          ),
          CATEGORY_NUMBER_INVALID: L(
            "Prüfe die Eingabe im Feld Kategorienummer.",
            "Review the category number.",
          ),
          NOT_FOUND: L(
            "Die Kategorie oder ihre gewählte übergeordnete Kategorie ist nicht mehr verfügbar.",
            "The category or its chosen parent category is no longer available.",
          ),
        };
        if (messages[error.code]) throw new Error(messages[error.code]);
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      title={title}
      returnFocus={returnFocus}
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <form
        className={styles.dialogForm}
        onSubmit={(event) => void submit(event)}
      >
        {lifecycle ? (
          <p>
            <strong>{category?.name}</strong> · {category?.categoryNumber}
          </p>
        ) : (
          <FieldGroup>
            {mode !== "move" && (
              <Field>
                <FieldLabel htmlFor={`${id}-name`}>
                  {L("Kategoriename", "Category name")}
                </FieldLabel>
                <Input
                  required
                  id={`${id}-name`}
                  name="name"
                  maxLength={500}
                  value={values.name}
                  onChange={(event) =>
                    setValues({ ...values, name: event.target.value })
                  }
                />
              </Field>
            )}
            {mode !== "move" && !duplicate && (
              <Field>
                <FieldLabel htmlFor={`${id}-number`}>
                  {L("Kategorienummer", "Category number")}
                </FieldLabel>
                <Input
                  id={`${id}-number`}
                  name="categoryNumber"
                  maxLength={32}
                  required={mode === "edit"}
                  autoComplete="off"
                  aria-describedby={
                    mode === "edit" ? undefined : `${id}-number-hint`
                  }
                  value={values.categoryNumber}
                  onChange={(event) =>
                    setValues({ ...values, categoryNumber: event.target.value })
                  }
                />
                {mode !== "edit" && (
                  <p id={`${id}-number-hint`} className={styles.help}>
                    {L(
                      "Bei leerem Feld wird automatisch eine Kategorienummer vergeben.",
                      "Leave this blank to assign a category number automatically.",
                    )}
                  </p>
                )}
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-parent`}>
                {L("Übergeordnete Kategorie", "Parent category")}
              </FieldLabel>
              <Select
                id={`${id}-parent`}
                name="parentId"
                value={values.parentId}
                onChange={(event) =>
                  setValues({ ...values, parentId: event.target.value })
                }
              >
                <option value="">
                  {L("Keine (oberste Ebene)", "None (top level)")}
                </option>
                {values.parentId &&
                  !parentOptions.some(({ id }) => id === values.parentId) && (
                    <option value={values.parentId} disabled>
                      {L("Kategorie nicht verfügbar", "Category unavailable")}
                    </option>
                  )}
                {parentOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                    {!option.effectiveActive
                      ? ` · ${L("Inaktiv", "Inactive")}`
                      : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-order`}>
                {L("Reihenfolge", "Position in order")}
              </FieldLabel>
              <Input
                required
                type="number"
                id={`${id}-order`}
                name="sortOrder"
                min={0}
                max={10000}
                step={1}
                value={values.sortOrder}
                onChange={(event) =>
                  setValues({
                    ...values,
                    sortOrder: event.target.value,
                  })
                }
                aria-describedby={`${id}-order-hint`}
              />
              <p id={`${id}-order-hint`} className={styles.help}>
                {L(
                  "Kleinere Zahlen erscheinen innerhalb derselben Ebene zuerst.",
                  "Lower numbers appear first within the same level.",
                )}
              </p>
            </Field>
            {mode !== "move" && (
              <Field className="field-check">
                <FieldLabel htmlFor={id + "-active"}>{L("Aktiv", "Active")}</FieldLabel>
                <Checkbox id={id + "-active"}
                  checked={values.active}
                  onChange={(event) =>
                    setValues({ ...values, active: event.target.checked })
                  }
                />
              </Field>
            )}
            {duplicate && (
              <Field className="field-check">
                <FieldLabel htmlFor={id + "-copy-content"}>{L("Textübersetzungen und SEO-Angaben übernehmen", "Copy text translations and SEO fields")}</FieldLabel>
                <Checkbox id={id + "-copy-content"} checked={copyContent}
                  onChange={(event) => setCopyContent(event.currentTarget.checked)} />
              </Field>
            )}
            {duplicate && (
              <Field className="field-check">
                <FieldLabel htmlFor={id + "-copy-media"}>{L("Kategoriebilder als interne Zuordnungen übernehmen", "Copy category images as internal assignments")}</FieldLabel>
                <Checkbox id={id + "-copy-media"} checked={copyMedia}
                  onChange={(event) => setCopyMedia(event.currentTarget.checked)} />
              </Field>
            )}
            {duplicate && (
              <p className={styles.help}>
                {L(
                  "Die Kopie erhält eine neue Nummer und beginnt ohne Unterkategorien und Artikelzuordnungen. Lege bei Bedarf eigene URL-Slugs für die Kopie fest.",
                  "The copy receives a new number and starts without subcategories or article assignments. Set new URL slugs for the copy.",
                )}
              </p>
            )}
          </FieldGroup>
        )}
        {mode === "edit" && category && (
          <Disclosure
            title={L("Beschreibungen, Übersetzungen und SEO", "Descriptions, translations and SEO")}
            onToggle={(event) => setContentOpen(event.currentTarget.open)}
          >
            {(contentOpen || contentEdits.length > 0) && (
              content.error ? <InventoryRequestError error={content.error} locale={locale} retry={content.refresh} /> :
                contentBase ? (
                  <LocalizedContentFields base={base} entity="category" entityId={category.id}
                    id={`${id}-content`} locale={locale} languages={contentBase.contentLanguages}
                    name={values.name === initial.name ? (acceptedCategory?.name ?? values.name) : values.name}
                    setName={(name) => setValues((current) => ({ ...current, name }))}
                    rows={applyContentEdits(contentBase.content, contentEdits)} persistedRows={contentBase.content}
                    editable={!mutation.pending && !conflict} canonicalNameEditable={false}
                    onChange={(edit) => {
                      setAcceptedContent(contentBase);
                      setContentEdits((current) => minimizeContentEdits(editContent(current, edit), contentBase.content));
                    }} />
                ) : <Loading label={L("Kategorietexte werden geladen …", "Loading category text…")} />
            )}
          </Disclosure>
        )}
        {mode === "edit" && category && (
          <Disclosure
            title={L("Kategoriebilder", "Category images")}
            onToggle={(event) => setMediaOpen(event.currentTarget.open)}
          >
            {mediaOpen && <MediaPanel base={base} id={category.id} locale={locale} owner="categories"
              view="media" write={!mutation.pending && !conflict} />}
          </Disclosure>
        )}
        {mode !== "deactivate" &&
          (mode === "reactivate"
            ? categories.some(
                ({ id, effectiveActive }) =>
                  id === acceptedCategory?.parentId && !effectiveActive,
              )
            : values.active && parent?.effectiveActive === false) && (
            <Alert kind="warning">
              {L(
                "Die übergeordnete Kategorie ist inaktiv. Dadurch bleibt die Kategorie für neue Zuordnungen gesperrt.",
                "The parent category is inactive. This category remains unavailable for new assignments.",
              )}
            </Alert>
          )}
        {deactivatesExisting &&
          (impact.error ? (
            <InventoryRequestError
              error={impact.error}
              locale={locale}
              retry={impact.refresh}
            />
          ) : !impact.fresh ? (
            <Loading
              label={L(
                "Betroffene Zuordnungen werden geladen …",
                "Loading affected assignments…",
              )}
            />
          ) : (
            <>
              <ImpactSummary impact={impact.fresh} L={L} locale={locale} />
              <Field className="field-check">
                <FieldLabel htmlFor={id + "-impact"}>{L("Auswirkungen bestätigen", "Confirm impact")}</FieldLabel>
                <Checkbox id={id + "-impact"} name="confirmImpact" required />
              </Field>
            </>
          ))}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        {conflict &&
          (currentCategories.error ? (
            <InventoryRequestError
              error={currentCategories.error}
              locale={locale}
              retry={currentCategories.refresh}
            />
          ) : latest ? (
            <Alert kind="warning">
              <div className={categoryStyles.impact}>
                <p>{L("Aktuelle Werte", "Current values")}</p>
                <p>
                  {latest.categoryNumber} · {latest.name} ·{" "}
                  {L("Reihenfolge", "Position in order")} {latest.sortOrder} ·{" "}
                  {latest.active
                    ? L("Aktiv", "Active")
                    : L("Inaktiv", "Inactive")}
                </p>
                <p>
                  {L("Übergeordnete Kategorie", "Parent category")}:{" "}
                  {latest.parentId
                    ? sourceCategories.find(({ id }) => id === latest.parentId)
                        ?.name
                    : L("Keine", "None")}
                </p>
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={contentEdits.length > 0 && content.fresh?.version !== latest.version}
                    onClick={() => {
                      if (contentEdits.length && content.fresh) {
                        const current = content.fresh;
                        setAcceptedContent(current);
                        setContentEdits((edits) => minimizeContentEdits(edits, current.content));
                      }
                      setAcceptedCategory(latest);
                      setAcceptedTree(currentCategories.fresh?.categories);
                      setConflict(false);
                      mutation.clear();
                      if (deactivatesExisting) impact.refresh();
                    }}
                  >
                    {L(
                      "Neue Version übernehmen und Eingaben behalten",
                      "Use the new version and keep my input",
                    )}
                  </Button>
                </div>
              </div>
            </Alert>
          ) : currentCategories.loading ? (
            <Loading
              label={L(
                "Aktuelle Kategorie wird geladen …",
                "Loading current category…",
              )}
            />
          ) : (
            <Alert kind="error">
              {L(
                "Die Kategorie ist nicht mehr verfügbar.",
                "The category is no longer available.",
              )}
            </Alert>
          ))}
        <FormActions>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="submit"
            loading={mutation.pending}
            disabled={
              conflict ||
              (deactivatesExisting && !impact.fresh)
            }
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : mode === "create" || mode === "child" || mode === "edit"
                ? L("Kategorie speichern", "Save category")
                : title}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
