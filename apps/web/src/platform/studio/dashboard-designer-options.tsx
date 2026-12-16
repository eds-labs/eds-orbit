import { useId, useState } from "react";
import { Copy, Eye, HousePlus, Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Empty,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-context";
import type { Locale } from "@/lib/i18n";
import {
  BUSINESS_AREAS,
  PLATFORM_NAVIGATION,
  moduleDefinition,
} from "../../../../../packages/module-contracts/src/catalog";
import type {
  DashboardFilters,
  DashboardSection,
  DashboardWidgetConfig,
  DashboardWidgetDefinition,
  DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard";
import {
  DashboardSample,
  dashboardWidgetIcon,
} from "./dashboard-designer-preview";
import type { DashboardDesignerText } from "./dashboard-designer-text";
import styles from "./dashboard-designer.module.css";

export function DashboardSelect<T extends string | number>({
  label,
  value,
  options,
  optionLabel,
  emptyLabel,
  disabled,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: readonly T[];
  optionLabel?: (option: T) => string;
  emptyLabel?: string;
  disabled?: boolean;
  onChange: (value: T | undefined) => void;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        id={id}
        className="input"
        value={value === undefined ? "" : String(value)}
        disabled={disabled}
        onChange={(event) =>
          onChange(
            options.find((option) => String(option) === event.target.value),
          )
        }
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option value={option} key={option}>
            {optionLabel?.(option) ?? option}
          </option>
        ))}
      </select>
    </div>
  );
}

function DashboardResourceSelector({
  selector,
  value,
  disabled,
  locale,
  text,
  onChange,
}: {
  selector: NonNullable<DashboardWidgetDefinition["resourceSelector"]>;
  value?: string;
  disabled: boolean;
  locale: Locale;
  text: DashboardDesignerText;
  onChange: (value: string | undefined) => void;
}) {
  const { project } = useWorkspace();
  const path = project
    ? selector.path.replace("{projectId}", encodeURIComponent(project.id))
    : null;
  const resource = useResource<{ sites: { id: string; name: string }[] }>(path);
  const sites = resource.path === path ? (resource.data?.sites ?? []) : [];
  return (
    <>
      <DashboardSelect
        label={selector.label[locale]}
        value={value}
        options={sites.map(({ id }) => id)}
        optionLabel={(id) => sites.find((site) => site.id === id)?.name ?? id}
        emptyLabel={text.selectResource}
        disabled={disabled || resource.loading}
        onChange={onChange}
      />
      {resource.errorPath === path && resource.error && (
        <p role="alert">{text.resourceError}</p>
      )}
    </>
  );
}

