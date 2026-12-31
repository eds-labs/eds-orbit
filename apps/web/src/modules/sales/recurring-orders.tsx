"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import type { SalesOrderDraftView } from "../../../../../packages/schemas/src/sales-order-draft";
import type { SalesOrderList } from "../../../../../packages/schemas/src/sales-order-list";
import {
  salesRecurringConfirmInput,
  salesRecurringList,
  salesRecurringPeriod,
  salesRecurringPreview,
  salesRecurringPreviewInput,
  salesRecurringSaveInput,
  salesRecurringTemplate,
  type SalesRecurringList,
  type SalesRecurringPreview,
  type SalesRecurringTemplate,
} from "../../../../../packages/schemas/src/sales-recurring-orders";
import {
  salesRecurringOrdersStandardLayout,
  salesRecurringOrdersStatusId,
  salesRecurringOrdersStudioView,
} from "../../../../../packages/studio/src/sales-recurring-orders";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";

type Localize = (de: string, en: string) => string;
type TemplateState = SalesRecurringTemplate["status"];

const permission = "sales.settings";
const modalName = (L: Localize) =>
  L("Auftragsvorlage freigeben", "Approve order template");
const backfillName = (L: Localize) =>
  L("Verpassten Monat nachholen", "Backfill a missed month");
const process = (kind: SalesRecurringTemplate["processKind"], L: Localize) =>
  ({
    b2b: L("B2B", "B2B"),
    prepayment: L("Vorkasse", "Prepayment"),
    service: L("Dienstleistung", "Service"),
    direct_sale: L("Direktverkauf", "Direct sale"),
  })[kind];
const stateLabel = (state: TemplateState, L: Localize) =>
  ({
    active: L("Aktiv", "Active"),
    paused: L("Pausiert", "Paused"),
    withdrawn: L("Widerrufen", "Withdrawn"),
  })[state];

function errorMessage(error: unknown, L: Localize) {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return L(
        "Vorlage, Entwurf oder Freigabe wurde geändert. Prüfe den aktuellen Stand.",
        "The template, draft or approval has changed. Check its current state.",
      );
    if ([401, 403, 404].includes(error.status))
      return L(
        "Die Aktion ist für diesen Datensatz nicht verfügbar.",
        "The action is unavailable for this record.",
      );
    if (error.status === 422)
      return L(
        "Prüfe den gespeicherten Entwurf und den zulässigen Zeitraum der Vorlage.",
        "Check the saved draft and the template’s permitted dates.",
      );
  }
  return L(
    "Die Aktion konnte nicht bestätigt werden. Lade den aktuellen Stand.",
    "The action could not be confirmed. Reload the current state.",
  );
}

function orderLink(base: string, id: string) {
  return `${base}?${new URLSearchParams({ kind: "order", id })}`;
}

function TemplateProjection({
  template,
  L,
}: {
  template: SalesRecurringTemplate;
  L: Localize;
}) {
  return (
    <dl
      className="record-detail min-w-0"
      data-testid="sales-recurring-orders-projection"
    >
      <div>
        <dt>{L("Kunde und Währung", "Customer and currency")}</dt>
        <dd className="[overflow-wrap:anywhere]">
          {template.customerName} · {template.currency}
        </dd>
      </div>
      <div>
        <dt>{L("Prozessprofil", "Process profile")}</dt>
        <dd>{process(template.processKind, L)}</dd>
      </div>
      <div>
        <dt>{L("Zeitraum", "Date range")}</dt>
        <dd>
          <time dateTime={template.startsOn}>{template.startsOn}</time> –{" "}
          <time dateTime={template.endsOn}>{template.endsOn}</time>
        </dd>
      </div>
      <div>
        <dt>{L("Zeitplan", "Schedule")}</dt>
        <dd>
          {L(
            "Monatsletzter, 09:00 Uhr (Europe/Berlin)",
            "Last day of the month at 09:00 (Europe/Berlin)",
          )}
        </dd>
      </div>
    </dl>
  );
}

