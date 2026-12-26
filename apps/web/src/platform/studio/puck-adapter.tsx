"use client";

import { cloneElement, isValidElement } from "react";
import {
  createUsePuck,
  type Config,
  type CustomField,
  type DefaultRootRenderProps,
  type Fields,
} from "@puckeditor/core";
import { FieldHint, Input } from "@/components/ui/primitives";
import { Section } from "@/platform/ui/layout-patterns";
import type { Locale } from "@/lib/i18n";
import {
  studioFieldVisible,
  studioIcons,
  studioLayoutLimits,
  studioSpans,
  type StudioComponentDefinition,
  type StudioField,
  type StudioLayout,
  type StudioLayoutType,
  type StudioNodeKind,
  type StudioMode,
  type StudioSpan,
} from "../../../../../packages/studio/src/layout";
import type { StudioDetail } from "./api";
import {
  advancedKind,
  puckChildAllowed,
  puckChildrenSlot,
  puckDisplayTitle,
  puckType,
  type PuckTitle,
} from "./puck-layout-data";
import {
  checkboxField,
  choiceField,
  conditionField,
  Property,
  textField,
} from "./puck-properties";
import { StudioNodeIcon } from "./layout-navigation";
import { StudioFieldSample } from "./field-sample";
import grid from "./layout-grid.module.css";
import styles from "./studio.module.css";

export {
  fromPuckData,
  puckChildrenSlot,
  puckRootZone,
  toPuckData,
} from "./puck-layout-data";

const percentages: Record<StudioSpan, string> = {
  3: "25 %",
  4: "33 %",
  6: "50 %",
  8: "66 %",
  9: "75 %",
  12: "100 %",
};

function widthField(
  locale: Locale,
  spans: readonly StudioSpan[] = studioSpans,
) {
  return choiceField(
    locale === "de" ? "Breite" : "Width",
    spans.map((value) => ({ label: percentages[value], value })),
  );
}

function visibilityField(field: StudioField, locale: Locale) {
  const de = locale === "de";
  const modes = [
    { value: "always", label: de ? "Immer sichtbar" : "Always visible" },
    { value: "view", label: de ? "Nur beim Ansehen" : "View only" },
    { value: "edit", label: de ? "Nur beim Bearbeiten" : "Edit only" },
    { value: "create", label: de ? "Nur beim Anlegen" : "Create only" },
  ] as const;
  return choiceField(
    de ? "Sichtbarkeit" : "Visibility",
    modes.filter(
      ({ value }) =>
        value === "always" ||
        (field.modes.includes(value) &&
          field.requiredIn.every((required) => value === required)),
    ),
  );
}

const useTitlePuck = createUsePuck();

function titleField(
  viewKey: string | undefined,
  kind: StudioNodeKind,
  locale: Locale,
): CustomField<PuckTitle> {
  const label = locale === "de" ? "Titel" : "Title";
  return {
    type: "custom",
    label,
    render: function TitleControl({ value, onChange, readOnly }) {
      const id = useTitlePuck((store) => store.selectedItem?.props.id) ?? "";
      return (
        <Property label={label}>
          {(inputId) => (
            <Input
              id={inputId}
              value={puckDisplayTitle(viewKey, kind, id, value, locale) ?? ""}
              onChange={(event) => onChange({ text: event.target.value, source: "custom" })}
              maxLength={studioLayoutLimits.label}
              readOnly={readOnly}
            />
          )}
        </Property>
      );
    },
  };
}