function DashboardDateRange({
  value,
  disabled,
  text,
  onChange,
}: {
  value: Pick<DashboardFilters, "startDate" | "endDate">;
  disabled?: boolean;
  text: DashboardDesignerText;
  onChange: (key: "startDate" | "endDate", value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <div className={styles.twoFields}>
      {(["startDate", "endDate"] as const).map((key) => (
        <div className={styles.field} key={key}>
          <FieldLabel htmlFor={`${id}-${key}`}>{text[key]}</FieldLabel>
          <Input
            id={`${id}-${key}`}
            type="date"
            value={value[key] ?? ""}
            disabled={disabled}
            onChange={(event) => onChange(key, event.target.value || undefined)}
          />
        </div>
      ))}
    </div>
  );
}

export function DashboardLibrary({
  widgets,
  used,
  disabled,
  locale,
  text,
  onAdd,
}: {
  widgets: readonly DashboardWidgetDefinition[];
  used: ReadonlySet<string>;
  disabled: boolean;
  locale: Locale;
  text: DashboardDesignerText;
  onAdd: (definition: DashboardWidgetDefinition) => void;
}) {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<keyof typeof BUSINESS_AREAS>();
  const [category, setCategory] =
    useState<DashboardWidgetDefinition["category"]>();
  const [previewId, setPreviewId] = useState<string>();
  const libraryId = useId();
  const searchId = useId();
  const search = query.trim().toLocaleLowerCase(locale);
  const localize = (widget: DashboardWidgetDefinition) => widget.title[locale];
  const areaFor = (widget: DashboardWidgetDefinition) => {
    const area =
      moduleDefinition(widget.module)?.navigation.area ??
      PLATFORM_NAVIGATION[widget.routeKey]?.area;
    return area && area !== "top" ? area : "system";
  };
  const labelsFor = (widget: DashboardWidgetDefinition) =>
    moduleDefinition(widget.module)?.displayName[locale] ??
    BUSINESS_AREAS[areaFor(widget)][locale];
  const areas = [...new Set(widgets.map(areaFor))].sort((a, b) =>
    BUSINESS_AREAS[a][locale].localeCompare(BUSINESS_AREAS[b][locale], locale),
  );
  const categories = [
    ...new Set(widgets.map(({ category }) => category)),
  ].sort();
  const activeArea = area && areas.includes(area) ? area : undefined;
  const activeCategory =
    category && categories.includes(category) ? category : undefined;
  const preview = widgets.find(({ id }) => id === previewId);
  const visible = widgets
    .filter(
      (widget) =>
        (!activeArea || areaFor(widget) === activeArea) &&
        (!activeCategory || widget.category === activeCategory) &&
        [
          localize(widget),
          widget.description[locale],
          labelsFor(widget),
          widget.id,
        ].some((value) => value.toLocaleLowerCase(locale).includes(search)),
    )
    .sort((left, right) =>
      localize(left).localeCompare(localize(right), locale),
    );

  return (
    <section className={styles.panel} aria-labelledby={libraryId}>
      <h3 id={libraryId}>{text.library}</h3>
      <div className={styles.field}>
        <FieldLabel htmlFor={searchId}>{text.search}</FieldLabel>
        <Input
          id={searchId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className={styles.libraryFilters}>
        <DashboardSelect
          label={text.area}
          emptyLabel={text.allAreas}
          options={areas}
          value={activeArea}
          optionLabel={(value) => BUSINESS_AREAS[value][locale]}
          onChange={setArea}
        />
        <DashboardSelect
          label={text.type}
          emptyLabel={text.allTypes}
          options={categories}
          value={activeCategory}
          optionLabel={(value) => text.types[value]}
          onChange={setCategory}
        />
      </div>
      {visible.length === 0 && <Empty title={text.noWidgets} />}
      {categories.map((category) => {
        const entries = visible.filter(
          (widget) => widget.category === category,
        );
        if (!entries.length) return null;
        return (
          <section
            className={styles.libraryGroup}
            key={category}
            aria-label={text.types[category]}
          >
            <h4>{text.types[category]}</h4>
            <ul className={styles.libraryList}>
              {entries.map((widget) => {
                const Icon = dashboardWidgetIcon[widget.category];
                const title = localize(widget);
                const isUsed = used.has(widget.id);
                const isDeprecated = widget.status !== "active";
                return (
                  <li key={widget.id}>
                    <div className={styles.libraryTitle}>
                      <Icon aria-hidden="true" size={16} />
                      <strong>{title}</strong>
                    </div>
                    <p>{widget.description[locale]}</p>
                    <div className={styles.libraryMeta}>
                      <small>{labelsFor(widget)}</small>
                      {isUsed && <Badge>{text.used}</Badge>}
                      {isDeprecated && <Badge>{text.unavailable}</Badge>}
                    </div>
                    <div className={styles.libraryActions}>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`${text.preview} · ${title}`}
                        onClick={() => setPreviewId(widget.id)}
                      >
                        <Eye aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        aria-label={`${text.add} · ${title}`}
                        title={text.add}
                        disabled={
                          disabled ||
                          isDeprecated ||
                          (isUsed && !widget.repeatable)
                        }
                        onClick={() => onAdd(widget)}
                      >
                        <Plus aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {preview && (
        <Modal
          title={localize(preview)}
          onClose={() => setPreviewId(undefined)}
        >
          <div className={styles.sampleModal}>
            <p>{preview.description[locale]}</p>
            <Badge>{text.sample}</Badge>
            <DashboardSample definition={preview} text={text} />
          </div>
        </Modal>
      )}
    </section>
  );
}

export function DashboardProperties({
  definition,
  placement,
  section,
  sections,
  moveTargets,
  positionEnabled,
  sizeEnabled,
  configEnabled,
  selectionEnabled,
  full,
  duplicateEnabled,
  locale,
  text,
  onChange,
  onMove,
  onOffset,
  onDuplicate,
  onRemove,
  onPlaceGlobally,
}: {
  definition?: DashboardWidgetDefinition;
  placement?: DashboardWidgetInstance;
  section?: DashboardSection;
  sections: readonly DashboardSection[];
  moveTargets: readonly DashboardSection[];
  positionEnabled: boolean;
  sizeEnabled: boolean;
  configEnabled: boolean;
  selectionEnabled: boolean;
  full: boolean;
  duplicateEnabled: boolean;
  locale: Locale;
  text: DashboardDesignerText;
  onChange: (placement: DashboardWidgetInstance) => void;
  onMove: (section: string) => void;
  onOffset: (offset: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onPlaceGlobally?: (instance: DashboardWidgetInstance) => void | Promise<void>;
}) {
  const headingId = useId();
  const titleId = useId();
  const descriptionId = useId();
  const supportedFilters =
    !!definition && !!(definition.periods.length || definition.metrics.length);

  function changeConfig<K extends keyof DashboardWidgetConfig>(
    key: K,
    value: DashboardWidgetConfig[K] | undefined,
  ) {
    if (!placement) return;
    const config = { ...placement.config };
    if (value === undefined) delete config[key];
    else config[key] = value;
    if (key === "period" && value !== "custom") {
      delete config.startDate;
      delete config.endDate;
    }
    onChange({ ...placement, config });
  }

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h3 id={headingId}>{text.properties}</h3>
      {!placement || !section ? (
        <p>{text.pick}</p>
      ) : !definition ? (
        <p>{text.unavailable}</p>
      ) : (
        <>
          <strong>{definition.title[locale]}</strong>
          <div className={styles.field}>
            <FieldLabel htmlFor={titleId}>{text.title}</FieldLabel>
            <Input
              id={titleId}
              maxLength={120}
              placeholder={definition.title[locale]}
              value={placement.config.title ?? ""}
              readOnly={!configEnabled}
              onChange={(event) =>
                changeConfig("title", event.target.value || undefined)
              }
            />
          </div>
          <div className={styles.field}>
            <FieldLabel htmlFor={descriptionId}>{text.description}</FieldLabel>
            <Textarea
              id={descriptionId}
              maxLength={240}
              rows={2}
              placeholder={definition.description[locale]}
              value={placement.config.description ?? ""}
              readOnly={!configEnabled}
              onChange={(event) =>
                changeConfig("description", event.target.value || undefined)
              }
            />
          </div>
          <div className={styles.twoFields}>
            <DashboardSelect
              label={text.width}
              options={[
                ...new Set([...definition.widths, placement.width]),
              ].sort((a, b) => a - b)}
              value={placement.width}
              optionLabel={(value) => `${Math.round((value / 12) * 100)} %`}
              disabled={!sizeEnabled}
              onChange={(width) => width && onChange({ ...placement, width })}
            />
            <DashboardSelect
              label={text.height}
              options={definition.heights}
              value={placement.height}
              optionLabel={(value) => text[value]}
              disabled={!sizeEnabled || definition.heights.length < 2}
              onChange={(height) =>
                height && onChange({ ...placement, height })
              }
            />
          </div>
          {sections.length > 1 && (
            <DashboardSelect
              label={text.section}
              options={moveTargets.map(({ id }) => id)}
              value={section.id}
              optionLabel={(id) =>
                sections.find((entry) => entry.id === id)?.title ||
                text.defaultSection
              }
              disabled={!positionEnabled || moveTargets.length < 2}
              onChange={(id) => id && onMove(id)}
            />
          )}
          {definition.variants.length > 0 && (
            <DashboardSelect
              label={text.variant}
              emptyLabel={text.widgetDefault}
              options={definition.variants}
              value={placement.config.variant}
              optionLabel={(value) => text.variants[value]}
              disabled={!configEnabled}
              onChange={(value) => changeConfig("variant", value)}
            />
          )}
          {definition.resourceSelector && (
            <DashboardResourceSelector
              selector={definition.resourceSelector}
              value={placement.config.siteId}
              disabled={!configEnabled}
              locale={locale}
              text={text}
              onChange={(value) => changeConfig("siteId", value)}
            />
          )}
          {supportedFilters && (
            <>
              <DashboardSelect
                label={text.filterMode}
                options={["own", "dashboard"] as const}
                value={placement.config.filterMode ?? "dashboard"}
                optionLabel={(value) =>
                  text[value === "own" ? "own" : "shared"]
                }
                disabled={!configEnabled}
                onChange={(value) => changeConfig("filterMode", value)}
              />
              {definition.periods.length > 0 && (
                <DashboardSelect
                  label={text.period}
                  emptyLabel={text.widgetDefault}
                  options={definition.periods}
                  value={placement.config.period}
                  optionLabel={(value) => text.periods[value]}
                  disabled={
                    !configEnabled || placement.config.filterMode !== "own"
                  }
                  onChange={(value) => changeConfig("period", value)}
                />
              )}
              {placement.config.period === "custom" && (
                <DashboardDateRange
                  value={placement.config}
                  disabled={
                    !configEnabled || placement.config.filterMode !== "own"
                  }
                  text={text}
                  onChange={changeConfig}
                />
              )}
              {definition.metrics.length > 0 && (
                <DashboardSelect
                  label={text.metric}
                  emptyLabel={text.widgetDefault}
                  options={definition.metrics}
                  value={placement.config.metric}
                  optionLabel={(value) => text.metrics[value]}
                  disabled={
                    !configEnabled || placement.config.filterMode !== "own"
                  }
                  onChange={(value) => changeConfig("metric", value)}
                />
              )}
            </>
          )}
          {definition.refreshIntervals.length > 0 && (
            <DashboardSelect
              label={text.refresh}
              emptyLabel={text.widgetDefault}
              options={definition.refreshIntervals}
              value={placement.config.refreshSeconds}
              optionLabel={(seconds) =>
                seconds === 0
                  ? text.onRequest
                  : seconds < 60
                    ? `${seconds} ${text.seconds}`
                    : `${seconds / 60} ${text.minutes}`
              }
              disabled={!configEnabled}
              onChange={(value) => changeConfig("refreshSeconds", value)}
            />
          )}
          {full && (
            <dl className={styles.technical}>
              <dt>{text.widgetId}</dt>
              <dd>{definition.id}</dd>
              <dt>{text.module}</dt>
              <dd>{definition.module}</dd>
              <dt>{text.version}</dt>
              <dd>{definition.version}</dd>
              {definition.permission && (
                <>
                  <dt>{text.permission}</dt>
                  <dd>{definition.permission}</dd>
                </>
              )}
              {moduleDefinition(definition.module)?.licensable && (
                <>
                  <dt>{text.license}</dt>
                  <dd>
                    {moduleDefinition(definition.module)?.displayName[locale]}
                  </dd>
                </>
              )}
              {definition.routeKey && (
                <>
                  <dt>{text.target}</dt>
                  <dd>{definition.routeKey}</dd>
                </>
              )}
            </dl>
          )}
          {positionEnabled && (
            <div className={styles.actions}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={section.widgets[0]?.id === placement.id}
                onClick={() => onOffset(-1)}
              >
                {text.earlier}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={section.widgets.at(-1)?.id === placement.id}
                onClick={() => onOffset(1)}
              >
                {text.later}
              </Button>
            </div>
          )}
          {(selectionEnabled || onPlaceGlobally) && (
            <div className={styles.actions}>
              {selectionEnabled && definition.repeatable && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!duplicateEnabled}
                  onClick={onDuplicate}
                >
                  <Copy aria-hidden="true" />
                  {text.duplicate}
                </Button>
              )}
              {selectionEnabled && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onRemove}
                >
                  <Trash2 aria-hidden="true" />
                  {text.remove}
                </Button>
              )}
              {onPlaceGlobally && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void onPlaceGlobally(placement)}
                >
                  <HousePlus aria-hidden="true" />
                  {text.global}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function DashboardFilterOptions({
  widgets,
  filters,
  disabled,
  text,
  onChange,
}: {
  widgets: readonly DashboardWidgetDefinition[];
  filters: DashboardFilters;
  disabled?: boolean;
  text: DashboardDesignerText;
  onChange: (filters: DashboardFilters) => void;
}) {
  const periods = [
    ...new Set(widgets.flatMap((widget) => widget.periods)),
  ].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  const metrics = [...new Set(widgets.flatMap((widget) => widget.metrics))];
  if (!periods.length && !metrics.length) return null;
  function changeFilter<K extends keyof DashboardFilters>(
    name: K,
    value: DashboardFilters[K] | undefined,
  ) {
    const next = { ...filters };
    if (value === undefined) delete next[name];
    else next[name] = value;
    if (name === "period" && value !== "custom") {
      delete next.startDate;
      delete next.endDate;
    }
    onChange(next);
  }
  return (
    <fieldset className={styles.filterOptions}>
      <legend>{text.dashboardFilters}</legend>
      <div className={styles.twoFields}>
        {periods.length > 0 && (
          <DashboardSelect
            label={text.period}
            emptyLabel={text.widgetDefault}
            options={periods}
            value={filters.period}
            optionLabel={(option) => text.periods[option]}
            disabled={disabled}
            onChange={(value) => changeFilter("period", value)}
          />
        )}
        {metrics.length > 0 && (
          <DashboardSelect
            label={text.metric}
            emptyLabel={text.widgetDefault}
            options={metrics}
            value={filters.metric}
            optionLabel={(option) => text.metrics[option]}
            disabled={disabled}
            onChange={(value) => changeFilter("metric", value)}
          />
        )}
      </div>
      {filters.period === "custom" && (
        <DashboardDateRange
          value={filters}
          disabled={disabled}
          text={text}
          onChange={changeFilter}
        />
      )}
      <p>{text.inherits}</p>
    </fieldset>
  );
}