export function RecurringOrderSettings() {
  const { project, locale, revision } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { owner } = useFinanceAccess();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const api = `${financePath(project.id)}/sales`;
  const path = owner ? api + "/recurring-orders" : null;
  const resource = useResource<SalesRecurringList>(path);
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current !== revision) {
      seen.current = revision;
      resource.refresh();
    }
  }, [revision, resource.refresh]);

  const parsed =
    path && resource.path === path && !resource.error
      ? salesRecurringList.safeParse(resource.data)
      : null;
  const result = parsed?.success ? parsed.data : null;
  const active = result?.active === true;
  const studioEnabled = active && features?.studioSalesWorkspaces === true;
  const studio = useErpStudioLayout(
    project.id,
    studioEnabled,
    salesRecurringOrdersStudioView,
    locale,
    salesRecurringOrdersStandardLayout,
  );

  const scope = `${project.id}:${revision}`;
  if (!owner || !path || result?.active === false) return null;
  if (resource.errorPath === path && resource.error) {
    if ([401, 403, 404].includes(resource.error.status)) return null;
    return (
      <Alert kind="error">
        {errorMessage(resource.error, L)}{" "}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={resource.refresh}
        >
          {L("Neu laden", "Reload")}
        </Button>
      </Alert>
    );
  }
  if (parsed && !parsed.success)
    return <Alert kind="error">{errorMessage(undefined, L)}</Alert>;
  if (!result)
    return (
      <Loading
        label={L(
          "Auftragsvorlagen werden geladen …",
          "Loading order templates…",
        )}
      />
    );
  return (
    <RecurringTemplates
      key={scope}
      path={path}
      api={api}
      templates={result.items}
      reload={resource.refresh}
      orderBase={hrefOf("sales-record")}
      L={L}
      studio={studio}
      studioTools={
        <>
          <ErpStudioLayoutTools
            projectId={project.id}
            locale={locale}
            viewKey={salesRecurringOrdersStudioView.key}
            returnTo={query ? `${pathname}?${query}` : pathname}
            active={studio.active}
          />
          {studioEnabled && (
            <StudioProfilePicker projectId={project.id} locale={locale} />
          )}
        </>
      }
      locale={locale}
    />
  );
}

