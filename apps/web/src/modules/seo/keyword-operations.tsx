"use client";

import { useId, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  keywordIntelligencePath,
  researchCapabilities,
  type Budget,
  type KeywordCosts,
  type KeywordProvider,
} from "./keyword-api";
import { keywordText, keywordViews } from "./keyword-labels";
import { competitiveCapabilityLabel } from "./competitive-labels";
import {
  dateLabel,
  numberLabel,
  KeywordFeedback,
  KeywordIntelWorkspace,
  KeywordPager,
  KeywordResourceState,
  providerLabel,
  usdLabel,
  useKeywordMutation,
} from "./keyword-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

export function SeoKeywordProvidersPage() {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <KeywordIntelWorkspace
      title={keywordViews.providers[locale]}
      description={t("providersDescription")}
    >
      {({ website, canManage }) =>
        canManage ? (
          <KeywordProviders website={website} />
        ) : (
          <Alert>{t("ownerProvider")}</Alert>
        )
      }
    </KeywordIntelWorkspace>
  );
}

function KeywordProviders({ website }: Pick<SelectedWebsite, "website">) {
  const { project, locale } = useWorkspace();
  const { projectCenterHref } = useShell();
  const t = keywordText(locale);
  const path = keywordIntelligencePath(project.id, website.id, "/providers");
  const providers = useResource<{ items: KeywordProvider[] }>(path);
  const data =
    providers.path === path && !providers.loading ? providers.data : null;

  function capabilityName(capability: string) {
    if (capability === "searchPerformance") return t("searchPerformance");
    const known = researchCapabilities.find((name) => name === capability);
    return known
      ? t(known)
      : (competitiveCapabilityLabel(locale, capability) ?? capability);
  }

  return (
    <>
      <KeywordResourceState state={providers} path={path} />
      {data?.items.map((provider) => (
        <section
          key={provider.id}
          className={`card ${styles.form}`}
          aria-label={providerLabel(provider.id)}
        >
          <div className={intel.detailHeader}>
            <h2>{providerLabel(provider.id)}</h2>
            <Badge tone={provider.enabled ? "success" : "neutral"}>
              {t(provider.enabled ? "enabled" : "disabled")}
            </Badge>
            {provider.id === "dataforseo" && (
              <Badge tone={provider.connected ? "success" : "neutral"}>
                {t(provider.connected ? "connected" : "disconnected")}
              </Badge>
            )}
          </div>
          <div className={styles.actions}>
            {provider.capabilities.map((capability) => (
              <Badge key={capability}>{capabilityName(capability)}</Badge>
            ))}
          </div>
          {provider.id === "dataforseo" && (
            <ProviderConnection
              provider={provider}
              path={`${path}/dataforseo`}
              onSaved={providers.refresh}
            />
          )}
          {provider.id === "google-search-console" && (
            <div className={styles.actions}>
              <Button asChild size="sm" variant="outline">
                <AppLink
                  href={projectCenterHref(
                    "integrations",
                    "seo",
                    "search-console",
                  )}
                >
                  {t("manageSearchConsole")}
                </AppLink>
              </Button>
            </div>
          )}
        </section>
      ))}
    </>
  );
}

