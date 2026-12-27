"use client";

import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  Input,
  Select,
} from "@/components/ui/primitives";
import { patch, post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  outputRuleInput,
  printDocumentKind,
  printFormat,
  printPaper,
  printState,
  printTemplate,
  type OutputRuleInput,
  type OutputRuleView,
  type PrintAck,
  type PrintDocumentKind,
  type PrintJobView,
  type PrintRouteInput,
  type PrintRouteView,
} from "../../../../../../packages/schemas/src/erp-document-output";
import { documentOutputPath } from "./output-fields";
import {
  workflowAction,
  workflowDate,
  workflowError,
  workflowReason,
  type Localize,
} from "./text";

const documents: Record<PrintDocumentKind, readonly [string, string]> = {
  delivery: ["Lieferschein", "Delivery note"],
  invoice: ["Rechnung", "Invoice"],
  confirmation: ["Auftragsbestätigung", "Order confirmation"],
  label: ["Versandetikett", "Shipping label"],
  pick_list: ["Kommissionierliste", "Pick list"],
};
const states: Record<PrintJobView["state"], readonly [string, string]> = {
  blocked: ["Blockiert", "Blocked"],
  queued: ["Wartet auf Übernahme", "Awaiting acceptance"],
  claimed: ["In Bearbeitung", "In progress"],
  accepted: ["Vom Executor übernommen", "Accepted by executor"],
  printed: ["Druck bestätigt", "Print confirmed"],
  failed: ["Fehlgeschlagen", "Failed"],
  unknown: ["Ergebnis unklar", "Result unknown"],
};

export function printJobStatus(state: string, L: Localize) {
  const result = printState.safeParse(state);
  return result.success ? L(...states[result.data]) : state;
}

type Props = {
  projectId: string;
  write: boolean;
  settings: boolean;
  finance: boolean;
  L: Localize;
  locale: string;
  selectedId?: string;
};

export function DocumentOutput({
  projectId,
  write,
  settings,
  finance,
  L,
  locale,
  selectedId,
}: Props) {
  const base = documentOutputPath(projectId);
  const [view, setView] = useState<"jobs" | "routes" | "rules">("jobs");
  return (
    <div className="work-stack min-w-0">
      <nav
        className="flex flex-wrap gap-ods-8"
        aria-label={L("Dokumentenausgabe", "Document output")}
      >
        <Button
          size="sm"
          variant={view === "jobs" ? "default" : "outline"}
          onClick={() => setView("jobs")}
        >
          {L("Druckaufträge", "Print jobs")}
        </Button>
        {settings && (
          <Button
            size="sm"
            variant={view === "routes" ? "default" : "outline"}
            onClick={() => setView("routes")}
          >
            {L("Druckerzuordnung", "Printer routing")}
          </Button>
        )}
        {settings && finance && (
          <Button
            size="sm"
            variant={view === "rules" ? "default" : "outline"}
            onClick={() => setView("rules")}
          >
            {L("Finance-Regeln", "Finance rules")}
          </Button>
        )}
      </nav>
      {view === "jobs" && (
        <Jobs
          base={base}
          L={L}
          locale={locale}
          write={write}
          settings={settings}
          selectedId={selectedId}
        />
      )}
      {view === "routes" && settings && <Routing base={base} L={L} />}
      {view === "rules" && settings && finance && <Rules base={base} L={L} />}
    </div>
  );
}