function RecurringTemplates({
  path,
  api,
  templates,
  reload,
  orderBase,
  L,
  studio,
  studioTools,
  locale,
}: {
  path: string;
  api: string;
  templates: SalesRecurringTemplate[];
  reload: () => void;
  orderBase: string;
  L: Localize;
  studio: ReturnType<typeof useErpStudioLayout>;
  studioTools: React.ReactNode;
  locale: "de" | "en";
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [modal, setModal] = useState<"create" | "revise" | "backfill" | null>(
    null,
  );
  const [notice, setNotice] = useState("");
  const [stateError, setStateError] = useState("");
  const [change, setChange] = useState<TemplateState | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const selected =
    templates.find(({ id }) => id === selectedId) ?? templates[0];

  async function changeState(
    template: SalesRecurringTemplate,
    status: TemplateState,
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setStateError("");
    setNotice("");
    try {
      await post(`${path}/${template.id}/state`, {
        expectedVersion: template.version,
        status,
      });
      setChange(null);
      setNotice(L("Vorlagenstatus gespeichert.", "Template status saved."));
      reload();
    } catch (error) {
      setStateError(errorMessage(error, L));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Wiederkehrende Aufträge", "Recurring orders")}
      data-testid="sales-recurring-orders"
    >
      <div className="flex flex-wrap items-center gap-ods-8">
        <h3 className="mr-auto [font-weight:var(--ods-weight-semibold)]">
          {L("Wiederkehrende Aufträge", "Recurring orders")}
        </h3>
        <Button type="button" size="sm" onClick={() => setModal("create")}>
          {L("Neue Auftragsvorlage", "New order template")}
        </Button>
        {studioTools}
      </div>
      {notice && <p role="status">{notice}</p>}
      {templates.length === 0 && (
        <p className="muted text-ods-label">
          {L(
            "Es gibt noch keine Auftragsvorlage.",
            "There are no order templates yet.",
          )}
        </p>
      )}
      {selected && (
        <div className="work-stack min-w-0">
          <label>
            <span>{L("Auftragsvorlage", "Order template")}</span>
            <Select
              density="compact"
              value={selected.id}
              onChange={(event) => {
                setSelectedId(event.currentTarget.value);
                setNotice("");
                setStateError("");
              }}
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.title}
                </option>
              ))}
            </Select>
          </label>
          <article
            data-testid="sales-recurring-order"
            className="work-stack min-w-0"
          >
            <div className="flex flex-wrap items-center gap-ods-8">
              <h4 className="min-w-0 [font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
                {selected.title}
              </h4>
              <Badge
                tone={selected.status === "active" ? "success" : "neutral"}
              >
                {stateLabel(selected.status, L)}
              </Badge>
              <span className="muted text-ods-label">
                {L("Version", "Version")} {selected.version}
              </span>
            </div>
            <StudioLayoutRuntime
              layout={studio.layout ?? salesRecurringOrdersStandardLayout()}
              view={salesRecurringOrdersStudioView}
              mode="view"
              canRead={() => false}
              canWrite={() => false}
              canReadComponent={(component) =>
                component.permission === permission
              }
              renderField={() => null}
              renderComponent={(_node, component) =>
                component.id === salesRecurringOrdersStatusId ? (
                  <TemplateProjection template={selected} L={L} />
                ) : null
              }
              locale={locale}
            />
            <div className="flex flex-wrap gap-ods-8">
              {selected.status !== "withdrawn" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setModal("revise")}
                >
                  {L("Neue Version freigeben", "Approve new revision")}
                </Button>
              )}
              {selected.status === "active" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void changeState(selected, "paused")}
                    disabled={busy}
                  >
                    {L("Vorlage pausieren", "Pause template")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setModal("backfill")}
                  >
                    {L("Verpassten Monat prüfen", "Preview missed month")}
                  </Button>
                </>
              )}
              {selected.status === "paused" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void changeState(selected, "active")}
                  disabled={busy}
                >
                  {L("Vorlage fortsetzen", "Resume template")}
                </Button>
              )}
              {selected.status !== "withdrawn" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setStateError("");
                    setChange("withdrawn");
                  }}
                >
                  {L("Vorlage widerrufen", "Withdraw template")}
                </Button>
              )}
            </div>
            {!change && stateError && <Alert kind="error">{stateError}</Alert>}
            {selected.periods.length > 0 && (
              <section
                className="work-stack min-w-0"
                aria-label={L(
                  "Erstellte Auftragsentwürfe",
                  "Generated order drafts",
                )}
              >
                <h5 className="[font-weight:var(--ods-weight-medium)]">
                  {L("Erstellte Auftragsentwürfe", "Generated order drafts")}
                </h5>
                <ul className="work-stack min-w-0">
                  {selected.periods.map((period) => (
                    <li
                      key={period.period}
                      className="flex flex-wrap items-center gap-ods-8"
                      data-testid="sales-recurring-order-period"
                    >
                      <AppLink
                        href={orderLink(orderBase, period.orderId)}
                        className="link"
                      >
                        {L("Entwurf", "Draft")} {period.period}
                      </AppLink>
                      <span className="muted text-ods-label">
                        {L("Vorlage", "Template")} {period.templateVersion} ·{" "}
                        {period.mode === "schedule"
                          ? L("Automatisch", "Scheduled")
                          : L("Nachgeholt", "Backfilled")}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </article>
        </div>
      )}
      {modal === "create" || (modal === "revise" && selected) ? (
        <TemplateApprovalDialog
          key={modal === "revise" ? selected?.id : "new"}
          existing={modal === "revise" ? selected : undefined}
          api={api}
          path={path}
          L={L}
          onClose={() => setModal(null)}
          onSuccess={(template) => {
            setSelectedId(template.id);
            setModal(null);
            setNotice(
              L("Vorlagenversion freigegeben.", "Template revision approved."),
            );
            reload();
          }}
        />
      ) : modal === "backfill" && selected ? (
        <BackfillDialog
          key={selected.id}
          template={selected}
          path={path}
          orderBase={orderBase}
          L={L}
          onClose={() => setModal(null)}
          onSuccess={() => {
            setModal(null);
            setNotice(
              L(
                "Nachträglicher Entwurf gespeichert.",
                "Backfilled draft saved.",
              ),
            );
            reload();
          }}
        />
      ) : null}
      {change === "withdrawn" && selected && (
        <Modal
          title={L("Vorlage widerrufen", "Withdraw template")}
          onClose={() => !busy && setChange(null)}
        >
          <div className="work-stack">
            <p>
              {L(
                "Diese Freigabe beenden? Bestehende Entwürfe bleiben verfügbar.",
                "End this approval? Existing drafts remain available.",
              )}
            </p>
            {stateError && <Alert kind="error">{stateError}</Alert>}
            <Button
              type="button"
              onClick={() => void changeState(selected, "withdrawn")}
              disabled={busy}
            >
              {L("Widerruf bestätigen", "Confirm withdrawal")}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function ReviewedTerms({
  currency,
  lines,
  totals,
  L,
}: Pick<SalesRecurringPreview, "currency" | "lines" | "totals"> & {
  L: Localize;
}) {
  return (
    <div className="work-stack min-w-0">
      <ul className="text-ods-label">
        {lines.map((line) => (
          <li key={line.id} className="[overflow-wrap:anywhere]">
            {line.description} · {line.quantity} {line.unit} · {line.unitNet}{" "}
            {currency}
          </li>
        ))}
      </ul>
      <dl className="record-detail min-w-0">
        <div>
          <dt>{L("Netto", "Net")}</dt>
          <dd>
            {totals.net} {currency}
          </dd>
        </div>
        <div>
          <dt>{L("Steuer", "Tax")}</dt>
          <dd>
            {totals.tax} {currency}
          </dd>
        </div>
        <div>
          <dt>{L("Brutto", "Gross")}</dt>
          <dd>
            {totals.gross} {currency}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function TemplateApprovalDialog({
  existing,
  api,
  path,
  L,
  onClose,
  onSuccess,
}: {
  existing?: SalesRecurringTemplate;
  api: string;
  path: string;
  L: Localize;
  onClose: () => void;
  onSuccess: (template: SalesRecurringTemplate) => void;
}) {
  const [id] = useState(() => existing?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(existing?.title ?? "");
  const [startsOn, setStartsOn] = useState(existing?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(existing?.endsOn ?? "");
  const [sourceId, setSourceId] = useState(existing?.sourceDraftId ?? "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const listPath =
    api +
    "/orders?" +
    new URLSearchParams({
      orderStatus: "draft",
      pageSize: "25",
      page: String(page),
      ...(search.trim() && { q: search.trim() }),
    });
  const list = useResource<SalesOrderList>(listPath);
  const listData = list.path === listPath && !list.loading ? list.data : null;
  const listError = list.errorPath === listPath ? list.error : null;
  const draftPath = sourceId ? `${api}/order-drafts/${sourceId}` : null;
  const draft = useResource<SalesOrderDraftView>(draftPath);
  const source =
    draftPath && draft.path === draftPath && !draft.loading && !draft.error
      ? draft.data
      : null;
  const items = (listData?.items ?? []).filter(
    ({ immediateSale }) => !immediateSale,
  );
  const outsidePage =
    sourceId && !items.some(({ id: itemId }) => itemId === sourceId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || source.immediateSale || pending.current) return;
    const input = salesRecurringSaveInput.safeParse({
      id,
      title,
      startsOn,
      endsOn,
      expectedVersion: existing?.version ?? 0,
      sourceDraftId: source.id,
      sourceDraftVersion: source.version,
      confirmed: true,
    });
    if (!input.success) {
      setError(
        L("Prüfe den Titel und den Zeitraum.", "Check the title and dates."),
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      onSuccess(salesRecurringTemplate.parse(await post(path, input.data)));
    } catch (issue) {
      setError(errorMessage(issue, L));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={modalName(L)} onClose={() => !busy && onClose()}>
      <form
        className="work-stack min-w-0"
        onSubmit={(event) => void submit(event)}
        data-testid="sales-recurring-orders-form"
      >
        <label>
          <span>{L("Vorlagenname", "Template name")}</span>
          <Input
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            maxLength={120}
            required
            disabled={busy}
          />
        </label>
        <label>
          <span>{L("Auftragsentwürfe suchen", "Find order drafts")}</span>
          <Input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.currentTarget.value);
              setPage(1);
            }}
            maxLength={160}
            disabled={busy}
          />
        </label>
        <label>
          <span>{L("Gespeicherter Auftragsentwurf", "Saved order draft")}</span>
          <Select
            density="compact"
            value={sourceId}
            required
            disabled={busy}
            onChange={(event) => setSourceId(event.currentTarget.value)}
          >
            <option value="">{L("Entwurf auswählen", "Choose a draft")}</option>
            {outsidePage && (
              <option value={sourceId}>
                {source?.reference ?? L("Gewählter Entwurf", "Selected draft")}
              </option>
            )}
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.orderNumber}
                {item.customerName && ` · ${item.customerName}`}
              </option>
            ))}
          </Select>
        </label>
        {listError && <p role="alert">{errorMessage(listError, L)}</p>}
        {listData && listData.total > listData.pageSize && (
          <div className="flex flex-wrap gap-ods-8">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page === 1 || busy}
              onClick={() => setPage(page - 1)}
            >
              {L("Vorherige Entwürfe", "Previous drafts")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page * listData.pageSize >= listData.total || busy}
              onClick={() => setPage(page + 1)}
            >
              {L("Weitere Entwürfe", "More drafts")}
            </Button>
          </div>
        )}
        {source && !source.immediateSale && (
          <section
            aria-label={L("Daten zur Freigabe", "Details for approval")}
            className="work-stack min-w-0"
          >
            <p className="text-ods-label [overflow-wrap:anywhere]">
              {source.customerName} · {source.currency} ·{" "}
              {source.processProfile?.label}
            </p>
            <ReviewedTerms
              currency={source.currency}
              lines={source.lines}
              totals={source.amounts.totals}
              L={L}
            />
          </section>
        )}
        {draftPath && draft.errorPath === draftPath && draft.error && (
          <p role="alert">{errorMessage(draft.error, L)}</p>
        )}
        <div className="grid gap-ods-12 orbit-shell-desktop:grid-cols-2">
          <label>
            <span>{L("Startdatum", "Start date")}</span>
            <Input
              required
              type="date"
              value={startsOn}
              max={endsOn || undefined}
              onChange={(event) => setStartsOn(event.currentTarget.value)}
              disabled={busy}
            />
          </label>
          <label>
            <span>{L("Enddatum", "End date")}</span>
            <Input
              required
              type="date"
              value={endsOn}
              min={startsOn || undefined}
              onChange={(event) => setEndsOn(event.currentTarget.value)}
              disabled={busy}
            />
          </label>
        </div>
        <p className="muted text-ods-label">
          {L(
            "Je ein Entwurf am Monatsletzten um 09:00 Uhr (Europe/Berlin). Die Freigabe speichert dich als Ausführungsberechtigten.",
            "One draft on the last day of the month at 09:00 (Europe/Berlin). Approval records you as the execution identity.",
          )}
        </p>
        {error && <Alert kind="error">{error}</Alert>}
        <Button
          type="submit"
          disabled={!source || Boolean(source.immediateSale) || busy}
        >
          {L("Vorlage freigeben", "Approve template")}
        </Button>
      </form>
    </Modal>
  );
}

function BackfillDialog({
  template,
  path,
  orderBase,
  L,
  onClose,
  onSuccess,
}: {
  template: SalesRecurringTemplate;
  path: string;
  orderBase: string;
  L: Localize;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [period, setPeriod] = useState("");
  const [preview, setPreview] = useState<SalesRecurringPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const templatePath = `${path}/${template.id}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const input = { period, expectedVersion: template.version };
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (preview) {
        const confirmed = salesRecurringConfirmInput.parse({
          ...input,
          confirmed: true,
          approvalHash: preview.approvalHash,
        });
        salesRecurringPeriod.parse(
          await post(templatePath + "/backfill", confirmed),
        );
        onSuccess();
      } else {
        const reviewed = salesRecurringPreviewInput.parse(input);
        setPreview(
          salesRecurringPreview.parse(
            await post(templatePath + "/backfill-preview", reviewed),
          ),
        );
      }
    } catch (issue) {
      setError(errorMessage(issue, L));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={backfillName(L)} onClose={() => !busy && onClose()}>
      <form
        className="work-stack min-w-0"
        onSubmit={(event) => void submit(event)}
      >
        <label>
          <span>{L("Verpasster Monat", "Missed month")}</span>
          <Input
            type="month"
            value={period}
            required
            disabled={busy}
            onChange={(event) => {
              setPeriod(event.currentTarget.value);
              setPreview(undefined);
              setError("");
            }}
          />
        </label>
        {preview && (
          <div aria-live="polite">
            <p className="[overflow-wrap:anywhere]">
              {preview.title} · {preview.customerName} · {preview.period}
            </p>
            <p
              className="muted text-ods-label"
              data-testid="sales-recurring-backfill-preview"
            >
              {L("Geplanter Termin", "Scheduled date")}{" "}
              <time dateTime={preview.scheduledAt}>
                {new Intl.DateTimeFormat(L("de-DE", "en-GB"), {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Europe/Berlin",
                }).format(new Date(preview.scheduledAt))}
              </time>{" "}
              · Europe/Berlin
            </p>
            <ReviewedTerms
              currency={preview.currency}
              lines={preview.lines}
              totals={preview.totals}
              L={L}
            />
            {preview.existing && (
              <AppLink
                href={orderLink(orderBase, preview.existing.orderId)}
                className="link"
              >
                {L("Vorhandenen Entwurf öffnen", "Open existing draft")}
              </AppLink>
            )}
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        {!preview?.existing && (
          <Button type="submit" disabled={busy}>
            {preview
              ? L("Geprüften Entwurf erstellen", "Create approved draft")
              : L("Vorschau laden", "Load preview")}
          </Button>
        )}
      </form>
    </Modal>
  );
}
