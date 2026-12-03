"use client";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { TechnicalData } from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import {
  TechnicalApplicability,
  TechnicalEvidence,
  TechnicalSource,
  type TechnicalMedia,
} from "./safety-technical-fields";
import styles from "./safety-panel.module.css";

type Battery = TechnicalData["battery"];
type BatteryRow = Battery["configurations"][number];
type BatteryFact = keyof BatteryRow["facts"];
type Transport = TechnicalData["transport"];
type Declaration = Transport["declarations"][number];
type Energy = TechnicalData["energy"];
type Classification = NonNullable<Energy["classification"]>;
type Props<T> = {
  locale: Locale;
  value: T;
  media: TechnicalMedia;
  onChange: (value: T) => void;
  write: boolean;
};

const placements = ["battery", "contained", "supplied"] as const;
const categories = [
  "undetermined",
  "portable",
  "sli",
  "lmt",
  "ev",
  "industrial",
] as const;
const modes = ["road", "rail", "air", "sea", "inland_waterway"] as const;
const packingGroups = ["I", "II", "III", "not_applicable"] as const;

const defaultBattery: BatteryRow = {
  placement: "contained",
  category: "undetermined",
  chemistry: "",
  count: 1,
  facts: {
    energy: null,
    capacity: null,
    voltage: null,
    mass: null,
    lithiumContent: null,
  },
  status: "draft",
  source: "",
  evidence: null,
};
const defaultDeclaration: Declaration = {
  mode: "road",
  rulebook: "",
  ruleVersion: "",
  status: "draft",
  unNumber: null,
  shippingName: null,
  hazardClass: null,
  subsidiaryRisk: null,
  packingGroup: null,
  packingGroupReason: null,
  basis: null,
  source: "",
  evidence: null,
};
const defaultEnergy: Classification = {
  scheme: { productGroup: "", scale: "", ruleVersion: "", classes: [] },
  rating: "",
  status: "draft",
  label: null,
  productSheet: null,
  eprelReference: null,
  consumption: null,
  source: "",
};

const factOptions = [
  ["energy", "Energieinhalt", "Energy", ["Wh", "kWh"]],
  ["capacity", "Elektrische Kapazität", "Electrical capacity", ["mAh", "Ah"]],
  ["voltage", "Spannung", "Voltage", ["mV", "V"]],
  ["mass", "Batteriemasse", "Battery mass", ["g", "kg"]],
  ["lithiumContent", "Lithiumgehalt", "Lithium content", ["mg", "g"]],
] as const;