function Jobs({
  base,
  L,
  locale,
  write,
  settings,
  selectedId,
}: {
  base: string;
  L: Localize;
  locale: string;
  write: boolean;
  settings: boolean;
  selectedId?: string;
}) {
  const [before, setBefore] = useState("");
  const endpoint = selectedId
    ? `${base}/jobs?jobId=${encodeURIComponent(selectedId)}`
    : `${base}/jobs${before ? `?before=${encodeURIComponent(before)}` : ""}`;
  const jobs = useResource<PrintJobView[]>(endpoint);
  const [state, setState] = useState("");
  const selected = (jobs.data ?? []).filter(
    (job) => !state || job.state === state,
  );
  return (
    <section className="card work-stack min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-ods-8">
        <FieldLabel className="grid gap-ods-4">
          {L("Status", "Status")}
          <Select
            value={state}
            onChange={(e) => setState(e.currentTarget.value)}
          >
            <option value="">{L("Alle", "All")}</option>
            {printState.options.map((value) => (
              <option value={value} key={value}>
                {L(...states[value])}
              </option>
            ))}
          </Select>
        </FieldLabel>
        {before && (
          <Button variant="outline" size="sm" onClick={() => setBefore("")}>
            {L("Neueste", "Newest")}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={jobs.refresh}>
          {L("Aktualisieren", "Refresh")}
        </Button>
      </div>
      {jobs.error && <Alert kind="error">{workflowError(jobs.error, L)}</Alert>}
      {jobs.loading && (
        <p role="status">
          {L("Druckaufträge werden geladen.", "Loading print jobs.")}
        </p>
      )}
      {jobs.data && !selected.length && (
        <p>{L("Keine Druckaufträge gefunden.", "No print jobs found.")}</p>
      )}
      {selected.map((job) => (
        <Job
          key={job.id}
          {...{ job, base, L, locale, write, settings }}
          refresh={jobs.refresh}
        />
      ))}
      {!selectedId && jobs.data?.length === 100 && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setBefore(jobs.data?.at(-1)?.createdAt ?? "")}
        >
          {L("Ältere Aufträge", "Older jobs")}
        </Button>
      )}
    </section>
  );
}

