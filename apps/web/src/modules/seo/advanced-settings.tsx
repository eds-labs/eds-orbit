"use client";

import { Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import type { SeoTier } from "./advanced-api";
import { advancedText, advancedViews } from "./advanced-labels";
import { useSeoEntitlements } from "./advanced-ui";
import { CompetitiveValues } from "./competitive-ui";
import { keywordViews } from "./keyword-labels";
import { KeywordResourceState, numberLabel, usdLabel } from "./keyword-ui";
import { seoText } from "./labels";
import { seoIntelligenceText } from "./workspace-labels";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

const tiers = [
  ["basic", "SEO Basic", "basicFeatures"],
  ["professional", "SEO Professional", "professionalFeatures"],
  ["advanced", "SEO Advanced", "advancedFeatures"],
] as const;

export function SeoEntitlementsPage() {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const { path, state, license } = useSeoEntitlements();
  const included = (tier: SeoTier) => tier === "basic" || license?.[tier];

  return (
    <div className={styles.page}>
      <PageHead
        title={advancedViews.licensing[locale]}
        description={c("licensingDescription")}
      />
      <KeywordResourceState state={state} path={path} />
      {license && (
        <>
          <section
            className={`card ${advanced.panel}`}
            aria-label={c("currentPlan")}
          >
            <h2>{c("currentPlan")}</h2>
            <ul className={styles.list}>
              {tiers.map(([tier, title, summary]) => (
                <li key={tier} className={styles.row}>
                  <div>
                    <strong>{title}</strong>
                    <p className={advanced.muted}>{c(summary)}</p>
                  </div>
                  {tier === license.tier ? (
                    <Badge tone="success">{c("currentPlan")}</Badge>
                  ) : included(tier) ? (
                    <Badge>{c("included")}</Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
          <section className={`card ${advanced.panel}`} aria-label={c("limit")}>
            <h2>{c("limit")}</h2>
            <CompetitiveValues
              values={Object.entries(license.limits).map(([field, value]) => {
                const key = field as keyof typeof license.limits;
                return [
                  c(key),
                  value === null
                    ? c("planWithoutLimit")
                    : key === "providerMonthlyMicros"
                      ? usdLabel(locale, value)
                      : numberLabel(locale, value),
                ];
              })}
            />
          </section>
        </>
      )}
    </div>
  );
}

export function SeoAdvancedSettingsPage() {
  const { locale } = useWorkspace();
  const { projectCenterHref, hrefOf } = useShell();
  const c = advancedText(locale);
  const links = [
    {
      href: projectCenterHref("integrations", "seo", "search-console"),
      label: seoText(locale).manage,
    },
    {
      href: projectCenterHref("integrations", "seo", "automation"),
      label: seoIntelligenceText(locale).settings,
    },
    {
      href: hrefOf("seo-keyword-providers"),
      label: keywordViews.providers[locale],
    },
    { href: hrefOf("seo-keyword-costs"), label: keywordViews.costs[locale] },
    { href: hrefOf("seo-licensing"), label: advancedViews.licensing[locale] },
  ];
  return (
    <div className={styles.page}>
      <PageHead
        title={advancedViews.settings[locale]}
        description={c("settingsDescription")}
      />
      <nav
        className={`card ${styles.form}`}
        aria-label={advancedViews.settings[locale]}
      >
        <ul className={styles.list}>
          {links.map(({ href, label }) => (
            <li key={href}>
              <Button asChild variant="outline">
                <AppLink href={href}>{label}</AppLink>
              </Button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