export function TechnicalBatteries({
  locale,
  value,
  media,
  onChange,
  write,
}: Props<Battery>) {
  const L = safetyCopy(locale);
  const onRow = (index: number, patch: Partial<BatteryRow>) =>
    onChange({
      ...value,
      configurations: value.configurations.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  const putFact = (
    index: number,
    row: BatteryRow,
    field: BatteryFact,
    fact: { value: string; unit: string } | null,
  ) => onRow(index, { facts: { ...row.facts, [field]: fact } });
  return (
    <fieldset
      className={`${styles.fieldset} ${styles.stack}`}
      disabled={!write}
    >
      <TechnicalApplicability
        locale={locale}
        battery
        value={value}
        onChange={(decision) => onChange({ ...value, ...decision })}
      />
      {value.configurations.map((row, index) => (
        <section key={index} className={styles.stack}>
          <h4>
            {L("Batteriekonfiguration", "Battery configuration")} {index + 1}
          </h4>
          <div className={styles.fields}>
            <Choice
              label={L("Batteriezuordnung", "Battery placement")}
              value={row.placement}
              onChange={(placement) => placement && onRow(index, { placement })}
            >
              {placements.map((item, offset) => (
                <option key={item} value={item}>
                  {
                    [
                      L("Artikel ist eine Batterie", "Article is a battery"),
                      L("Im Artikel enthalten", "Contained in article"),
                      L("Mitgeliefert", "Supplied"),
                    ][offset]
                  }
                </option>
              ))}
            </Choice>
            <Choice
              label={L("Batteriekategorie", "Battery category")}
              value={row.category}
              onChange={(category) => category && onRow(index, { category })}
            >
              {categories.map((item, offset) => (
                <option key={item} value={item}>
                  {
                    [
                      L("Unbestimmt", "Undetermined"),
                      L("Gerätebatterie", "Portable battery"),
                      L("Starterbatterie (SLI)", "SLI battery"),
                      L(
                        "Leichte Verkehrsmittel (LMT)",
                        "Light means of transport (LMT)",
                      ),
                      L("Elektrofahrzeugbatterie", "Electric vehicle battery"),
                      L("Industriebatterie", "Industrial battery"),
                    ][offset]
                  }
                </option>
              ))}
            </Choice>
            <TextField
              label={L("Batteriechemie", "Battery chemistry")}
              value={row.chemistry}
              onChange={(chemistry) => onRow(index, { chemistry })}
              maxLength={120}
            />
            <TextField
              label={L("Anzahl je Artikel", "Count per article")}
              value={String(row.count || "")}
              onChange={(count) => {
                if (/^\d{0,6}$/u.test(count))
                  onRow(index, { count: Number(count) });
              }}
            />
            {factOptions.flatMap(([field, de, en, units]) => {
              const fact = row.facts[field];
              return [
                <TextField
                  key={field}
                  label={L(de, en)}
                  value={fact?.value ?? ""}
                  onChange={(value) =>
                    putFact(
                      index,
                      row,
                      field,
                      value ? { value, unit: fact?.unit ?? units[0] } : null,
                    )
                  }
                  maxLength={19}
                />,
                <Choice
                  key={`${field}-unit`}
                  label={L(`Einheit ${de}`, `${en} unit`)}
                  value={fact?.unit ?? ""}
                  empty={L("Einheit wählen", "Choose unit")}
                  onChange={(unit) =>
                    putFact(
                      index,
                      row,
                      field,
                      unit ? { value: fact?.value ?? "", unit } : null,
                    )
                  }
                >
                  {units.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </Choice>,
              ];
            })}
            <TechnicalSource
              locale={locale}
              value={row}
              onChange={(patch) => onRow(index, patch)}
            >
              <TechnicalEvidence
                locale={locale}
                value={row.evidence}
                media={media}
                onChange={(evidence) => onRow(index, { evidence })}
              />
            </TechnicalSource>
          </div>
          {write && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onChange({
                  ...value,
                  configurations: value.configurations.filter(
                    (_, offset) => offset !== index,
                  ),
                })
              }
            >
              {L("Konfiguration entfernen", "Remove configuration")}
            </Button>
          )}
        </section>
      ))}
      {!value.configurations.length && (
        <p>
          {L(
            "Keine Batteriekonfiguration erfasst.",
            "No battery configuration recorded.",
          )}
        </p>
      )}
      {write && (
        <Button
          type="button"
          variant="outline"
          disabled={value.configurations.length >= 24}
          onClick={() =>
            onChange({
              ...value,
              configurations: [...value.configurations, defaultBattery],
            })
          }
        >
          {L("Batteriekonfiguration ergänzen", "Add battery configuration")}
        </Button>
      )}
    </fieldset>
  );
}

export function TechnicalTransport({
  locale,
  value,
  media,
  onChange,
  write,
}: Props<Transport>) {
  const L = safetyCopy(locale);
  const modeLabels = [
    L("Straße", "Road"),
    L("Schiene", "Rail"),
    L("Luft", "Air"),
    L("See", "Sea"),
    L("Binnenwasserstraße", "Inland waterways"),
  ];
  const onRow = (index: number, patch: Partial<Declaration>) =>
    onChange({
      ...value,
      declarations: value.declarations.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  return (
    <fieldset
      className={`${styles.fieldset} ${styles.stack}`}
      disabled={!write}
    >
      <TechnicalApplicability
        locale={locale}
        value={value}
        onChange={(status) => onChange({ ...value, ...status })}
      />
      {value.state === "unknown" && (
        <label className={styles.actions}>
          <input
            type="checkbox"
            checked={value.requireForDispatch}
            onChange={(event) =>
              onChange({
                ...value,
                requireForDispatch: event.currentTarget.checked,
              })
            }
          />
          {L(
            "Transportprüfung bereits für ungeklärte Einstufung verlangen",
            "Require transport review while classification is unknown",
          )}
        </label>
      )}
      {value.state === "applicable" && (
        <p>
          {L(
            "Für diesen Artikel ist vor dem Versand eine konkrete Transportprüfung erforderlich.",
            "This article requires a shipment-specific transport review before dispatch.",
          )}
        </p>
      )}
      {value.declarations.map((row, index) => (
        <section key={index} className={styles.stack}>
          <h4>
            {L("Transportdeklaration", "Transport declaration")} {index + 1}
          </h4>
          <div className={styles.fields}>
            <Choice
              label={L("Verkehrsträger", "Transport mode")}
              value={row.mode}
              onChange={(mode) => mode && onRow(index, { mode })}
            >
              {modes.map((item, offset) => (
                <option key={item} value={item}>
                  {modeLabels[offset]}
                </option>
              ))}
            </Choice>
            <TextField
              label={L("Regelwerk", "Rulebook")}
              value={row.rulebook}
              onChange={(rulebook) => onRow(index, { rulebook })}
              maxLength={80}
            />
            <TextField
              label={L("Regelwerksversion", "Rulebook version")}
              value={row.ruleVersion}
              onChange={(ruleVersion) => onRow(index, { ruleVersion })}
              maxLength={80}
            />
            <TextField
              label={L("UN-Identifikation", "UN identifier")}
              value={row.unNumber ?? ""}
              onChange={(unNumber) =>
                onRow(index, { unNumber: unNumber.toUpperCase() || null })
              }
              maxLength={6}
            />
            <TextField
              label={L("Versandbezeichnung", "Shipping name")}
              value={row.shippingName ?? ""}
              onChange={(shippingName) =>
                onRow(index, { shippingName: shippingName || null })
              }
              maxLength={160}
            />
            <TextField
              label={L("Gefahrgutklasse", "Hazard class")}
              value={row.hazardClass ?? ""}
              onChange={(hazardClass) =>
                onRow(index, { hazardClass: hazardClass || null })
              }
              maxLength={40}
            />
            <TextField
              label={L("Weitere Einstufung", "Subsidiary risk")}
              value={row.subsidiaryRisk ?? ""}
              onChange={(subsidiaryRisk) =>
                onRow(index, { subsidiaryRisk: subsidiaryRisk || null })
              }
              maxLength={80}
            />
            <Choice
              label={L("Verpackungsgruppe", "Packing group")}
              value={row.packingGroup ?? ""}
              empty={L("Unbekannt", "Unknown")}
              onChange={(packingGroup) =>
                onRow(index, { packingGroup: packingGroup || null })
              }
            >
              {packingGroups.map((item) => (
                <option key={item} value={item}>
                  {item === "not_applicable"
                    ? L("Nicht zutreffend", "Not applicable")
                    : item}
                </option>
              ))}
            </Choice>
            {row.packingGroup === "not_applicable" && (
              <TextField
                label={L(
                  "Begründung Verpackungsgruppe",
                  "Packing group reason",
                )}
                value={row.packingGroupReason ?? ""}
                onChange={(value) =>
                  onRow(index, { packingGroupReason: value || null })
                }
                maxLength={200}
              />
            )}
            <TextField
              label={L(
                "Deklarierte Menge je Artikel",
                "Declared quantity per article",
              )}
              value={row.basis?.value ?? ""}
              onChange={(value) =>
                onRow(index, {
                  basis: value
                    ? { value, unit: row.basis?.unit ?? "kg" }
                    : null,
                })
              }
              maxLength={19}
            />
            <Choice
              label={L("Mengeneinheit", "Quantity unit")}
              value={row.basis?.unit ?? ""}
              empty={L("Einheit wählen", "Choose unit")}
              onChange={(unit) =>
                onRow(index, {
                  basis: unit ? { value: row.basis?.value ?? "", unit } : null,
                })
              }
            >
              {(["g", "kg", "mL", "L"] as const).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Choice>
            <TechnicalSource
              locale={locale}
              value={row}
              onChange={(patch) => onRow(index, patch)}
            >
              <TechnicalEvidence
                locale={locale}
                value={row.evidence}
                media={media}
                onChange={(evidence) => onRow(index, { evidence })}
              />
            </TechnicalSource>
          </div>
          {write && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onChange({
                  ...value,
                  declarations: value.declarations.filter(
                    (_, offset) => offset !== index,
                  ),
                })
              }
            >
              {L("Deklaration entfernen", "Remove declaration")}
            </Button>
          )}
        </section>
      ))}
      {!value.declarations.length && (
        <p>
          {L(
            "Keine Transportdeklaration erfasst.",
            "No transport declaration recorded.",
          )}
        </p>
      )}
      {write && value.declarations.length < modes.length && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const mode = modes.find(
              (item) => !value.declarations.some((row) => row.mode === item),
            );
            if (mode)
              onChange({
                ...value,
                declarations: [
                  ...value.declarations,
                  { ...defaultDeclaration, mode },
                ],
              });
          }}
        >
          {L("Transportdeklaration ergänzen", "Add transport declaration")}
        </Button>
      )}
    </fieldset>
  );
}

