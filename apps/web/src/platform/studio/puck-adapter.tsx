"use client";

import { cloneElement, isValidElement, useId } from "react";
import type {
  ComponentData,
  Config,
  CustomField,
  Data,
  DefaultRootRenderProps,
} from "@puckeditor/core";
import { Field, FieldLabel, Input, Textarea } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  studioFieldVisible,
  studioLayoutLimits,
  studioSpans,
  type StudioField,
  type StudioLayout,
  type StudioMode,
  type StudioNode,
  type StudioSpan,
  type StudioVisibility,
} from "../../../../../packages/studio/src/layout";
import type { StudioDetail } from "./api";
import grid from "./layout-grid.module.css";
import styles from "./studio.module.css";

export const puckRootZone = "root:default-zone";
export const puckChildrenSlot = "items";
const layoutType = (kind: StudioNode["kind"]) => `layout-${kind}`;
const fieldType = (id: string) => `field-${id}`;

type PuckPlacement = ComponentData<{
  span: StudioSpan;
  title?: string;
  label?: string;
  helpText?: string;
  visibility?: StudioVisibility;
  items?: PuckPlacement[];
}>;

/** Puck's document stays within the designer. Only Orbit placements reach the API. */
export function toPuckData(layout: StudioLayout): Data {
  function encode(node: StudioNode): PuckPlacement {
    const placement = { id: node.id, span: node.span };
    if (node.kind === "field") {
      return {
        type: fieldType(node.fieldId),
        props: {
          ...placement,
          label: node.label ?? "",
          helpText: node.helpText ?? "",
          visibility: node.visibility ?? "always",
        },
      };
    }
    return {
      type: layoutType(node.kind),
      props: {
        ...placement,
        ...("title" in node ? { title: node.title ?? "" } : {}),
        ...("children" in node
          ? { [puckChildrenSlot]: node.children.map(encode) }
          : {}),
      },
    };
  }
  return { root: { props: {} }, content: layout.nodes.map(encode) };
}

export function fromPuckData(
  data: Data,
  detail: Pick<StudioDetail, "fields" | "components">,
): StudioLayout {
  const fields = new Map(
    detail.fields.map((field) => [fieldType(field.id), field]),
  );
  const components = new Map<string, StudioDetail["components"][number]>(
    detail.components
      .filter((component) => component.kind !== "field")
      .map((component) => [layoutType(component.kind), component]),
  );

  function decode(item: ComponentData): StudioNode {
    const { id, span, title, label, helpText, visibility, items } =
      item.props as PuckPlacement["props"];
    const placement = { id, span };
    const field = fields.get(item.type);
    if (field) {
      return {
        ...placement,
        kind: "field",
        fieldId: field.id,
        ...(label?.trim() ? { label: label.trim() } : {}),
        ...(helpText?.trim() ? { helpText: helpText.trim() } : {}),
        ...(visibility && visibility !== "always" ? { visibility } : {}),
      };
    }
    const component = components.get(item.type);
    if (component?.container) {
      return {
        ...placement,
        kind: component.kind,
        ...(title?.trim() ? { title: title.trim() } : {}),
        children: (items ?? []).map(decode),
      };
    }
    if (component?.kind === "heading")
      return { ...placement, kind: "heading", title: title?.trim() ?? "" };
    if (component?.kind === "divider") return { ...placement, kind: "divider" };
    throw new Error("Unregistered Studio placement");
  }

  return { schemaVersion: 1, nodes: data.content.map(decode) };
}

const percentages: Record<StudioSpan, string> = {
  3: "25 %",
  4: "33 %",
  6: "50 %",
  8: "66 %",
  9: "75 %",
  12: "100 %",
};