export function studioPuckConfig(
  fields: StudioDetail["fields"],
  components: readonly StudioComponentDefinition[],
  locale: Locale,
  mode: StudioMode,
  presentation?: {
    viewKey?: string;
    definition: StudioDetail["definition"];
    version: StudioLayout["schemaVersion"];
    layoutType: StudioLayoutType | null;
  },
): Config {
  const de = locale === "de";
  const layoutType = presentation?.layoutType ?? null;
  const advanced = presentation?.version === 2;
  const available = !!presentation?.definition?.layoutTypes?.length;
  const entries = [
    ...fields.map((field) => puckType("field", field.id)),
    ...components
      .filter((component) => component.kind !== "field")
      .map((component) => puckType(component.kind)),
    ...(presentation?.definition?.complexComponents ?? []).map((component) =>
      puckType("registered", component.id),
    ),
  ];
  const rule = advanced
    ? conditionField(presentation?.definition?.conditionSources ?? [], locale)
    : null;
  const ruleProperty: Fields = rule ? { rule } : {};
  const config: Config = {
    root: {
      label: de ? "Formular" : "Form",
      fields: {},
      render: ({ children, puck }: DefaultRootRenderProps) => (
        <div className={`${grid.container} ${styles.canvas}`}>
          {puck.isEditing &&
          isValidElement<{ className?: string; allow?: string[] }>(children) ? (
            cloneElement(children, {
              className: grid.grid,
              ...(advanced
                ? {
                    allow: entries.filter((entry) =>
                      puckChildAllowed(null, entry, layoutType),
                    ),
                  }
                : {}),
            })
          ) : (
            <div className={grid.grid}>{children}</div>
          )}
        </div>
      ),
    },
    components: {},
  };
  for (const field of fields) {
    config.components[puckType("field", field.id)] = {
      label: field.label[locale],
      defaultProps: {
        span: field.defaultSpan,
        label: "",
        helpText: "",
        visibility: "always",
      },
      inline: true,
      permissions: { duplicate: false },
      fields: {
        span: widthField(locale, field.allowedSpans),
        label: textField(
          de ? "Feldbezeichnung" : "Field label",
          studioLayoutLimits.label,
        ),
        helpText: textField(
          de ? "Hilfetext" : "Help text",
          studioLayoutLimits.helpText,
          true,
        ),
        visibility: visibilityField(field, locale),
        ...ruleProperty,
      },
      render: ({ id, span, label, helpText, visibility, puck }) => {
        if (
          !puck.isEditing &&
          !studioFieldVisible(
            field,
            { id, kind: "field", fieldId: field.id, span, visibility },
            mode,
          )
        ) {
          return <></>;
        }
        const title = label?.trim() || field.label[locale];
        const description = helpText?.trim() || field.helpText?.[locale];
        return (
          <StudioFieldSample
            className={grid.item}
            span={span}
            ref={puck.dragRef}
            label={title}
            value={field.sample}
            control={field.control}
            required={field.requiredIn.includes(mode)}
            helpText={description}
          />
        );
      },
    };
  }
  for (const component of components) {
    if (
      component.kind === "field" ||
      component.kind === "registered" ||
      (!available && advancedKind(component.kind))
    )
      continue;
    const label = component.label[locale];
    const title = titleField(presentation?.viewKey, component.kind, locale);
    const displayTitle = (id: string, value: PuckTitle | undefined) =>
      puckDisplayTitle(presentation?.viewKey, component.kind, id, value, locale)?.trim();
    const componentTitle = {
      text: component.label.en,
      source: "component",
    } satisfies PuckTitle;
    const span = widthField(locale);
    const type = puckType(component.kind);
    const titledNavigator = [
      "navItem",
      "navHeading",
      "navGroup",
      "tab",
    ].includes(component.kind);
    const canDefault = component.kind === "navItem" || component.kind === "tab";
    const canDecorate =
      advanced &&
      ["group", "section", "row", "column", "collapse"].includes(
        component.kind,
      );
    const navigationFields: Fields = canDefault
      ? {
          icon: choiceField(
            de ? "Symbol" : "Icon",
            ["", ...studioIcons].map((value) => ({
              value,
              label: value || (de ? "Ohne Symbol" : "No icon"),
            })),
          ),
          isDefault: checkboxField(
            de ? "Standardauswahl" : "Default selection",
          ),
        }
      : {};
    if (component.container) {
      config.components[type] = {
        label,
        inline: true,
        permissions: {
          duplicate: false,
          ...(advanced ? { delete: false } : {}),
        },
        fields: {
          span,
          title,
          ...ruleProperty,
          ...navigationFields,
          ...(advanced
            ? {
                description: textField(
                  de ? "Beschreibung" : "Description",
                  studioLayoutLimits.helpText,
                  true,
                ),
              }
            : {}),
          ...(canDecorate
            ? {
                appearance: appearanceField(
                  locale,
                  component.kind === "collapse",
                ),
              }
            : {}),
          [puckChildrenSlot]: {
            type: "slot",
            ...(advanced
              ? {
                  allow: entries.filter((entry) =>
                    puckChildAllowed(type, entry, layoutType),
                  ),
                }
              : {}),
          },
        },
        defaultProps: {
          span: component.defaultSpan,
          title: titledNavigator ? componentTitle : { text: "" },
          [puckChildrenSlot]: [],
        },
        render: ({
          id,
          span,
          title,
          description,
          isDefault,
          icon,
          appearance,
          items: Slot,
          puck,
        }) => {
          const renderedTitle = displayTitle(id, title);
          const content = (
            <div className={grid.container}>
              <Slot
                className={grid.grid}
                minEmptyHeight={48}
                data-studio-grid="puck"
                data-gap={appearance?.gap}
                data-align={appearance?.align}
              />
            </div>
          );
          if (component.kind === "group") {
            return (
              <fieldset
                ref={puck.dragRef}
                className={`${grid.item} ${grid.group}`}
                data-span={span}
                data-tablet-span={appearance?.tabletSpan}
                data-mobile-span={appearance?.mobileSpan}
                data-border={appearance?.border === false ? "none" : undefined}
              >
                {(renderedTitle || puck.isEditing) && (
                  <legend>{renderedTitle || label}</legend>
                )}
                {description && <FieldHint>{description}</FieldHint>}
                {content}
              </fieldset>
            );
          }
          if (component.kind === "section") {
            return (
              <Section
                ref={puck.dragRef}
                as="h3"
                title={renderedTitle || (puck.isEditing ? label : undefined)}
                className={`${grid.item} ${grid.section}`}
                data-span={span}
                data-tablet-span={appearance?.tabletSpan}
                data-mobile-span={appearance?.mobileSpan}
                data-border={appearance?.border === false ? "none" : undefined}
              >
                {description && <FieldHint>{description}</FieldHint>}
                {content}
              </Section>
            );
          }
          const structural = advancedKind(component.kind);
          return (
            <div
              ref={puck.dragRef}
              className={`${grid.item} ${appearance?.border ? grid.section : ""}`}
              data-span={span}
              data-tablet-span={appearance?.tabletSpan}
              data-mobile-span={appearance?.mobileSpan}
              data-border={appearance?.border === false ? "none" : undefined}
              data-studio-canvas-kind={structural ? component.kind : undefined}
            >
              {(renderedTitle || (puck.isEditing && structural)) && (
                <h3 className={grid.heading}>
                  {icon && <StudioNodeIcon name={icon} />}
                  {renderedTitle || label}
                  {isDefault && (
                    <small className={styles.canvasDefault}>
                      {de ? "Standard" : "Default"}
                    </small>
                  )}
                </h3>
              )}
              {description && <FieldHint>{description}</FieldHint>}
              {content}
            </div>
          );
        },
      };
    } else if (
      component.kind === "heading" ||
      component.kind === "navHeading"
    ) {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { title: componentTitle, span: component.defaultSpan },
        fields: { span, title, ...ruleProperty },
        render: ({ id, span, title, puck }) => (
          <h3
            className={`${grid.item} ${grid.heading}`}
            data-span={span}
            ref={puck.dragRef}
          >
            {displayTitle(id, title)}
          </h3>
        ),
      };
    } else if (component.kind === "space") {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { span: component.defaultSpan, size: "medium" },
        fields: {
          span,
          size: choiceField(de ? "Abstand" : "Spacing", spacingOptions(locale)),
          ...ruleProperty,
        },
        render: ({ span, size, puck }) => (
          <div
            className={`${grid.item} ${styles.canvasSpacer}`}
            data-span={span}
            data-size={size}
            ref={puck.dragRef}
          >
            {puck.isEditing && <small>{label}</small>}
          </div>
        ),
      };
    } else {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { span: component.defaultSpan },
        fields: { span, ...ruleProperty },
        render: ({ span, puck }) => (
          <div
            className={`${grid.item} ${styles.dividerHandle}`}
            data-span={span}
            ref={puck.dragRef}
          >
            <hr className={grid.divider} />
          </div>
        ),
      };
    }
  }
  if (available)
    for (const component of presentation?.definition?.complexComponents ?? []) {
      const componentProps: Fields = Object.fromEntries(
        Object.entries(component.properties).map(([key, property]) => {
          const name = property.label[locale];
          if (property.type === "boolean") return [key, checkboxField(name)];
          if (property.type === "enum")
            return [
              key,
              choiceField(
                name,
                (property.values ?? []).map((value) => ({
                  value,
                  label: value,
                })),
              ),
            ];
          if (property.type === "number")
            return [key, { type: "number", label: name }];
          return [key, textField(name, studioLayoutLimits.label)];
        }),
      );
      config.components[puckType("registered", component.id)] = {
        label: component.label[locale],
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { span: component.defaultSpan, componentProps: {} },
        fields: {
          span: widthField(
            locale,
            studioSpans.filter((span) => span >= component.minSpan),
          ),
          ...ruleProperty,
          ...(Object.keys(componentProps).length > 0
            ? {
                componentProps: {
                  type: "object",
                  label: de ? "Darstellung" : "Display properties",
                  objectFields: componentProps,
                },
              }
            : {}),
        },
        render: ({ span, puck }) => (
          <Section
            as="h3"
            title={component.label[locale]}
            className={`${grid.item} ${grid.section}`}
            data-span={span}
            ref={puck.dragRef}
          >
            {component.preview === "synthetic"
              ? component.description?.[locale]
              : component.preview[locale]}
          </Section>
        ),
      };
    }
  return config;
}