function Job({
  job,
  base,
  L,
  locale,
  write,
  settings,
  refresh,
}: {
  job: PrintJobView;
  base: string;
  L: Localize;
  locale: string;
  write: boolean;
  settings: boolean;
  refresh: () => void;
}) {
  const mutation = useMutation(refresh);
  const { hrefOf } = useShell();
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState<"accepted" | "printed" | "failed">(
    "printed",
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const current = job.attempts.at(-1);
  const path = `${base}/jobs/${job.id}`;
  const browser = job.state === "claimed" && current?.executor === "browser";
  const canReconcile =
    settings && current && ["accepted", "unknown"].includes(job.state);
  const canReprint = write && ["printed", "failed"].includes(job.state);
  function confirm(value: PrintAck["outcome"]) {
    if (current)
      void mutation.run(() =>
        post(`${path}/ack`, { attemptId: current.id, outcome: value }),
      );
  }
  return (
    <details className="border-b pb-ods-8" open={browser || undefined}>
      <summary className="cursor-pointer">
        <span className="inline-flex flex-wrap items-center gap-ods-8">
          <strong>
            {L(...documents[job.kind])} · {job.reference}
          </strong>
          <Badge tone={job.errorCode ? "warning" : "blue"}>
            {L(...states[job.state])}
          </Badge>
          <span>{workflowDate(job.createdAt, locale)}</span>
        </span>
      </summary>
      <div className="work-stack pt-ods-8">
        <p>
          {[
            job.location.site,
            job.location.workplace,
            job.routing?.printer,
            job.routing?.paper?.toUpperCase(),
            job.routing &&
              L(`Kopien ${job.routing.copies}`, `Copies ${job.routing.copies}`),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {job.pickState && (
          <p>
            {job.pickState === "confirmed"
              ? L("Bestätigte Kommissionierung", "Confirmed picking")
              : L("Kommissioniervorschau", "Picking preview")}
          </p>
        )}
        {job.sourceVersion && (
          <p className="break-all text-ods-label">
            {L("Dokumentversion", "Document version")} · {job.sourceVersion}
          </p>
        )}
        {job.workflowRunId && (
          <AppLink
            href={`${hrefOf("sales-erp-workflows")}?run=${job.workflowRunId}`}
          >
            {L("Workflow-Ausführung öffnen", "Open workflow execution")}
          </AppLink>
        )}
        {job.errorCode && (
          <Alert kind="warning">{workflowReason(job.errorCode, L)}</Alert>
        )}
        {mutation.error && (
          <Alert kind="error">{workflowReason(mutation.error, L)}</Alert>
        )}
        {job.reprintReason && (
          <p>
            {L("Nachdruck", "Reprint")} · {job.reprintReason}
          </p>
        )}
        <div className="flex flex-wrap gap-ods-8">
          <Button size="sm" variant="outline" asChild>
            <a href={`/api${path}/pdf`} target="_blank" rel="noreferrer">
              {browser
                ? L("PDF öffnen und drucken", "Open PDF and print")
                : L("PDF öffnen", "Open PDF")}
            </a>
          </Button>
          {write && ["queued", "blocked"].includes(job.state) && (
            <Button
              size="sm"
              disabled={mutation.pending}
              onClick={() =>
                void mutation.run(() =>
                  post(`${path}/claim`, { executor: "browser" }),
                )
              }
            >
              {L("Browserdruck starten", "Start browser print")}
            </Button>
          )}
          {write &&
            !job.attempts.length &&
            ["blocked", "queued"].includes(job.state) && (
              <Button
                size="sm"
                variant="outline"
                disabled={mutation.pending}
                onClick={() =>
                  void mutation.run(() => post(`${path}/refresh-routing`, {}))
                }
              >
                {L("Druckerzuordnung neu prüfen", "Refresh printer routing")}
              </Button>
            )}
          {write && browser && (
            <>
              <Button
                size="sm"
                disabled={mutation.pending}
                onClick={() => confirm("printed")}
              >
                {L("Ausdruck bestätigen", "Confirm print")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={mutation.pending}
                onClick={() => confirm("unknown")}
              >
                {L("Ergebnis unklar", "Result unknown")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={mutation.pending}
                onClick={() => confirm("failed")}
              >
                {L("Druck sicher fehlgeschlagen", "Print confirmed failed")}
              </Button>
            </>
          )}
        </div>
        {(canReconcile || canReprint) && (
          <form
            className="flex flex-wrap items-end gap-ods-8"
            onSubmit={(event) => {
              event.preventDefault();
              void mutation.run(() =>
                canReconcile
                  ? post(`${path}/reconcile`, {
                      attemptId: current.id,
                      outcome,
                      reason,
                    })
                  : post(`${path}/reprint`, { requestId, reason }),
              );
            }}
          >
            {canReconcile && (
              <FieldLabel className="grid gap-ods-4">
                {L("Belegtes Ergebnis", "Verified outcome")}
                <Select
                  value={outcome}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    if (
                      value === "accepted" ||
                      value === "printed" ||
                      value === "failed"
                    )
                      setOutcome(value);
                  }}
                >
                  {(["printed", "accepted", "failed"] as const).map((value) => (
                    <option key={value} value={value}>
                      {L(...states[value])}
                    </option>
                  ))}
                </Select>
              </FieldLabel>
            )}
            <FieldLabel className="grid gap-ods-4">
              {L("Begründung", "Reason")}
              <Input
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
                minLength={3}
                maxLength={300}
                required
              />
            </FieldLabel>
            <Button
              size="sm"
              variant="outline"
              type="submit"
              disabled={mutation.pending}
            >
              {canReconcile
                ? L("Ergebnis abgleichen", "Reconcile outcome")
                : L("Nachdruck anlegen", "Create reprint")}
            </Button>
          </form>
        )}
        {job.attempts.length > 0 && (
          <ul className="grid gap-ods-4">
            {job.attempts.map((attempt) => (
              <li key={attempt.id}>
                {L(...states[attempt.state])} ·{" "}
                {attempt.executor === "browser"
                  ? L("Browser", "Browser")
                  : L("Test-Executor", "Test executor")}
                {" · "}
                {workflowDate(
                  attempt.reconciledAt ?? attempt.recordedAt ?? attempt.at,
                  locale,
                )}
                {attempt.receipt && <> · {attempt.receipt}</>}
                {attempt.reconciliationReason && (
                  <> · {attempt.reconciliationReason}</>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

const initialRoute: PrintRouteInput = {
  document: "delivery",
  site: "",
  printer: "",
  format: "pdf",
  paper: "a4",
  copies: 1,
  template: "native",
  available: true,
};

function Routing({ base, L }: { base: string; L: Localize }) {
  const routes = useResource<PrintRouteView[]>(`${base}/routes`);
  const [edit, setEdit] = useState<PrintRouteView>();
  const [route, setRoute] = useState(initialRoute);
  const mutation = useMutation(routes.refresh);
  const [copies, setCopies] = useState("1");
  function reset(row?: PrintRouteView) {
    setEdit(row);
    setRoute(row?.route ?? initialRoute);
    setCopies(String(row?.route.copies ?? 1));
    mutation.clear();
  }
  return (
    <section className="card work-stack min-w-0">
      <h2 className="text-ods-label">
        {L("Druckerzuordnung", "Printer routing")}
      </h2>
      <p>
        {L(
          "Eine Zuordnung für den Arbeitsplatz hat Vorrang. Ohne Arbeitsplatz-Zuordnung gilt die Zuordnung des Standorts.",
          "Workstation routing takes precedence. Jobs without a workstation match use the site route.",
        )}
      </p>
      {routes.error && (
        <Alert kind="error">{workflowError(routes.error, L)}</Alert>
      )}
      <ul className="grid gap-ods-4">
        {routes.data?.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-ods-8 border-b pb-ods-4"
          >
            <span>
              {L(...documents[row.route.document])} ·{" "}
              {[row.route.site, row.route.workplace, row.route.printer]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <Button size="sm" variant="outline" onClick={() => reset(row)}>
              {L("Bearbeiten", "Edit")}
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="work-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const value = { ...route, copies: Number(copies) };
          void mutation
            .run(() =>
              edit
                ? patch(`${base}/routes/${edit.id}`, {
                    route: value,
                    expectedRevision: edit.revision,
                  })
                : post(`${base}/routes`, value),
            )
            .then((result) => {
              if (result) reset();
            });
        }}
      >
        <div className="grid gap-ods-8 orbit-shipment-parcel-wide:grid-cols-2">
          <FieldLabel className="grid gap-ods-4">
            {L("Dokument", "Document")}
            <Select
              value={route.document}
              onChange={(e) =>
                setRoute({
                  ...route,
                  document: printDocumentKind.parse(e.currentTarget.value),
                  template: "native",
                })
              }
            >
              {printDocumentKind.options.map((kind) => (
                <option key={kind} value={kind}>
                  {L(...documents[kind])}
                </option>
              ))}
            </Select>
          </FieldLabel>
          {(
            [
              ["site", "Standort", "Site"],
              [
                "workplace",
                "Arbeitsplatz (optional)",
                "Workstation (optional)",
              ],
              ["printer", "Drucker", "Printer"],
            ] as const
          ).map(([field, de, en]) => (
            <FieldLabel key={field} className="grid gap-ods-4">
              {L(de, en)}
              <Input
                required={field !== "workplace"}
                maxLength={100}
                value={route[field] ?? ""}
                onChange={(e) =>
                  setRoute({
                    ...route,
                    [field]:
                      e.currentTarget.value ||
                      (field === "workplace" ? undefined : ""),
                  })
                }
              />
            </FieldLabel>
          ))}
          <FieldLabel className="grid gap-ods-4">
            {L("Ausgabeformat", "Output format")}
            <Select
              value={route.format}
              onChange={(e) =>
                setRoute({
                  ...route,
                  format: printFormat.parse(e.currentTarget.value),
                })
              }
            >
              <option value="pdf">PDF</option>
              <option value="zpl" disabled>
                {L("ZPL (später)", "ZPL (future)")}
              </option>
            </Select>
          </FieldLabel>
          <FieldLabel className="grid gap-ods-4">
            {L("Papierformat", "Paper")}
            <Select
              value={route.paper}
              onChange={(e) =>
                setRoute({
                  ...route,
                  paper: printPaper.parse(e.currentTarget.value),
                })
              }
            >
              {printPaper.options.map((paper) => (
                <option key={paper} value={paper}>
                  {paper.replace("label_", "").toUpperCase()}
                </option>
              ))}
            </Select>
          </FieldLabel>
          <FieldLabel className="grid gap-ods-4">
            {L("Kopien", "Copies")}
            <Input
              required
              type="number"
              min={1}
              max={10}
              value={copies}
              onChange={(e) => setCopies(e.currentTarget.value)}
            />
          </FieldLabel>
          <FieldLabel className="grid gap-ods-4">
            {L("Dokumentenvorlage", "Document template")}
            <Select
              value={route.template}
              onChange={(e) =>
                setRoute({
                  ...route,
                  template: printTemplate.parse(e.currentTarget.value),
                })
              }
            >
              <option value="native">
                {L("Originalvorlage", "Original template")}
              </option>
              {route.document === "pick_list" && (
                <option value="pick_compact">
                  {L("Kompakte Kommissionierliste", "Compact pick list")}
                </option>
              )}
            </Select>
          </FieldLabel>
        </div>
        <FieldLabel className="flex items-center gap-ods-8">
          <input
            type="checkbox"
            checked={route.available}
            onChange={(e) =>
              setRoute({ ...route, available: e.currentTarget.checked })
            }
          />
          {L("Drucker verfügbar", "Printer available")}
        </FieldLabel>
        {mutation.error && (
          <Alert kind="error">{workflowReason(mutation.error, L)}</Alert>
        )}
        <div className="flex gap-ods-8">
          <Button type="submit" disabled={mutation.pending}>
            {edit
              ? L("Zuordnung speichern", "Save route")
              : L("Zuordnung anlegen", "Create route")}
          </Button>
          {edit && (
            <Button type="button" variant="outline" onClick={() => reset()}>
              {L("Abbrechen", "Cancel")}
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}

const financeActions = [
  "issue_invoice",
  "email_invoice",
  "email_confirmation",
  "email_delivery",
] as const;
type Choice = { id: string; label: string };
type RuleOptions = {
  issuers: Choice[];
  senders: Choice[];
  shippingMethods: Choice[];
};

function Rules({ base, L }: { base: string; L: Localize }) {
  const rules = useResource<OutputRuleView[]>(`${base}/rules`);
  const options = useResource<RuleOptions>(`${base}/rule-options`);
  const mutation = useMutation(rules.refresh);
  const [action, setAction] =
    useState<OutputRuleInput["action"]>("issue_invoice");
  const [feedback, setFeedback] = useState("");
  const [activation, setActivation] = useState<string>();
  const isIssue = action === "issue_invoice";

  return (
    <section className="card work-stack">
      <h2 className="text-ods-label">{L("Finance-Regeln", "Finance rules")}</h2>
      {rules.error && (
        <Alert kind="error">{workflowError(rules.error, L)}</Alert>
      )}
      {options.error && (
        <Alert kind="error">{workflowError(options.error, L)}</Alert>
      )}
      {mutation.error && (
        <Alert kind="error">{workflowReason(mutation.error, L)}</Alert>
      )}
      {feedback && <Alert kind="warning">{feedback}</Alert>}
      <ul className="grid gap-ods-8">
        {rules.data?.map(({ id, rule, revision, active }) => (
          <li
            key={id}
            className="flex flex-wrap items-center justify-between gap-ods-8 border-b pb-ods-8"
          >
            <span>
              {rule.name} · {workflowAction(rule.action, L)} ·{" "}
              {active ? L("Aktiv", "Active") : L("Inaktiv", "Inactive")}
            </span>
            <div className="flex gap-ods-8">
              <Button
                size="sm"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => {
                  if (!active && activation !== id) {
                    setActivation(id);
                    return;
                  }
                  void mutation
                    .run(() =>
                      post(`${base}/rules/${id}/state`, {
                        expectedRevision: revision,
                        active: !active,
                      }),
                    )
                    .then((result) => {
                      if (result) setActivation(undefined);
                    });
                }}
              >
                {active
                  ? L("Pausieren", "Pause")
                  : activation === id
                    ? L(
                        "Automatische Aktion ausdrücklich freigeben",
                        "Authorize automatic action",
                      )
                    : L("Aktivieren", "Activate")}
              </Button>
              {activation === id && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setActivation(undefined)}
                >
                  {L("Abbrechen", "Cancel")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <form
        className="work-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const values = new FormData(form);
          const value = (key: string) =>
            String(values.get(key) ?? "").trim() || undefined;
          const parsed = outputRuleInput.safeParse({
            name: value("name"),
            action,
            shippingMethodId: value("shipping"),
            ...(isIssue
              ? { issuerReleaseId: value("issuer") }
              : {
                  mail: {
                    senderId: value("sender"),
                    recipient: value("recipient"),
                    language: value("language"),
                    template: value("template"),
                    attachment: value("attachment"),
                  },
                }),
          });
          if (!parsed.success) {
            setFeedback(
              L(
                "Bitte die Pflichtfelder der Regel ausfüllen.",
                "Complete the required rule fields.",
              ),
            );
            return;
          }
          setFeedback("");
          void mutation
            .run(() => post(`${base}/rules`, parsed.data))
            .then((result) => {
              if (result) form.reset();
            });
        }}
      >
        <div className="grid gap-ods-8 orbit-shipment-parcel-wide:grid-cols-2">
          <FieldLabel className="grid gap-ods-4">
            {L("Name", "Name")}
            <Input name="name" required maxLength={100} />
          </FieldLabel>
          <FieldLabel className="grid gap-ods-4">
            {L("Aktion", "Action")}
            <Select
              value={action}
              onChange={(e) => {
                const next = financeActions.find(
                  (item) => item === e.currentTarget.value,
                );
                if (next) setAction(next);
              }}
            >
              {financeActions.map((item) => (
                <option key={item} value={item}>
                  {workflowAction(item, L)}
                </option>
              ))}
            </Select>
          </FieldLabel>
          <ChoiceField
            name="shipping"
            title={L("Versandart", "Shipping method")}
            choices={options.data?.shippingMethods}
            empty={L("Alle", "All")}
          />
          {isIssue ? (
            <ChoiceField
              name="issuer"
              title={L(
                "Freigegebener Rechnungsaussteller",
                "Approved invoice issuer",
              )}
              choices={options.data?.issuers}
              empty={L("Auswählen", "Select")}
              required
            />
          ) : (
            <>
              <ChoiceField
                name="sender"
                title={L(
                  "Verifiziertes Sales-Postfach",
                  "Verified Sales mailbox",
                )}
                choices={options.data?.senders}
                empty={L("Auswählen", "Select")}
                required
              />
              <FieldLabel className="grid gap-ods-4">
                {L(
                  "Empfänger auf CRM-Adresse einschränken (optional)",
                  "Restrict recipient to a CRM address (optional)",
                )}
                <Input name="recipient" type="email" />
              </FieldLabel>
              <FieldLabel className="grid gap-ods-4">
                {L("Sprache", "Language")}
                <Select name="language">
                  <option value="document">
                    {L("Belegsprache", "Document language")}
                  </option>
                  <option value="de">Deutsch</option>
                  <option value="en">English</option>
                </Select>
              </FieldLabel>
              <FieldLabel className="grid gap-ods-4">
                {L("E-Mail-Vorlage", "Email template")}
                <Select name="template">
                  <option value="configured">
                    {L("Sales-Vorlage", "Sales template")}
                  </option>
                  <option value="standard">
                    {L("Standardtext", "Standard text")}
                  </option>
                </Select>
              </FieldLabel>
              <FieldLabel className="grid gap-ods-4">
                {L("Anhänge", "Attachments")}
                <Select name="attachment">
                  <option value="pdf">PDF</option>
                  {action === "email_invoice" && (
                    <option value="pdf_and_xrechnung">PDF + XRechnung</option>
                  )}
                </Select>
              </FieldLabel>
            </>
          )}
        </div>
        <div>
          <Button type="submit" disabled={mutation.pending}>
            {L("Inaktive Regel anlegen", "Create inactive rule")}
          </Button>
        </div>
      </form>
    </section>
  );
}

function ChoiceField({
  name,
  title,
  choices,
  empty,
  required,
}: {
  name: string;
  title: string;
  choices?: Choice[];
  empty: string;
  required?: boolean;
}) {
  return (
    <FieldLabel className="grid gap-ods-4">
      {title}
      <Select name={name} defaultValue="" required={required}>
        <option value="">{empty}</option>
        {choices?.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </Select>
    </FieldLabel>
  );
}
