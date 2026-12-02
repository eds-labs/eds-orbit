"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { patch, post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  validateAttributeValue,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { articleHref } from "./article-navigation";
import {
  attributeKindLabel,
  labelFor,
  type AttributeDefinition,
  type AttributeGroup,
} from "./attribute-api";
import { AttributePicker } from "./attribute-picker";
import {
  AttributeValueField,
  attributeIssueLabel,
  attributeValueLabel,
} from "./attribute-value-field";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import { variantGroupPath } from "./variant-api";
import { variantErrorText } from "./variant-feedback";
import styles from "./attributes.module.css";

type GroupAttribute = {
  definition: AttributeDefinition;
  group: AttributeGroup;
  value: AttributeValue | null;
  valueVersion: number;
  issue: string | null;
};

type GroupAttributeValues = {
  groupId: string;
  version: number;
  active: boolean;
  defaultLocale?: string;
  items: GroupAttribute[];
};

type GroupAttributeChange = {
  definitionId: string;
  value: AttributeValue | null;
};
type GroupAttributePatch = {
  version: number;
  attributes: GroupAttributeChange[];
};
type Impact = {
  affectedVariants: number;
  overrideCount: number;
  explicitEmptyCount: number;
  newlyMissingRequired: number;
  newlyInvalid: number;
  blocked: boolean;
  issues: {
    articleId: string;
    sku: string;
    definitionId: string;
    issue: string;
    active: boolean;
  }[];
};

