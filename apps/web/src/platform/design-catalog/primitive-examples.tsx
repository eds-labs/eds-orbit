"use client";

import { useId, useRef, useState } from "react";
import { HelpCircle, Plus, X } from "lucide-react";
import { Disclosure } from "@/components/ui/disclosure";
import { DisclosureTabs } from "@/components/ui/disclosure-tabs";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  Empty,
  ErrorState,
  Field,
  FieldError,
  FieldGroup,
  FieldHint,
  FieldLabel,
  IconButton,
  Input,
  Loading,
  Modal,
  Radio,
  Select,
  Skeleton,
  Status,
  Switch,
  Textarea,
  Tooltip,
} from "@/components/ui/primitives";
import { Sheet } from "@/components/ui/sheet";
import type { Locale } from "@/lib/i18n";
import { FormActions, Panel } from "@/platform/ui/layout-patterns";
import { RecordTabs } from "@/platform/ui/record-workspace";
import styles from "./design-catalog.module.css";

type Copy = (en: string, de: string) => string;

export function PrimitiveExamples({ locale }: { locale: Locale }) {
  const copy: Copy = (en, de) => (locale === "de" ? de : en);
  return (
    <div className={styles.gallery}>
      <div className={styles.stack}>
        <ActionExamples copy={copy} />
        <FieldExamples copy={copy} />
      </div>
      <div className={styles.stack}>
        <DisclosureExamples copy={copy} />
        <FeedbackExamples copy={copy} />
      </div>
    </div>
  );
}

function ActionExamples({ copy }: { copy: Copy }) {
  const [selected, setSelected] = useState("");
  const actionHelp = useId();
  const primary = copy("Create example", "Beispieldatensatz erstellen");
  return (
    <Panel as="h3" title={copy("Actions", "Aktionen")} data-catalog="actions">
      <div className={styles.stack}>
        <p id={actionHelp}>
          {copy(
            "Use Primary for the next step, Secondary for alternatives, Ghost for incidental actions, and Destructive when something will be removed.",
            "Primary führt zum nächsten Schritt, Secondary bietet Alternativen, Ghost steht für begleitende Aktionen und Destructive für das Entfernen.",
          )}
        </p>
        <div className={styles.row}>
          <Button
            type="button"
            variant="primary"
            onClick={() => setSelected(primary)}
          >
            <Plus aria-hidden />
            <span>{primary}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setSelected(copy("Secondary", "Sekundär"))}
          >
            {copy("Secondary", "Sekundär")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setSelected(copy("Ghost", "Ghost"))}
          >
            Ghost
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() =>
              setSelected(copy("Example removed", "Beispiel entfernt"))
            }
          >
            {copy("Remove", "Entfernen")}
          </Button>
        </div>
        <form
          className={styles.row}
          onSubmit={(event) => {
            event.preventDefault();
            setSelected(copy("Example submitted", "Beispiel gesendet"));
          }}
        >
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setSelected(copy("Compact", "Kompakt"))}
          >
            {copy("Compact", "Kompakt")}
          </Button>
          <Button
            type="submit"
            aria-disabled="true"
            aria-describedby={actionHelp}
            onClick={() => setSelected(copy("Example activated", "Beispiel aktiviert"))}
          >
            {copy("Disabled", "Deaktiviert")}
          </Button>
          <Button type="button" loading>
            <span>{copy("Saving…", "Wird gespeichert…")}</span>
          </Button>
          <Tooltip
            content={copy(
              "Shows help for this example.",
              "Zeigt Hilfe für dieses Beispiel.",
            )}
          >
            <IconButton
              type="button"
              variant="secondary"
              aria-label={copy("Example help", "Beispielhilfe")}
              onClick={() =>
                setSelected(
                  copy(
                    "Use a named icon button for a compact action.",
                    "Nutze einen beschrifteten Icon-Button für kompakte Aktionen.",
                  ),
                )
              }
            >
              <HelpCircle aria-hidden />
            </IconButton>
          </Tooltip>
          <DropdownMenu
            label={copy("More actions", "Weitere Aktionen")}
            items={[
              {
                id: "duplicate",
                label: copy("Duplicate example", "Beispiel duplizieren"),
                onSelect: () =>
                  setSelected(
                    copy("Example duplicated", "Beispiel dupliziert"),
                  ),
              },
              {
                id: "export",
                label: copy("Export unavailable", "Export nicht verfügbar"),
                onSelect: () => {},
                disabled: true,
              },
              {
                id: "clear",
                label: copy("Clear selection", "Auswahl zurücksetzen"),
                onSelect: () => setSelected(""),
                destructive: true,
              },
            ]}
          />
          <DropdownMenu
            label={copy("Compact actions", "Kompakte Aktionen")}
            iconOnly
            items={[
              {
                id: "duplicate",
                label: copy("Duplicate example", "Beispiel duplizieren"),
                onSelect: () =>
                  setSelected(
                    copy("Example duplicated", "Beispiel dupliziert"),
                  ),
              },
            ]}
          />
          <Button asChild variant="secondary">
            <a href="#patterns">
              {copy("View patterns", "Layoutmuster ansehen")}
            </a>
          </Button>
          <Button asChild variant="secondary">
            <a href="#patterns" aria-disabled="true" aria-describedby={actionHelp}>
              {copy("Patterns unavailable", "Layoutmuster nicht verfügbar")}
            </a>
          </Button>
        </form>
        <output>{selected}</output>
        <ExampleCode>
          {'<Button type="submit" variant="primary">Save</Button>'}
        </ExampleCode>
      </div>
    </Panel>
  );
}