function spacingOptions(locale: Locale) {
  return [
    { value: "small", label: locale === "de" ? "Klein" : "Small" },
    { value: "medium", label: locale === "de" ? "Mittel" : "Medium" },
    { value: "large", label: locale === "de" ? "Groß" : "Large" },
  ] as const;
}

function appearanceField(locale: Locale, collapsible: boolean): Fields[string] {
  const de = locale === "de";
  const auto = de ? "Automatisch" : "Automatic";
  const responsiveOptions = [
    { value: "" as const, label: auto },
    ...studioSpans.map((value) => ({ value, label: percentages[value] })),
  ];
  return {
    type: "object" as const,
    label: de ? "Darstellung" : "Appearance",
    objectFields: {
      gap: choiceField(de ? "Feldabstand" : "Field spacing", [
        { value: "", label: auto },
        ...spacingOptions(locale),
      ]),
      align: choiceField(de ? "Ausrichtung" : "Alignment", [
        { value: "", label: auto },
        { value: "start", label: de ? "Anfang" : "Start" },
        { value: "center", label: de ? "Mitte" : "Center" },
        { value: "end", label: de ? "Ende" : "End" },
        { value: "stretch", label: de ? "Strecken" : "Stretch" },
      ]),
      border: checkboxField(de ? "Rahmen" : "Border"),
      tabletSpan: choiceField<StudioSpan | "">(
        de ? "Breite am Tablet" : "Tablet width",
        responsiveOptions,
      ),
      mobileSpan: choiceField<StudioSpan | "">(
        de ? "Breite am Smartphone" : "Phone width",
        responsiveOptions,
      ),
      ...(collapsible
        ? {
            initiallyCollapsed: checkboxField(
              de ? "Anfangs eingeklappt" : "Initially collapsed",
            ),
          }
        : {}),
    },
  };
}

export const studioPuckField = (fields: StudioDetail["fields"], type: string) =>
  fields.find((field) => puckType("field", field.id) === type);