function ProviderConnection({
  provider,
  path,
  onSaved,
}: {
  provider: KeywordProvider;
  path: string;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const id = useId();
  const [enabled, setEnabled] = useState(provider.enabled);
  const [replace, setReplace] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const save = useKeywordMutation();
  const showCredentials = replace || (enabled && !provider.connected);
  const hasCredentials = showCredentials && Boolean(login.trim() && password);
  const canSave =
    (enabled !== provider.enabled || hasCredentials) &&
    (!showCredentials || hasCredentials);
  return (
    <form
      className={styles.form}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!canSave) return;
        const response = await save.run(() =>
          put(path, {
            enabled,
            ...(hasCredentials ? { login: login.trim(), password } : {}),
          }),
        );
        if (response) {
          setLogin("");
          setPassword("");
          setReplace(false);
          onSaved();
        }
      }}
    >
      <p className={intel.help}>{t("providerProjectScope")}</p>
      <label className={intel.inlineCheck}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={save.pending}
          onChange={(event) => setEnabled(event.currentTarget.checked)}
        />
        {t("enableProvider")}
      </label>
      {(provider.connected || !enabled) && (
        <label className={intel.inlineCheck}>
          <input
            type="checkbox"
            checked={replace}
            disabled={save.pending}
            onChange={(event) => {
              setReplace(event.currentTarget.checked);
              setLogin("");
              setPassword("");
            }}
          />
          {t("credentials")}
        </label>
      )}
      {showCredentials && (
        <div className={styles.fields}>
          <Field>
            <FieldLabel htmlFor={`${id}-login`}>{t("login")}</FieldLabel>
            <Input
              id={`${id}-login`}
              value={login}
              required
              maxLength={254}
              autoComplete="off"
              disabled={save.pending}
              onChange={(event) => setLogin(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-password`}>{t("password")}</FieldLabel>
            <Input
              id={`${id}-password`}
              type="password"
              value={password}
              required
              maxLength={512}
              autoComplete="new-password"
              disabled={save.pending}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
          </Field>
        </div>
      )}
      <KeywordFeedback error={save.error} saved={save.succeeded} />
      <div className={styles.actions}>
        <Button type="submit" disabled={!canSave || save.pending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

const pageSize = 30;

export function SeoKeywordCostsPage() {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <KeywordIntelWorkspace
      title={keywordViews.costs[locale]}
      description={t("costsDescription")}
    >
      {({ website, canManage }) =>
        canManage ? (
          <KeywordCostsPage website={website} />
        ) : (
          <Alert>{t("ownerCosts")}</Alert>
        )
      }
    </KeywordIntelWorkspace>
  );
}

function KeywordCostsPage({ website }: Pick<SelectedWebsite, "website">) {
  const { project, identity, locale } = useWorkspace();
  const t = keywordText(locale);
  const base = keywordIntelligencePath(project.id, website.id, "/costs");
  const [offset, setOffset] = useState(0);
  const [budget, setBudget] = useState<Budget | null>(null);
  const path = `${base}?limit=${pageSize}&offset=${offset}`;
  const costs = useResource<KeywordCosts>(path);
  const data = costs.path === path ? costs.data : null;
  const orgOwner = identity.workspaces.some(
    ({ id, role }) => id === project.workspaceId && role === "owner",
  );
  const statuses = [
    "queued",
    "running",
    "succeeded",
    "failed",
    "uncertain",
  ] as const;

  return (
    <>
      <KeywordResourceState state={costs} path={path} />
      {data && (
        <>
          <section
            className={`card ${styles.form}`}
            aria-label={t("budgetLimit")}
          >
            <div className={intel.detailHeader}>
              <h2>{t("budgetLimit")}</h2>
              <Badge>{data.month}</Badge>
            </div>
            {data.budgets.some(({ thresholdReached }) => thresholdReached) && (
              <Alert kind="warning">{t("budgetThreshold")}</Alert>
            )}
            <ul className={styles.list}>
              {data.budgets.map((row) => (
                <li className={styles.row} key={row.level}>
                  <div className={styles.form}>
                    <strong>{t(row.level)}</strong>
                    <dl className={styles.details}>
                      <div>
                        <dt>{t("budgetLimit")}</dt>
                        <dd>
                          {row.limitMicros == null
                            ? t("noLimit")
                            : usdLabel(locale, row.limitMicros)}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("budgetUsed")}</dt>
                        <dd>{usdLabel(locale, row.usedMicros)}</dd>
                      </div>
                      <div>
                        <dt>{t("reserved")}</dt>
                        <dd>{usdLabel(locale, row.reservedMicros)}</dd>
                      </div>
                      <div>
                        <dt>{t("settled")}</dt>
                        <dd>{usdLabel(locale, row.settledMicros)}</dd>
                      </div>
                    </dl>
                  </div>
                  {row.level !== "organization" || orgOwner ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`${t("budgetEditor")} · ${t(row.level)}`}
                      onClick={() => setBudget(row)}
                    >
                      {t("budgetEditor")}
                    </Button>
                  ) : (
                    <span className={intel.help}>{t("budgetOrgOwner")}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {data.summary?.length > 0 && (
            <section
              className={`card ${styles.form}`}
              aria-label={t("costSummary")}
            >
              <h2>{t("costSummary")}</h2>
              <ul className={styles.list}>
                {data.summary.map((row) => {
                  const capability = researchCapabilities.find(
                    (name) => name === row.capability,
                  );
                  return (
                    <li
                      key={`${row.provider}:${row.capability}`}
                      className={styles.row}
                    >
                      <div className={styles.form}>
                        <strong>
                          {providerLabel(row.provider)} ·{" "}
                          {capability
                            ? t(capability)
                            : (competitiveCapabilityLabel(
                                locale,
                                row.capability,
                              ) ?? row.capability)}
                        </strong>
                        <dl className={styles.details}>
                          <div>
                            <dt>{t("requests")}</dt>
                            <dd>{numberLabel(locale, row.requests)}</dd>
                          </div>
                          <div>
                            <dt>{t("reserved")}</dt>
                            <dd>{usdLabel(locale, row.reservedMicros)}</dd>
                          </div>
                          <div>
                            <dt>{t("settled")}</dt>
                            <dd>{usdLabel(locale, row.settledMicros)}</dd>
                          </div>
                        </dl>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <section className={`card ${styles.form}`} aria-label={t("usage")}>
            <h2>{t("usage")}</h2>
            {data.items.length ? (
              <div
                className={styles.table}
                role="region"
                tabIndex={0}
                aria-label={t("usage")}
              >
                <table className="table-plain-head">
                  <thead>
                    <tr>
                      {(
                        [
                          "source",
                          "capability",
                          "observedAt",
                          "status",
                          "estimatedCost",
                          "actualCost",
                          "budgetMonth",
                        ] as const
                      ).map((column) => (
                        <th key={column} scope="col">
                          {t(column)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => {
                      const capability = researchCapabilities.find(
                        (capability) => capability === row.capability,
                      );
                      const status = statuses.find(
                        (status) => status === row.status,
                      );
                      return (
                        <tr key={row.id}>
                          <th scope="row">{providerLabel(row.provider)}</th>
                          <td>
                            {capability
                              ? t(capability)
                              : (competitiveCapabilityLabel(
                                  locale,
                                  row.capability,
                                ) ?? row.capability)}
                          </td>
                          <td>{dateLabel(locale, row.createdAt)}</td>
                          <td>
                            <Badge>{status ? t(status) : row.status}</Badge>
                            {row.errorCode === "SEO_KEYWORD_PRICE_DRIFT" && (
                              <Badge tone="warning">{t("priceDrift")}</Badge>
                            )}
                          </td>
                          <td>{usdLabel(locale, row.estimatedCostMicros)}</td>
                          <td>
                            {row.actualCostMicros == null && row.budgetMonth
                              ? t("unconfirmed")
                              : usdLabel(locale, row.actualCostMicros)}
                          </td>
                          <td>{row.budgetMonth ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title={t("noUsage")} />
            )}
            <KeywordPager
              offset={offset}
              limit={pageSize}
              total={data.total}
              onOffset={setOffset}
            />
          </section>
        </>
      )}
      {budget && (
        <BudgetDialog
          budget={budget}
          path={`${base}/budget`}
          onClose={() => setBudget(null)}
          onSaved={() => {
            setBudget(null);
            costs.refresh();
          }}
        />
      )}
    </>
  );
}

function BudgetDialog({
  budget,
  path,
  onClose,
  onSaved,
}: {
  budget: Budget;
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [limit, setLimit] = useState(
    budget.limitMicros === null
      ? ""
      : (budget.limitMicros / 1_000_000).toFixed(6).replace(/\.?0+$/, ""),
  );
  const [invalid, setInvalid] = useState(false);
  const save = useKeywordMutation();
  return (
    <Modal
      title={`${t("budgetEditor")} · ${t(budget.level)}`}
      onClose={() => !save.pending && onClose()}
    >
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          setInvalid(false);
          const value = limit.trim().replace(",", ".");
          if (value && !/^\d{1,7}(?:\.\d{1,6})?$/.test(value)) {
            setInvalid(true);
            return;
          }
          const [whole, fraction = ""] = value.split(".");
          const limitMicros = value
            ? Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"))
            : null;
          if (limitMicros !== null && limitMicros > 1_000_000_000_000) {
            setInvalid(true);
            return;
          }
          const response = await save.run(() =>
            put(path, { level: budget.level, limitMicros }),
          );
          if (response) onSaved();
        }}
      >
        <label>
          <span className="field-label">{t("budgetLimit")}</span>
          <Input
            value={limit}
            inputMode="decimal"
            placeholder={t("noLimit")}
            maxLength={14}
            disabled={save.pending}
            onChange={(event) => setLimit(event.currentTarget.value)}
          />
        </label>
        {invalid && <Alert kind="error">{t("invalid")}</Alert>}
        <KeywordFeedback error={save.error} />
        <div className={styles.actions}>
          <Button type="submit" disabled={save.pending}>
            {t("budgetConfirm")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