function FieldExamples({ copy }: { copy: Copy }) {
  const skuId = useId();
  const noteId = useId();
  const locationId = useId();
  const lockedId = useId();
  const radioName = useId();
  const [sku, setSku] = useState("");
  const [invalid, setInvalid] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const skuInput = useRef<HTMLInputElement>(null);

  return (
    <Panel
      as="h3"
      title={copy("Fields and controls", "Felder und Eingaben")}
      data-catalog="fields"
    >
      <form
        noValidate
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          const missing = !sku.trim();
          setInvalid(missing);
          setSubmitted(!missing);
          if (missing) skuInput.current?.focus();
        }}
        onReset={() => {
          setSku("");
          setInvalid(false);
          setSubmitted(false);
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={skuId}>
              {copy("Item code", "Artikelnummer")}
            </FieldLabel>
            <Input
              ref={skuInput}
              id={skuId}
              name="sku"
              required
              value={sku}
              onChange={(event) => {
                setSku(event.currentTarget.value);
                setInvalid(false);
                setSubmitted(false);
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={
                invalid ? skuId + "-hint " + skuId + "-error" : skuId + "-hint"
              }
            />
            <FieldHint id={skuId + "-hint"}>
              {copy(
                "Use the code printed on the label.",
                "Verwende die Nummer auf dem Etikett.",
              )}
            </FieldHint>
            {invalid && (
              <FieldError id={skuId + "-error"}>
                {copy("Enter an item code.", "Gib eine Artikelnummer ein.")}
              </FieldError>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor={noteId}>{copy("Note", "Notiz")}</FieldLabel>
            <Textarea
              id={noteId}
              name="note"
              density="compact"
              rows={2}
              defaultValue={copy("Synthetic record", "Synthetischer Datensatz")}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={locationId}>
              {copy("Location", "Standort")}
            </FieldLabel>
            <Select id={locationId} name="location" density="compact">
              <option value="north">
                {copy("North warehouse", "Lager Nord")}
              </option>
              <option value="south">
                {copy("South warehouse", "Lager Süd")}
              </option>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={lockedId}>
              {copy("Locked code", "Gesperrte Nummer")}
            </FieldLabel>
            <Input
              id={lockedId}
              disabled
              density="compact"
              defaultValue="ODS-024"
            />
          </Field>
        </FieldGroup>
        <fieldset className={styles.sampleGroup}>
          <legend>{copy("Options", "Optionen")}</legend>
          <div className={styles.row}>
            <FieldLabel className={styles.choice}>
              <Checkbox name="review" defaultChecked />
              {copy("Review required", "Prüfung erforderlich")}
            </FieldLabel>
            <FieldLabel className={styles.choice}>
              <Checkbox disabled density="compact" />
              {copy("Unavailable", "Nicht verfügbar")}
            </FieldLabel>
            <FieldLabel className={styles.choice}>
              <Switch name="visible" defaultChecked />
              {copy("Visible in list", "In der Liste sichtbar")}
            </FieldLabel>
            <FieldLabel className={styles.choice}>
              <Switch name="pinned" density="compact" />
              {copy("Pinned", "Angeheftet")}
            </FieldLabel>
          </div>
        </fieldset>
        <fieldset className={styles.sampleGroup}>
          <legend>{copy("Update mode", "Aktualisierungsmodus")}</legend>
          <div className={styles.row}>
            <FieldLabel className={styles.choice}>
              <Radio name={radioName} value="manual" defaultChecked />
              {copy("Manual", "Manuell")}
            </FieldLabel>
            <FieldLabel className={styles.choice}>
              <Radio name={radioName} value="auto" density="compact" />
              {copy("Automatic", "Automatisch")}
            </FieldLabel>
          </div>
        </fieldset>
        {submitted && (
          <Alert kind="success">
            {copy("Example saved.", "Beispiel gespeichert.")}
          </Alert>
        )}
        <FormActions>
          <Button type="reset" variant="secondary">
            {copy("Reset", "Zurücksetzen")}
          </Button>
          <Button type="submit" variant="primary">
            {copy("Save example", "Beispiel speichern")}
          </Button>
        </FormActions>
        <ExampleCode>
          {
            '<FieldLabel htmlFor="sku">Item code</FieldLabel>\n<Input id="sku" aria-describedby="sku-hint" />'
          }
        </ExampleCode>
      </form>
    </Panel>
  );
}

function DisclosureExamples({ copy }: { copy: Copy }) {
  const [tab, setTab] = useState<"overview" | "notes">("overview");
  const [overlay, setOverlay] = useState<"dialog" | "sheet" | null>(null);
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const sheetTrigger = useRef<HTMLButtonElement>(null);
  const close = () => setOverlay(null);
  return (
    <Panel
      as="h3"
      title={copy(
        "Tabs, disclosure and overlays",
        "Tabs, Ausklappbereiche und Overlays",
      )}
      data-catalog="overlays"
    >
      <div className={styles.stack}>
        <RecordTabs
          label={copy("Example record", "Beispieldatensatz")}
          tabs={[
            { id: "overview", label: copy("Overview", "Übersicht") },
            { id: "notes", label: copy("Notes", "Notizen") },
          ]}
          active={tab}
          onChange={setTab}
        >
          <p>
            {tab === "overview"
              ? copy(
                  "Use tabs for related sections of a record.",
                  "Tabs gruppieren zusammengehörige Bereiche eines Datensatzes.",
                )
              : copy(
                  "The tab panel keeps the record context.",
                  "Der Tab-Inhalt bleibt im Kontext des Datensatzes.",
                )}
          </p>
        </RecordTabs>
        <Disclosure title={copy("Advanced options", "Erweiterte Optionen")}>
          {copy(
            "Use a disclosure for optional content on the current page.",
            "Optionale Inhalte bleiben im Ausklappbereich auf derselben Seite.",
          )}
        </Disclosure>
        <DisclosureTabs
          label={copy("Compare options", "Optionen vergleichen")}
          items={[
            {
              id: "price",
              label: copy("Price", "Preis"),
              content: copy(
                "Example price detail",
                "Beispiel für Preisdetails",
              ),
            },
            {
              id: "stock",
              label: copy("Stock", "Bestand"),
              content: copy(
                "Example stock detail",
                "Beispiel für Bestandsdetails",
              ),
            },
          ]}
        />
        <div className={styles.row}>
          <Button
            type="button"
            variant="secondary"
            ref={dialogTrigger}
            onClick={() => setOverlay("dialog")}
          >
            {copy("Open dialog", "Dialog öffnen")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            ref={sheetTrigger}
            onClick={() => setOverlay("sheet")}
          >
            {copy("Open drawer", "Drawer öffnen")}
          </Button>
        </div>
        {overlay === "dialog" && (
          <Modal
            title={copy("Example dialog", "Beispieldialog")}
            description={copy(
              "Use a modal for a short task that needs the user's focus.",
              "Ein Dialog bündelt die Aufmerksamkeit auf eine kurze Aufgabe.",
            )}
            closeLabel={copy("Close dialog", "Dialog schließen")}
            returnFocus={dialogTrigger}
            onClose={close}
          >
            <FormActions>
              <Button type="button" variant="secondary" onClick={close}>
                {copy("Cancel", "Abbrechen")}
              </Button>
              <Button type="button" variant="primary" onClick={close}>
                {copy("Done", "Fertig")}
              </Button>
            </FormActions>
          </Modal>
        )}
        <Sheet
          title={copy("Example drawer", "Beispiel-Drawer")}
          open={overlay === "sheet"}
          returnFocus={sheetTrigger}
          onClose={close}
          header={
            <IconButton
              type="button"
              variant="ghost"
              aria-label={copy("Close drawer", "Drawer schließen")}
              onClick={close}
            >
              <X aria-hidden />
            </IconButton>
          }
        >
          <p>
            {copy(
              "Use a drawer for supporting context beside the current workspace.",
              "Ein Drawer zeigt zusätzliche Informationen neben dem Arbeitsbereich.",
            )}
          </p>
          <Button type="button" variant="secondary" onClick={close}>
            {copy("Done", "Fertig")}
          </Button>
        </Sheet>
      </div>
    </Panel>
  );
}

function FeedbackExamples({ copy }: { copy: Copy }) {
  const [recovered, setRecovered] = useState(false);
  return (
    <Panel
      as="h3"
      title={copy("Status and feedback", "Status und Rückmeldungen")}
      data-catalog="feedback"
    >
      <div className={styles.stack}>
        <div className={styles.row}>
          <Badge tone="neutral">{copy("Neutral", "Neutral")}</Badge>
          <Badge tone="blue">{copy("Info", "Info")}</Badge>
          <Badge tone="success">{copy("Success", "Erfolg")}</Badge>
          <Badge tone="warning">{copy("Warning", "Warnung")}</Badge>
          <Badge tone="danger">{copy("Danger", "Fehler")}</Badge>
        </div>
        <div className={styles.row}>
          <Status value="active" label={copy("Active", "Aktiv")} />
          <Status value="draft" label={copy("Draft", "Entwurf")} />
          <Status value="blocked" label={copy("Blocked", "Gesperrt")} />
          <Status value="unknown" label={copy("Unknown", "Unbekannt")} />
        </div>
        <Alert kind="info">
          {copy(
            "Only synthetic data is shown here.",
            "Hier werden nur synthetische Daten angezeigt.",
          )}
        </Alert>
        <Alert kind="success">
          {copy("The example is ready.", "Das Beispiel ist bereit.")}
        </Alert>
        <Alert kind="warning">
          {copy(
            "Check the value before continuing.",
            "Prüfe den Wert, bevor du fortfährst.",
          )}
        </Alert>
        <Alert kind="error">
          {copy(
            "The example could not be saved.",
            "Das Beispiel konnte nicht gespeichert werden.",
          )}
        </Alert>
        <Loading
          label={copy("Loading results…", "Ergebnisse werden geladen…")}
        />
        <Skeleton />
        <Empty
          title={copy("No examples yet", "Noch keine Beispiele")}
          description={copy(
            "Empty states describe what is missing and how to continue.",
            "Ein Leerzustand benennt, was fehlt und wie es weitergeht.",
          )}
        >
          <Button asChild variant="secondary">
            <a href="#patterns">
              {copy("Explore patterns", "Layoutmuster erkunden")}
            </a>
          </Button>
        </Empty>
        {recovered ? (
          <Alert kind="success">
            {copy("Results restored.", "Ergebnisse wiederhergestellt.")}
          </Alert>
        ) : (
          <ErrorState
            title={copy(
              "Unable to load examples",
              "Beispiele konnten nicht geladen werden",
            )}
            description={copy(
              "Try loading this section again.",
              "Versuche, diesen Bereich erneut zu laden.",
            )}
            retryLabel={copy("Try again", "Erneut versuchen")}
            retry={() => setRecovered(true)}
          />
        )}
      </div>
    </Panel>
  );
}

export function ExampleCode({ children }: { children: string }) {
  return (
    <pre className={styles.snippet}>
      <code>{children}</code>
    </pre>
  );
}