export function VariantAttributes({
  base,
  groupId,
  groupVersion,
  projectId,
  excludedAxes,
  locale,
  write,
  onChanged,
}: {
  base: string;
  groupId: string;
  groupVersion: number;
  projectId: string;
  excludedAxes: readonly string[];
  locale: Locale;
  write: boolean;
  onChanged: () => void;
}) {
  const de = locale === "de";
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const path = variantGroupPath(base, groupId) + "/attributes";
  const loaded = useInventoryQuery<GroupAttributeValues>(path);
  const seenVersion = useRef(groupVersion);
  useEffect(() => {
    if (seenVersion.current === groupVersion) return;
    seenVersion.current = groupVersion;
    loaded.refresh();
  }, [groupVersion, loaded.refresh]);
  const [picked, setPicked] = useState<AttributeDefinition[]>([]);
  const [picker, setPicker] = useState(false);
  const [draft, setDraft] = useState<GroupAttributePatch>();
  const [impact, setImpact] = useState<Impact>();
  const mutation = useMutation();
  const values = loaded.data;
  const fallbackLocale = values?.defaultLocale;
  const rows = new Map(
    (values?.items ?? []).map((item) => [item.definition.id, item]),
  );
  const definitions = [
    ...(values?.items.map(({ definition }) => definition) ?? []),
    ...picked.filter(({ id }) => !rows.has(id)),
  ];
  const changes = new Map(
    draft?.attributes.map((change) => [change.definitionId, change]),
  );
  const editable = write && !mutation.pending && Boolean(loaded.fresh?.active);
  const stale =
    draft !== undefined &&
    loaded.fresh !== null &&
    draft.version !== loaded.fresh.version;
  const issues = new Map(
    definitions.flatMap((definition) => {
      const change = changes.get(definition.id);
      if (!change?.value) return [];
      const old = rows.get(definition.id)?.value;
      const retained = old && "optionIds" in old ? old.optionIds : [];
      const result = validateAttributeValue(change.value, definition, retained);
      return result.issue ? [[definition.id, result.issue] as const] : [];
    }),
  );

  function edit(definitionId: string, value: AttributeValue | null) {
    if (!values || !editable) return;
    const unedited = rows.get(definitionId)?.value ?? null;
    const remaining = (draft?.attributes ?? []).filter(
      (change) => change.definitionId !== definitionId,
    );
    if (JSON.stringify(value) !== JSON.stringify(unedited))
      remaining.push({ definitionId, value });
    setDraft(
      remaining.length
        ? { version: draft?.version ?? values.version, attributes: remaining }
        : undefined,
    );
    setImpact(undefined);
    mutation.clear();
  }

  async function review() {
    if (!draft || issues.size || !editable || stale) return;
    const result = await mutation.run(async () => {
      try {
        return await post<Impact>(path + "/impact", draft);
      } catch (error) {
        throw new Error(variantErrorText(error, locale));
      }
    });
    if (result) setImpact(result);
  }

  async function save() {
    if (!draft || !impact || impact.blocked || !editable || stale) return;
    const result = await mutation.run(async () => {
      try {
        return await patch<GroupAttributeValues>(path, draft);
      } catch (error) {
        throw new Error(variantErrorText(error, locale));
      }
    });
    if (!result) return;
    setDraft(undefined);
    setImpact(undefined);
    setPicked([]);
    loaded.refresh(result);
    onChanged();
  }

  function discard() {
    setDraft(undefined);
    setImpact(undefined);
    setPicked([]);
    mutation.clear();
    loaded.refresh();
  }

  return (
    <section
      className={styles.stack}
      aria-label={L(
        "Gemeinsame technische Merkmale",
        "Shared technical attributes",
      )}
    >
      {loaded.loading && !values && (
        <Loading
          label={L(
            "Gruppenmerkmale werden geladen …",
            "Loading group attributes…",
          )}
        />
      )}
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      {values && (
        <>
          {!definitions.length && (
            <p>
              {L(
                "Keine gemeinsamen Merkmalswerte hinterlegt.",
                "No shared attribute values have been set.",
              )}
            </p>
          )}
          {definitions.map((definition) => {
            const row = rows.get(definition.id);
            const change = changes.get(definition.id);
            const value = change ? change.value : (row?.value ?? null);
            const label = labelFor(definition, locale, fallbackLocale);
            return (
              <div key={definition.id} className={styles.box}>
                <p className={styles.meta}>
                  {attributeKindLabel(definition.kind, locale)} ·{" "}
                  {row
                    ? labelFor(row.group, locale, fallbackLocale)
                    : definition.groupName}
                </p>
                {write && definition.active ? (
                  <AttributeValueField
                    definition={definition}
                    label={label}
                    value={value}
                    persisted={row?.value ?? null}
                    locale={locale}
                    fallbackLocale={fallbackLocale}
                    disabled={!editable}
                    onChange={(next) => edit(definition.id, next)}
                  />
                ) : (
                  <dl>
                    <dt>{label}</dt>
                    <dd>
                      {attributeValueLabel(
                        value,
                        definition,
                        locale,
                        fallbackLocale,
                      )}
                    </dd>
                  </dl>
                )}
                {issues.has(definition.id) && (
                  <Alert kind="error">
                    {attributeIssueLabel(issues.get(definition.id)!, locale)}
                  </Alert>
                )}
                {row?.issue && !change && (
                  <Alert kind="warning">
                    {L(
                      "Der gespeicherte Gruppenwert benötigt eine Prüfung.",
                      "The saved group value requires review.",
                    )}
                  </Alert>
                )}
                {write && value !== null && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!editable}
                    aria-label={L(
                      `Gruppenwert entfernen · ${label}`,
                      `Remove group value · ${label}`,
                    )}
                    onClick={() => edit(definition.id, null)}
                  >
                    {L("Gruppenwert entfernen", "Remove group value")}
                  </Button>
                )}
              </div>
            );
          })}
          {write && editable && !picker && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPicker(true)}
              >
                {L("Gruppenmerkmal hinzufügen", "Add group attribute")}
              </Button>
            </div>
          )}
          {write && picker && (
            <AttributePicker
              base={base}
              locale={locale}
              exclude={[...excludedAxes, ...definitions.map(({ id }) => id)]}
              disabled={!editable}
              actionLabel={L(
                "Merkmal für die Gruppe wählen",
                "Choose attribute for group",
              )}
              onChoose={(definition) => {
                setPicked((current) => [...current, definition]);
                setPicker(false);
              }}
            />
          )}
          {stale && (
            <Alert kind="warning">
              {L(
                "Die Gruppe wurde seit Beginn des Entwurfs geändert. Prüfe den aktuellen Stand.",
                "The group changed since you started editing. Review the current state.",
              )}
            </Alert>
          )}
          {impact && (
            <section
              className={styles.box}
              aria-label={L(
                "Auswirkungen der Merkmalsänderung",
                "Attribute change impact",
              )}
            >
              <h3>
                {L(
                  "Auswirkungen der Merkmalsänderung",
                  "Attribute change impact",
                )}
              </h3>
              <dl className={styles.fields}>
                <div>
                  <dt>{L("Betroffene Varianten", "Affected variants")}</dt>
                  <dd>{impact.affectedVariants}</dd>
                </div>
                <div>
                  <dt>{L("Individuelle Werte", "Own overrides")}</dt>
                  <dd>{impact.overrideCount}</dd>
                </div>
                <div>
                  <dt>{L("Bewusst leere Werte", "Explicit empty values")}</dt>
                  <dd>{impact.explicitEmptyCount}</dd>
                </div>
                <div>
                  <dt>
                    {L(
                      "Neu fehlende Pflichtwerte",
                      "New missing required values",
                    )}
                  </dt>
                  <dd>{impact.newlyMissingRequired}</dd>
                </div>
                <div>
                  <dt>{L("Neue ungültige Werte", "New invalid values")}</dt>
                  <dd>{impact.newlyInvalid}</dd>
                </div>
              </dl>
              {impact.blocked && (
                <Alert kind="warning">
                  {L(
                    "Die Änderung würde aktive Varianten unvollständig machen.",
                    "The change would make active variants incomplete.",
                  )}
                </Alert>
              )}
              {impact.issues.length > 0 && (
                <ul>
                  {impact.issues.map((row) => (
                    <li key={row.articleId + row.definitionId}>
                      <Link
                        className="text-link"
                        href={articleHref(projectId, row.articleId)}
                      >
                        {row.sku}
                      </Link>
                      {" · "}
                      {labelFor(
                        definitions.find(
                          ({ id }) => id === row.definitionId,
                        ) ?? { name: row.definitionId, translations: {} },
                        locale,
                        fallbackLocale,
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
          {mutation.success && !draft && (
            <p role="status">
              {L("Gruppenmerkmale gespeichert.", "Group attributes saved.")}
            </p>
          )}
          {write && draft && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={!editable || Boolean(issues.size) || stale}
                onClick={() => void review()}
              >
                {L("Auswirkungen prüfen", "Review attribute changes")}
              </Button>
              {impact && (
                <Button
                  type="button"
                  disabled={!editable || impact.blocked || stale}
                  onClick={() => void save()}
                >
                  {L("Gruppenmerkmale speichern", "Save group attributes")}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                disabled={mutation.pending}
                onClick={discard}
              >
                {L("Entwurf verwerfen", "Discard draft")}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
