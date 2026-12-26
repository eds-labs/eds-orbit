"use client";

import { useId } from "react";
import { Field, FieldLabel, Select } from "@/components/ui/primitives";
import { useAppearance } from "@/platform/appearance/appearance-options";
import { appearanceMode } from "@/platform/appearance/preference";
import { useStandalone } from "@/platform/shell/standalone-context";
import { PageHead } from "@/platform/ui/collection";
import { Section } from "@/platform/ui/layout-patterns";
import { PatternExamples } from "./pattern-examples";
import { PrimitiveExamples } from "./primitive-examples";
import styles from "./design-catalog.module.css";

export function DesignCatalog() {
  const { locale, t } = useStandalone();
  const copy = (en: string, de: string) => (locale === "de" ? de : en);
  const themeId = useId();
  const { mode, selectMode } = useAppearance();

  return (
    <div className={styles.catalog}>
      <PageHead
        title="Orbit Design System"
        description={copy(
          "Live components and layout patterns for Orbit.",
          "Interaktive Komponenten und Layoutmuster für Orbit.",
        )}
        actions={
          <Field>
            <FieldLabel htmlFor={themeId}>{t("appearance")}</FieldLabel>
            <Select
              id={themeId}
              value={mode}
              onChange={(event) =>
                selectMode(appearanceMode(event.currentTarget.value))
              }
            >
              <option value="light">{t("appearanceLight")}</option>
              <option value="dark">{t("appearanceDark")}</option>
              <option value="system">{t("appearanceSystem")}</option>
            </Select>
          </Field>
        }
      />
      <nav
        aria-label={copy("Catalog sections", "Katalogbereiche")}
        className={styles.index}
      >
        <a href="#controls">{copy("Components", "Komponenten")}</a>
        <a href="#patterns">{copy("Layout patterns", "Layoutmuster")}</a>
      </nav>
      <Section title={copy("Components", "Komponenten")} id="controls">
        <PrimitiveExamples locale={locale} />
      </Section>
      <Section title={copy("Layout patterns", "Layoutmuster")} id="patterns">
        <PatternExamples locale={locale} />
      </Section>
    </div>
  );
}