export function TechnicalEnergy({
  locale,
  value,
  media,
  onChange,
  write,
}: Props<Energy>) {
  const L = safetyCopy(locale);
  const row = value.classification;
  const patch = (change: Partial<Classification>) => {
    if (row) onChange({ ...value, classification: { ...row, ...change } });
  };
  return (
    <fieldset
      className={`${styles.fieldset} ${styles.stack}`}
      disabled={!write}
    >
      <TechnicalApplicability
        locale={locale}
        value={value}
        onChange={(status) => onChange({ ...value, ...status })}
      />
      {row ? (
        <div className={styles.fields}>
          <TextField
            label={L("Produktgruppe", "Product group")}
            value={row.scheme.productGroup}
            onChange={(productGroup) =>
              patch({ scheme: { ...row.scheme, productGroup } })
            }
            maxLength={120}
          />
          <TextField
            label={L(
              "Klassifikationsschema oder Skala",
              "Classification scheme or scale",
            )}
            value={row.scheme.scale}
            onChange={(scale) => patch({ scheme: { ...row.scheme, scale } })}
            maxLength={100}
          />
          <TextField
            label={L(
              "Version des Klassifikationsschemas",
              "Classification scheme version",
            )}
            value={row.scheme.ruleVersion}
            onChange={(ruleVersion) =>
              patch({ scheme: { ...row.scheme, ruleVersion } })
            }
            maxLength={100}
          />
          <TextField
            label={L(
              "Zulässige Klassen, durch Kommas getrennt",
              "Allowed classes, separated by commas",
            )}
            value={row.scheme.classes.join(",")}
            onChange={(classes) =>
              patch({
                scheme: {
                  ...row.scheme,
                  classes: classes ? classes.split(",") : [],
                },
              })
            }
          />
          <Choice
            label={L("Energieeffizienzklasse", "Energy efficiency class")}
            value={row.rating}
            empty={L("Klasse auswählen", "Choose class")}
            onChange={(rating) => patch({ rating })}
          >
            {[
              ...new Set(
                row.scheme.classes.map((item) => item.trim()).filter(Boolean),
              ),
            ].map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </Choice>
          <TechnicalEvidence
            locale={locale}
            label={L("Label-Dateiversion", "Label file version")}
            value={row.label}
            media={media}
            onChange={(label) => patch({ label })}
          />
          <TechnicalEvidence
            locale={locale}
            pdf
            label={L(
              "Produktdatenblatt-Dateiversion",
              "Product sheet file version",
            )}
            value={row.productSheet}
            media={media}
            onChange={(productSheet) => patch({ productSheet })}
          />
          <TextField
            label={L("Hinterlegte EPREL-Referenz", "Recorded EPREL reference")}
            value={row.eprelReference ?? ""}
            onChange={(eprelReference) =>
              patch({ eprelReference: eprelReference || null })
            }
            maxLength={400}
          />
          <TechnicalSource locale={locale} value={row} onChange={patch} />
          {row.consumption ? (
            <>
              <TextField
                label={L("Verbrauchsmessgröße", "Consumption metric")}
                value={row.consumption.metric}
                onChange={(metric) =>
                  patch({ consumption: { ...row.consumption!, metric } })
                }
                maxLength={120}
              />
              <TextField
                label={L("Verbrauchswert", "Consumption value")}
                value={row.consumption.value}
                onChange={(value) =>
                  patch({ consumption: { ...row.consumption!, value } })
                }
                maxLength={19}
              />
              <TextField
                label={L("Verbrauchseinheit", "Consumption unit")}
                value={row.consumption.unit}
                onChange={(unit) =>
                  patch({ consumption: { ...row.consumption!, unit } })
                }
                maxLength={40}
              />
              <TextField
                label={L(
                  "Bezugsgrundlage (z. B. je Zyklus)",
                  "Reference basis (e.g. per cycle)",
                )}
                value={row.consumption.basis}
                onChange={(basis) =>
                  patch({ consumption: { ...row.consumption!, basis } })
                }
                maxLength={120}
              />
              {write && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => patch({ consumption: null })}
                >
                  {L("Verbrauchsangabe entfernen", "Remove consumption value")}
                </Button>
              )}
            </>
          ) : (
            write && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  patch({
                    consumption: { metric: "", value: "", unit: "", basis: "" },
                  })
                }
              >
                {L("Verbrauchsangabe ergänzen", "Add consumption value")}
              </Button>
            )
          )}
          {write && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChange({ ...value, classification: null })}
            >
              {L(
                "Energieklassifikation entfernen",
                "Remove energy classification",
              )}
            </Button>
          )}
        </div>
      ) : (
        <p>
          {L(
            "Keine Energieklassifikation erfasst.",
            "No energy classification recorded.",
          )}
        </p>
      )}
      {write && !row && (
        <Button
          type="button"
          variant="outline"
          onClick={() => onChange({ ...value, classification: defaultEnergy })}
        >
          {L("Energieklassifikation erfassen", "Record energy classification")}
        </Button>
      )}
    </fieldset>
  );
}