function choiceField<T extends string | number>(
  label: string,
  choices: readonly { label: string; value: T }[],
): CustomField<T> {
  return {
    type: "custom",
    label,
    render: function ChoiceControl({ value, onChange, readOnly }) {
      const id = useId();
      return (
        <Field>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <select
            id={id}
            className="input"
            value={value}
            disabled={readOnly}
            onChange={(event) => {
              const picked = choices.find(
                (choice) => choice.value.toString() === event.target.value,
              );
              if (picked) onChange(picked.value);
            }}
          >
            {choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </Field>
      );
    },
  };
}

function widthField(
  locale: Locale,
  spans: readonly StudioSpan[] = studioSpans,
) {
  return choiceField(
    locale === "de" ? "Breite" : "Width",
    spans.map((value) => ({ label: percentages[value], value })),
  );
}

function textField(
  label: string,
  limit: number,
  multiline = false,
): CustomField<string> {
  return {
    type: "custom",
    label,
    render: function TextControl({ value, onChange, readOnly }) {
      const id = useId();
      const Control = multiline ? Textarea : Input;
      return (
        <Field>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Control
            id={id}
            value={value ?? ""}
            onChange={(event) => onChange(event.target.value)}
            maxLength={limit}
            readOnly={readOnly}
          />
        </Field>
      );
    },
  };
}

function visibilityField(field: StudioField, locale: Locale) {
  const de = locale === "de";
  const modes = [
    { value: "always", label: de ? "Immer sichtbar" : "Always visible" },
    { value: "view", label: de ? "Nur beim Ansehen" : "View only" },
    { value: "edit", label: de ? "Nur beim Bearbeiten" : "Edit only" },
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

export function studioPuckConfig(
  fields: StudioDetail["fields"],
  components: StudioDetail["components"],
  locale: Locale,
  mode: StudioMode,
): Config {
  const de = locale === "de";
  const config: Config = {
    root: {
      label: de ? "Formular" : "Form",
      fields: {},
      render: ({ children, puck }: DefaultRootRenderProps) => (
        <div className={`${grid.container} ${styles.canvas}`}>
          {puck.isEditing &&
          isValidElement<{ className?: string }>(children) ? (
            cloneElement(children, { className: grid.grid })
          ) : (
            <div className={grid.grid}>{children}</div>
          )}
        </div>
      ),
    },
    components: {},
  };
  for (const field of fields) {
    config.components[fieldType(field.id)] = {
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
          <div
            className={`${grid.item} ${styles.sampleField}`}
            data-span={span}
            ref={puck.dragRef}
          >
            <span className="field-label">
              {title}
              {field.requiredIn.includes(mode) ? " *" : ""}
            </span>
            <span className={`input ${styles.sampleValue}`}>
              {field.sample}
            </span>
            {description && (
              <span className={styles.sampleHelp}>{description}</span>
            )}
          </div>
        );
      },
    };
  }
  for (const component of components) {
    if (component.kind === "field") continue;
    const label = component.label[locale];
    const title = textField(de ? "Titel" : "Title", studioLayoutLimits.label);
    const span = widthField(locale);
    const type = layoutType(component.kind);
    if (component.container) {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        fields: { span, title, [puckChildrenSlot]: { type: "slot" } },
        defaultProps: {
          span: component.defaultSpan,
          title: "",
          [puckChildrenSlot]: [],
        },
        render: ({ span, title, items: Slot, puck }) => {
          const content = (
            <div className={grid.container}>
              <Slot className={grid.grid} minEmptyHeight={48} />
            </div>
          );
          if (component.kind === "group") {
            return (
              <fieldset
                ref={puck.dragRef}
                className={`${grid.item} ${grid.group}`}
                data-span={span}
              >
                {(title?.trim() || puck.isEditing) && (
                  <legend>{title?.trim() || label}</legend>
                )}
                {content}
              </fieldset>
            );
          }
          return (
            <div
              ref={puck.dragRef}
              className={`${grid.item} ${component.kind === "section" ? grid.section : ""}`}
              data-span={span}
            >
              {(title?.trim() ||
                (puck.isEditing && component.kind === "section")) && (
                <h3 className={grid.heading}>{title?.trim() || label}</h3>
              )}
              {content}
            </div>
          );
        },
      };
    } else if (component.kind === "heading") {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { title: label, span: component.defaultSpan },
        fields: { span, title },
        render: ({ span, title, puck }) => (
          <h3
            className={`${grid.item} ${grid.heading}`}
            data-span={span}
            ref={puck.dragRef}
          >
            {title}
          </h3>
        ),
      };
    } else {
      config.components[type] = {
        label,
        inline: true,
        permissions: { duplicate: false },
        defaultProps: { span: component.defaultSpan },
        fields: { span },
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
  return config;
}

export function studioPuckLibrary(
  detail: Pick<StudioDetail, "fields" | "components">,
  locale: Locale,
) {
  return [
    ...detail.fields
      .filter((field) => field.status === "active")
      .map((field) => ({
        type: fieldType(field.id),
        name: field.label[locale],
        category: field.category[locale],
        fieldId: field.id,
      })),
    ...detail.components
      .filter((component) => component.kind !== "field")
      .map((component) => ({
        type: layoutType(component.kind),
        name: component.label[locale],
        category: locale === "de" ? "Layoutkomponenten" : "Layout components",
        fieldId: null,
      })),
  ];
}

export const studioPuckField = (fields: StudioDetail["fields"], type: string) =>
  fields.find((field) => fieldType(field.id) === type);
