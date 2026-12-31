"use client";

import { useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import { ErpPageStar } from "@/platform/erp/workspace";
import {
  orderReviewRuleInput,
  orderReviewRuleTestInput,
  orderReviewScenario,
  orderReviewSourceKind,
  type OrderReviewConditions,
  type OrderReviewRule,
  type OrderReviewRuleTest,
  type OrderReviewScope,
} from "../../../../../packages/schemas/src/sales-order-review";
import type { SalesOrderListItem } from "../../../../../packages/schemas/src/sales-order-list";
import { financePath } from "./api";
import { useFinanceAccess } from "./access";
import { OrderReviewReasons } from "./order-review-queue";
import {
  orderReviewError,
  orderReviewRulesPath,
  orderReviewSourceName,
  type ReviewLocalize,
} from "./order-review-text";
import { PaymentConditionChoice } from "./payment-condition-choice";
import { orderListReference } from "./order-reference";
import { SalesSearchPicker } from "./sales-search-picker";

const scopeLabels = {
  project: ["Projektstandard", "Project default"],
  source_type: ["Quelltyp", "Source type"],
  shop: ["Shop", "Shop"],
  marketplace: ["Marktplatz", "Marketplace"],
  source: ["Konkrete Auftragsquelle", "Specific order source"],
} as const satisfies Record<
  OrderReviewScope["kind"],
  readonly [string, string]
>;
const scenarioLabels = {
  valid: ["Vollständiger Auftrag", "Complete order"],
  missing_address: ["Lieferadresse fehlt", "Missing delivery address"],
  unpaid: ["Zahlung ausstehend", "Payment pending"],
  unmapped: ["Artikelzuordnung fehlt", "Missing item mapping"],
  short_stock: ["Bestand reicht nicht aus", "Stock shortage"],
  blocked: ["Kunde oder Auftrag gesperrt", "Customer or order on hold"],
  price_mismatch: ["Preis weicht ab", "Price differs"],
  tax_mismatch: ["Steuerangaben weichen ab", "Tax details differ"],
  shipping_method_missing: ["Versandart fehlt", "Missing shipping method"],
  discount_pending: ["Rabattfreigabe ausstehend", "Discount approval pending"],
} as const;
const ruleStates = {
  draft: ["Entwurf", "Draft"],
  active: ["Aktiv", "Active"],
  paused: ["Pausiert", "Paused"],
} as const;
type RuleList = { items: OrderReviewRule[] };
type ScopeKind = OrderReviewScope["kind"];
type Payments = NonNullable<OrderReviewConditions["payments"]>;
type Scenario = (typeof orderReviewScenario.options)[number];

function scopeName(scope: OrderReviewScope, L: ReviewLocalize) {
  const title = L(scopeLabels[scope.kind][0], scopeLabels[scope.kind][1]);
  if (scope.kind === "project") return title;
  if (scope.kind === "source_type")
    return `${title} · ${orderReviewSourceName(scope.key, L)}`;
  return `${title} · ${scope.key}`;
}

export function SalesOrderReviewRules() {
  const { locale, project } = useWorkspace();
  const { features } = useShell();
  const { owner } = useFinanceAccess();
  const L: ReviewLocalize = (de, en) => (locale === "de" ? de : en);
  return (
    <div className="work-stack min-w-0">
      <PageHead
        title={L("Auftragsprüfung", "Order review rules")}
        description=""
      >
        <ErpPageStar />
      </PageHead>
      {features?.salesOrderReview !== true || !owner ? (
        <Alert>
          {L(
            "Die Einstellungen zur Auftragsprüfung sind für dich nicht verfügbar.",
            "Order review settings are unavailable to you.",
          )}
        </Alert>
      ) : (
        <RuleWorkspace key={project.id} projectId={project.id} L={L} />
      )}
    </div>
  );
}

function RuleWorkspace({
  projectId,
  L,
}: {
  projectId: string;
  L: ReviewLocalize;
}) {
  const base = orderReviewRulesPath(projectId);
  const resource = useResource<RuleList>(base);
  const [selected, setSelected] = useState<OrderReviewRule>();
  const [dirty, setDirty] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const list =
    resource.path === base && !resource.loading ? resource.data : null;

  function open(rule?: OrderReviewRule) {
    setSelected(rule);
    setFormKey((value) => value + 1);
    setDirty(false);
  }

  return (
    <div className="grid min-w-0 items-start gap-ods-16 orbit-sales-review-split:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
      <section
        className="card work-stack min-w-0"
        aria-label={L("Regelversionen", "Rule versions")}
      >
        <div className="flex flex-wrap items-center justify-between gap-ods-8">
          <h2 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Regelversionen", "Rule versions")}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={dirty}
            onClick={() => open()}
          >
            {L("Neue Regel", "New rule")}
          </Button>
        </div>
        {resource.errorPath === base ? (
          <Alert kind="error">
            {orderReviewError(resource.error, L)}{" "}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={resource.refresh}
            >
              {L("Erneut versuchen", "Try again")}
            </Button>
          </Alert>
        ) : !list ? (
          <Loading label={L("Regeln werden geladen …", "Loading rules…")} />
        ) : list.items.length ? (
          <ul className="grid gap-ods-8">
            {list.items.map((rule) => (
              <li key={rule.id}>
                <button
                  className="row-button w-full rounded-ods-control border p-ods-8 text-start break-words [overflow-wrap:anywhere]"
                  type="button"
                  disabled={dirty}
                  aria-pressed={selected?.id === rule.id}
                  onClick={() => open(rule)}
                >
                  <span className="block">{scopeName(rule.scope, L)}</span>
                  <span className="block text-ods-body muted">
                    {L(ruleStates[rule.state][0], ruleStates[rule.state][1])} ·{" "}
                    {L("Version", "Version")} {rule.version}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            title={L("Noch keine Regeln gespeichert", "No rules saved yet")}
          />
        )}
      </section>
      <RuleEditor
        key={formKey}
        base={base}
        projectId={projectId}
        initial={selected}
        onDirty={setDirty}
        onDiscard={() => open(selected)}
        onSaved={(rule) => {
          open(rule);
          resource.refresh();
        }}
        L={L}
      />
    </div>
  );
}

function RuleEditor({
  base,
  projectId,
  initial,
  onDirty,
  onDiscard,
  onSaved,
  L,
}: {
  base: string;
  projectId: string;
  initial?: OrderReviewRule;
  onDirty: (dirty: boolean) => void;
  onDiscard: () => void;
  onSaved: (rule: OrderReviewRule) => void;
  L: ReviewLocalize;
}) {
  const [scopeKind, setScopeKind] = useState<ScopeKind>(
    initial?.scope.kind ?? "project",
  );
  const [key, setKey] = useState(
    initial && "key" in initial.scope ? initial.scope.key : "",
  );
  const [conditions, setConditions] = useState<OrderReviewConditions>(
    initial?.conditions ?? {},
  );
  const [preview, setPreview] = useState<OrderReviewRuleTest>();
  const [testMode, setTestMode] = useState<"scenario" | "order">("scenario");
  const [scenario, setScenario] = useState<Scenario>("valid");
  const [pickedOrder, setPickedOrder] = useState<SalesOrderListItem>();
  const mutation = useMutation();
  const payload = {
    scope:
      scopeKind === "project"
        ? { kind: scopeKind }
        : { kind: scopeKind, key: key.trim() },
    conditions,
    expectedVersion: initial?.version ?? 0,
  };
  const draft = orderReviewRuleInput.safeParse(payload);
  const dirty =
    scopeKind !== (initial?.scope.kind ?? "project") ||
    key !== (initial && "key" in initial.scope ? initial.scope.key : "") ||
    JSON.stringify(conditions) !== JSON.stringify(initial?.conditions ?? {});

  function updateConditions<K extends keyof OrderReviewConditions>(
    field: K,
    value: OrderReviewConditions[K],
  ) {
    const next = { ...conditions, [field]: value };
    setConditions(next);
    onDirty(
      scopeKind !== (initial?.scope.kind ?? "project") ||
        key !== (initial && "key" in initial.scope ? initial.scope.key : "") ||
        JSON.stringify(next) !== JSON.stringify(initial?.conditions ?? {}),
    );
    setPreview(undefined);
  }

  async function run<T>(task: () => Promise<T>) {
    return mutation.run(async () => {
      try {
        return await task();
      } catch (error) {
        throw new Error(orderReviewError(error, L));
      }
    });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.success || (initial && !dirty)) return;
    void run(async () =>
      onSaved(await post<OrderReviewRule>(base, draft.data)),
    );
  }

  function test() {
    const parsed = orderReviewRuleTestInput.safeParse({
      scope: payload.scope,
      conditions,
      ...(testMode === "scenario"
        ? { scenario }
        : { orderId: pickedOrder?.id }),
    });
    if (!parsed.success) return;
    setPreview(undefined);
    void run(async () =>
      setPreview(await post<OrderReviewRuleTest>(`${base}/test`, parsed.data)),
    );
  }

  function transition(action: "publish" | "pause") {
    if (!initial || dirty) return;
    void run(async () =>
      onSaved(
        await post<OrderReviewRule>(`${base}/${initial.id}/${action}`, {
          expectedVersion: initial.version,
        }),
      ),
    );
  }

  function alterPayment(index: number, entry: Payments[number] | null) {
    const next = [...(conditions.payments ?? [])];
    if (entry) next[index] = entry;
    else next.splice(index, 1);
    updateConditions("payments", next);
  }

  const inherit = L("Geerbte Regel", "Inherit policy");

  return (
    <section
      className="card work-stack min-w-0"
      aria-label={L("Regel bearbeiten und testen", "Edit and test rule")}
    >
      <form
        className="work-stack min-w-0"
        onSubmit={save}
        aria-label={L("Regel bearbeiten", "Edit rule")}
      >
        <h2 className="[font-weight:var(--ods-weight-semibold)] break-words [overflow-wrap:anywhere]">
          {initial ? scopeName(initial.scope, L) : L("Neue Regel", "New rule")}
        </h2>
        <div className="grid min-w-0 gap-ods-12 orbit-sales-review-fields-wide:grid-cols-2">
          <label className="grid gap-ods-4">
            {L("Geltungsbereich", "Scope")}
            <Select
              density="compact"
              value={scopeKind}
              disabled={Boolean(initial) || mutation.pending}
              onChange={(event) => {
                setScopeKind(event.currentTarget.value as ScopeKind);
                setKey("");
                setPreview(undefined);
                onDirty(true);
              }}
            >
              {Object.entries(scopeLabels).map(([kind, names]) => (
                <option value={kind} key={kind}>
                  {L(names[0], names[1])}
                </option>
              ))}
            </Select>
          </label>
          {scopeKind === "source_type" && (
            <label className="grid gap-ods-4">
              {L("Quelltyp", "Source type")}
              <Select
                density="compact"
                value={key}
                required
                disabled={Boolean(initial) || mutation.pending}
                onChange={(event) => {
                  setKey(event.currentTarget.value);
                  setPreview(undefined);
                  onDirty(true);
                }}
              >
                <option value="">
                  {L("Quelltyp wählen", "Select source type")}
                </option>
                {orderReviewSourceKind.options.map((kind) => (
                  <option key={kind} value={kind}>
                    {orderReviewSourceName(kind, L)}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {scopeKind !== "project" && scopeKind !== "source_type" && (
            <label className="grid gap-ods-4 min-w-0">
              {L("Quellen-ID (UUID)", "Source ID (UUID)")}
              <Input
                value={key}
                required
                maxLength={36}
                disabled={Boolean(initial) || mutation.pending}
                onChange={(event) => {
                  setKey(event.currentTarget.value);
                  setPreview(undefined);
                  onDirty(true);
                }}
              />
            </label>
          )}
          <label className="grid gap-ods-4">
            {L("Freigabemodus", "Release mode")}
            <Select
              density="compact"
              value={conditions.mode ?? ""}
              disabled={mutation.pending}
              onChange={(event) =>
                updateConditions(
                  "mode",
                  (event.currentTarget.value ||
                    undefined) as OrderReviewConditions["mode"],
                )
              }
            >
              <option value="">{inherit}</option>
              <option value="review">
                {L("Manuelle Prüfung", "Manual review")}
              </option>
              <option value="automatic">
                {L("Automatische Freigabe", "Automatic release")}
              </option>
            </Select>
          </label>
          <label className="grid gap-ods-4">
            {L("Bestand", "Stock")}
            <Select
              density="compact"
              value={conditions.stock ?? ""}
              disabled={mutation.pending}
              onChange={(event) =>
                updateConditions(
                  "stock",
                  (event.currentTarget.value ||
                    undefined) as OrderReviewConditions["stock"],
                )
              }
            >
              <option value="">{inherit}</option>
              <option value="full">
                {L("Vollständiger Bestand erforderlich", "Require full stock")}
              </option>
              <option value="backorder">
                {L("Rückstand zulassen", "Allow backorder")}
              </option>
            </Select>
          </label>
          <label className="grid gap-ods-4">
            {L("Teillieferung", "Partial delivery")}
            <Select
              density="compact"
              value={
                conditions.partialDelivery === undefined
                  ? ""
                  : String(conditions.partialDelivery)
              }
              disabled={mutation.pending}
              onChange={(event) => {
                const { value } = event.currentTarget;
                updateConditions(
                  "partialDelivery",
                  value ? value === "true" : undefined,
                );
              }}
            >
              <option value="">{inherit}</option>
              <option value="true">
                {L("Teillieferung erlauben", "Allow partial delivery")}
              </option>
              <option value="false">
                {L(
                  "Vollständige Lieferung verlangen",
                  "Require a full delivery",
                )}
              </option>
            </Select>
          </label>
        </div>
        <fieldset className="work-stack min-w-0">
          <legend className="[font-weight:var(--ods-weight-semibold)]">
            {L("Zahlungsarten", "Payment methods")}
          </legend>
          <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
            <input
              type="checkbox"
              checked={conditions.payments !== undefined}
              disabled={mutation.pending}
              onChange={(event) =>
                updateConditions(
                  "payments",
                  event.currentTarget.checked ? [] : undefined,
                )
              }
            />
            {L(
              "Zahlungsarten für diese Regel festlegen",
              "Set payment methods for this rule",
            )}
          </label>
          {conditions.payments?.map((payment, index) => (
            <div
              className="grid min-w-0 items-start gap-ods-8 orbit-sales-review-fields-wide:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
              key={index}
            >
              <PaymentConditionChoice
                projectId={projectId}
                kind="method"
                value={payment.methodId}
                label={L(
                  `Zahlungsart ${index + 1}`,
                  `Payment method ${index + 1}`,
                )}
                change={
                  mutation.pending
                    ? undefined
                    : (methodId) =>
                        alterPayment(index, { ...payment, methodId })
                }
                L={L}
              />
              <label className="grid gap-ods-4">
                {L("Zahlungsprüfung", "Payment check")}
                <Select
                  density="compact"
                  value={payment.kind}
                  disabled={mutation.pending}
                  onChange={(event) =>
                    alterPayment(index, {
                      ...payment,
                      kind: event.currentTarget
                        .value as Payments[number]["kind"],
                    })
                  }
                >
                  <option value="prepaid">
                    {L("Verifizierte Vorauszahlung", "Verified prepayment")}
                  </option>
                  <option value="invoice">{L("Rechnung", "Invoice")}</option>
                  <option value="cod">
                    {L("Nachnahme", "Cash on delivery")}
                  </option>
                </Select>
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={mutation.pending}
                onClick={() => alterPayment(index, null)}
              >
                {L("Entfernen", "Remove")}
              </Button>
            </div>
          ))}
          {conditions.payments !== undefined && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={mutation.pending || conditions.payments.length >= 100}
              onClick={() =>
                updateConditions("payments", [
                  ...(conditions.payments ?? []),
                  { methodId: "", kind: "prepaid" },
                ])
              }
            >
              {L("Zahlungsart hinzufügen", "Add payment method")}
            </Button>
          )}
        </fieldset>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className="flex flex-wrap gap-ods-8">
          <Button
            type="submit"
            disabled={
              !draft.success || mutation.pending || Boolean(initial && !dirty)
            }
          >
            {L("Regelentwurf speichern", "Save rule draft")}
          </Button>
          {dirty && (
            <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>
              {L("Änderungen verwerfen", "Discard changes")}
            </Button>
          )}
          {(initial?.state === "draft" || initial?.state === "paused") && (
            <Button
              type="button"
              variant="outline"
              disabled={dirty || mutation.pending}
              onClick={() => transition("publish")}
            >
              {initial.state === "paused"
                ? L("Regel reaktivieren", "Reactivate rule")
                : L("Regel aktivieren", "Activate rule")}
            </Button>
          )}
          {initial?.state === "active" && (
            <Button
              type="button"
              variant="outline"
              disabled={dirty || mutation.pending}
              onClick={() => transition("pause")}
            >
              {L("Regel pausieren", "Pause rule")}
            </Button>
          )}
        </div>
      </form>
      <section
        className="work-stack min-w-0 border-t pt-ods-12"
        aria-label={L("Regeltest", "Rule test")}
      >
        <h3 className="[font-weight:var(--ods-weight-semibold)]">{L("Regel testen", "Test rule")}</h3>
        <div className="grid min-w-0 gap-ods-12 orbit-sales-review-fields-wide:grid-cols-2">
          <label className="grid gap-ods-4">
            {L("Testgrundlage", "Test input")}
            <Select
              density="compact"
              value={testMode}
              onChange={(event) => {
                setTestMode(
                  event.currentTarget.value === "order" ? "order" : "scenario",
                );
                setPreview(undefined);
              }}
            >
              <option value="scenario">
                {L("Testfall", "Example scenario")}
              </option>
              <option value="order">
                {L("Vorhandener Auftragsentwurf", "Existing order draft")}
              </option>
            </Select>
          </label>
          {testMode === "scenario" ? (
            <label className="grid gap-ods-4">
              {L("Testfall", "Scenario")}
              <Select
                density="compact"
                value={scenario}
                onChange={(event) => {
                  setScenario(event.currentTarget.value as Scenario);
                  setPreview(undefined);
                }}
              >
                {orderReviewScenario.options.map((value) => (
                  <option value={value} key={value}>
                    {L(scenarioLabels[value][0], scenarioLabels[value][1])}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            <SalesSearchPicker
              base={`${financePath(projectId)}/sales/orders?orderStatus=draft`}
              label={L("Auftragsentwurf suchen", "Find order draft")}
              placeholder={L(
                "Auftragsnummer oder Kunde",
                "Order number or customer",
              )}
              selected={
                pickedOrder ? orderListReference(pickedOrder) : undefined
              }
              onSelect={(order: SalesOrderListItem) => {
                setPickedOrder(order);
                setPreview(undefined);
              }}
              option={(order) => ({
                key: order.id,
                label: orderListReference(order),
                detail: order.customerName ?? undefined,
              })}
              empty={L(
                "Keine passenden Auftragsentwürfe",
                "No matching order drafts",
              )}
              L={L}
            />
          )}
        </div>
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={
              !draft.success ||
              mutation.pending ||
              (testMode === "order" && !pickedOrder)
            }
            onClick={test}
          >
            {L("Test ausführen", "Run test")}
          </Button>
        </div>
        {preview && <RulePreview result={preview} L={L} />}
      </section>
    </section>
  );
}

function RulePreview({
  result,
  L,
}: {
  result: OrderReviewRuleTest;
  L: ReviewLocalize;
}) {
  const { assessment, policy } = result;
  const blocking = assessment.reasons.some(({ level }) => level === "hard");
  const manual = assessment.reasons.some(({ level }) => level === "review");
  const waiting = assessment.reasons.some(({ level }) => level === "waiting");
  const canRelease =
    !result.conflict &&
    !blocking &&
    !manual &&
    !waiting &&
    policy.mode === "automatic";
  return (
    <div
      className="work-stack min-w-0"
      role="status"
      data-testid="sales-review-rule-preview"
    >
      <p className="[font-weight:var(--ods-weight-semibold)]">
        {canRelease
          ? L("Automatische Freigabe möglich", "Automatic release possible")
          : waiting && !blocking
            ? L(
                "Weitere Nachweise oder Bestand erforderlich",
                "More evidence or stock required",
              )
            : blocking
              ? L("Freigabe gesperrt", "Release blocked")
              : L("Manuelle Prüfung erforderlich", "Manual review required")}
      </p>
      {result.conflict && (
        <Alert kind="warning">
          {L(
            "Die Regeln für diese Quelle widersprechen sich.",
            "The rules for this source conflict.",
          )}
        </Alert>
      )}
      <dl className="grid gap-ods-8 orbit-sales-review-fields-wide:grid-cols-2">
        <div>
          <dt className="muted">
            {L("Wirksamer Freigabemodus", "Effective release mode")}
          </dt>
          <dd>
            {policy.mode === "automatic"
              ? L("Automatisch", "Automatic")
              : L("Manuell", "Manual")}
          </dd>
        </div>
        <div>
          <dt className="muted">
            {L(
              "Voraussichtliche Versandbereitschaft nach Freigabe",
              "Expected dispatch readiness after release",
            )}
          </dt>
          <dd>
            {assessment.readyAfterRelease
              ? L("Versandbereit", "Ready to ship")
              : L("Weitere Prüfung erforderlich", "Further checks required")}
          </dd>
        </div>
      </dl>
      <OrderReviewReasons reasons={assessment.reasons} L={L} />
    </div>
  );
}
