"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ChevronRight,
  ClipboardList,
  ContactRound,
  Factory,
  FileText,
  Layers3,
  LayoutDashboard,
  ListChecks,
  Package,
  PackageCheck,
  ReceiptText,
  RotateCcw,
  ShoppingBasket,
  ShoppingCart,
  Truck,
  UsersRound,
  Wallet,
  Warehouse,
} from "lucide-react";
import { Button, Alert, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { PageHead } from "../ui/collection";
import { RecordNavigationSlot, RecordWorkspace } from "../ui/record-workspace";
import {
  readOpenGroups,
  writeOpenGroups,
  type NavCollapseScope,
} from "../shell/nav-collapse";
import type { Route } from "../shell/routes";
import { DashboardLinks, DashboardSurface } from "@/platform/dashboard/runtime";
import { useShell } from "../shell/shell-context";
import { SidebarNav, type SidebarNavProps } from "../shell/sidebar-nav";
import {
  erpAreas,
  erpDashboard,
  erpGroups,
  erpTargets,
  type ErpTarget,
} from "../../../../../packages/module-contracts/src/erp-navigation";
import {
  ErpFavoritesList,
  ErpFavoriteStar,
  ErpFavoritesProvider,
  ErpFavoritesWidget,
  ErpFavoritesMutationError,
  useErpFavorites,
} from "./favorites";
import {
  activeErpTarget,
  erpFavoriteTargets,
  erpTargetHref,
  erpOrigin,
  isSalesWorkspace,
} from "./navigation";
import { ErpViewLink, ErpViewOpen } from "./view-link";
import styles from "./navigation.module.css";

const icons = {
  article: Package,
  taxonomy: Layers3,
  maker: Factory,
  partner: UsersRound,
  contact: ContactRound,
  cockpit: LayoutDashboard,
  offer: FileText,
  delivery: PackageCheck,
  invoice: ReceiptText,
  backlog: ListChecks,
  operations: ClipboardList,
  sales: ShoppingCart,
  purchase: ShoppingBasket,
  stock: Warehouse,
  shipping: Truck,
  return: RotateCcw,
  payment: Wallet,
};

export function useErpAvailable() {
  const favorites = useErpFavorites();
  return Boolean(favorites?.availableTargetIds.size || favorites?.items.length);
}

export function ErpSidebarNav({ groups, ...props }: SidebarNavProps) {
  const favorites = useErpFavorites();
  const available = useErpAvailable();
  const canRetry = favorites?.loadError && favorites.targets.size > 0;
  const effective =
    available || canRetry
      ? groups
      : groups.flatMap((group) => {
          const entries = group.entries.filter(
            ({ key }) => key !== erpDashboard.routeKey,
          );
          return entries.length ? [{ ...group, entries }] : [];
        });
  return <SidebarNav {...props} groups={effective} />;
}

export function ErpSection({
  route,
  enabled,
  availabilityRevision,
  children,
}: {
  route: Route | null;
  enabled: boolean;
  availabilityRevision: string;
  children: ReactNode;
}) {
  const { project, identity, locale } = useWorkspace();
  const { table, modules, hrefOf } = useShell();
  const pathname = usePathname();
  const params = useSearchParams();
  const location = pathname + (params.size ? `?${params}` : "");
  const intent = useRef<string | null>(null);
  const explicitOpen = intent.current === location;
  const active = activeErpTarget(route, params);
  const scope = {
    projectId: project.id,
    workspaceId: project.workspaceId,
    userId: identity.user.id,
  };
  const [resetCount, setResetCount] = useState(0);
  useEffect(() => {
    if (intent.current === location) intent.current = null;
  }, [location, resetCount]);
  const [openRequest, setOpenRequest] = useState(0);
  const dashboard = route?.key === erpDashboard.routeKey;
  // A refresh against another module state must not leave the previous links active.
  const targets = useMemo(
    () =>
      erpFavoriteTargets({
        table,
        hrefOf,
        locale,
        moduleShown: (id) =>
          modules.some((module) => module.id === id && module.enabled),
      }),
    [table, hrefOf, locale, modules],
  );
  return (
    <ErpFavoritesProvider
      key={`${scope.workspaceId}:${scope.projectId}:${scope.userId}`}
      userId={scope.userId}
      projectId={scope.projectId}
      targets={targets}
      enabled={enabled}
      availabilityRevision={availabilityRevision}
      activeTargetId={active?.id}
      navigationHref={hrefOf(erpDashboard.routeKey)}
      openNavigation={
        dashboard ? () => setOpenRequest((n) => n + 1) : undefined
      }
    >
      <ErpViewOpen.Provider
        value={(href, reopen) => {
          intent.current = href;
          if (reopen) setResetCount((count) => count + 1);
        }}
      >
        <ErpScreenContext.Provider
          value={{ scope, active, resetCount, openRequest, explicitOpen }}
        >
          {children}
        </ErpScreenContext.Provider>
      </ErpViewOpen.Provider>
    </ErpFavoritesProvider>
  );
}

const ErpScreenContext = createContext<{
  scope: NavCollapseScope;
  active?: ErpTarget;
  resetCount: number;
  openRequest: number;
  explicitOpen: boolean;
} | null>(null);

export function useErpExplicitOpen() {
  return useContext(ErpScreenContext)?.explicitOpen ?? false;
}

/** Only the list body remounts on a deliberate canonical reopen. The tree and preferences stay mounted. */
export function ErpRouteWorkspace({
  route,
  children,
}: {
  route: Route;
  children: ReactNode;
}) {
  const screen = useContext(ErpScreenContext);
  const { locale } = useWorkspace();
  const params = useSearchParams();
  // Sales lists share the rail with their native Studio filters. Full records
  // keep their own section navigation, even when opened from a favorite.
  const active = screen?.active;
  const sales = active?.routeKey === route.key && isSalesWorkspace(active);
  const favorites = useErpFavorites();
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!sales) return;
    const query = window.matchMedia("(min-width: 1021px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [sales]);
  const inlineFilters =
    sales &&
    wide &&
    favorites?.availableTargetIds.has(active.id) &&
    favorites.targets.has(active.id);
  // Existing deep links open their own record context. Category links enter the same rail.
  const localByDefault =
    route.key === "inventory-article" ||
    (route.key === "inventory" && params.get("view") === "categories") ||
    (!params.get("erpView") && route.key !== erpDashboard.routeKey) ||
    [
      "partner",
      "customer",
      "supplier",
      "order",
      "addCustomer",
      "addSupplier",
    ].some((key) => params.has(key));
  const canonicalView = params.get("erpView");
  const routeScope = `${route.key}:${localByDefault}:${canonicalView ?? ""}`;
  const [context, chooseContext] = useState<{ key: string; local: boolean }>();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [mobile, setMobile] = useState(false);
  const [lastRequest, setLastRequest] = useState(screen?.openRequest);
  if (lastRequest !== screen?.openRequest) {
    setLastRequest(screen?.openRequest);
    chooseContext({ key: routeScope, local: false });
    setMobile(true);
  }
  const treeRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (screen?.openRequest) treeRef.current?.focus();
  }, [screen?.openRequest]);
  const local = context?.key === routeScope ? context.local : localByDefault;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const dashboard = route.key === erpDashboard.routeKey;
  const treeId = useId();
  const treeLabel = sales
    ? L("Verkaufsnavigation", "Sales navigation")
    : L("ERP-Navigation", "ERP navigation");
  useEffect(() => {
    if (sales) setMobile(false);
  }, [sales, route.key, canonicalView]);
  return (
    <RecordWorkspace
      className={styles.frame}
      navigation={
        <div className={styles.rail} data-local={!sales && local}>
          <Button
            hidden={sales}
            className={styles.contextToggle}
            variant="outline"
            type="button"
            onClick={() => {
              chooseContext({ key: routeScope, local: !local });
              if (local) setMobile(true);
            }}
          >
            {local
              ? L("Zur ERP-Navigation", "Back to ERP navigation")
              : L("Arbeitskontext", "Workspace context")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className={styles.mobileToggle}
            aria-expanded={mobile}
            aria-controls={treeId}
            onClick={() => setMobile(!mobile)}
          >
            <ChevronRight size={16} aria-hidden="true" />
            {treeLabel}
          </Button>
          <nav
            ref={treeRef}
            tabIndex={-1}
            id={treeId}
            className={styles.tree}
            data-mobile-collapsed={!mobile}
            aria-label={treeLabel}
          >
            {screen && (
              <ErpTree
                scope={screen.scope}
                active={screen.active}
                dashboard={dashboard}
                sales={sales}
                filters={
                  inlineFilters && (
                    <div ref={setHost} className={styles.filters} />
                  )
                }
              />
            )}
          </nav>
          {!inlineFilters && (
            <div
              className={styles.local}
              ref={setHost}
              hidden={!sales && !local}
            />
          )}
        </div>
      }
    >
      <ErpFavoritesMutationError />
      <RecordNavigationSlot.Provider value={{ host }}>
        <div key={`${canonicalView ?? ""}:${screen?.resetCount ?? 0}`}>
          {children}
        </div>
      </RecordNavigationSlot.Provider>
    </RecordWorkspace>
  );
}

function ErpTree({
  scope,
  active,
  dashboard,
  sales,
  filters,
}: {
  scope: NavCollapseScope;
  active?: ErpTarget;
  dashboard: boolean;
  sales: boolean;
  filters: ReactNode;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const favorites = useErpFavorites();
  const allowed = erpTargets.filter(
    ({ id }) =>
      favorites?.availableTargetIds.has(id) && favorites.targets.has(id),
  );
  const activeBranches = [active?.area, active?.parentId, active?.group].filter(
    (id): id is NonNullable<typeof id> => !!id,
  );
  const idPrefix = useId();
  const [open, setOpen] = useState(
    () =>
      new Set([
        ...readOpenGroups(scope, "favorites", "erp"),
        ...activeBranches,
      ]),
  );
  const [lastActive, setLastActive] = useState(active?.id);
  if (lastActive !== active?.id) {
    setLastActive(active?.id);
    setOpen((current) => new Set([...current, ...activeBranches]));
  }
  const toggle = (id: string) => {
    const next = new Set(open);
    if (open.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
    writeOpenGroups(scope, next, "erp");
  };
  const disclosure = (id: string, name: string, separate = false) => (
    <Button
      className={separate ? styles.chevron : styles.disclosure}
      size={separate ? "icon" : "sm"}
      variant="ghost"
      aria-expanded={open.has(id)}
      aria-controls={`${idPrefix}-${id}`}
      aria-label={separate ? name : undefined}
      onClick={() => toggle(id)}
      type="button"
    >
      <ChevronRight size={16} aria-hidden="true" />
      {separate ? null : name}
    </Button>
  );
  const renderTarget = (target: ErpTarget): ReactNode => {
    const descendants = allowed.filter(
      ({ parentId }) => parentId === target.id,
    );
    const Icon = icons[target.icon];
    // An approved ID is present only when the shell has its real route.
    const href = erpTargetHref(target, hrefOf);
    return (
      <li key={target.id} className={styles.branch}>
        <div className={styles.row}>
          {descendants.length > 0 &&
            disclosure(target.id, target.label[locale], true)}
          <ErpViewLink
            href={href}
            aria-current={active?.id === target.id ? "page" : undefined}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{target.label[locale]}</span>
          </ErpViewLink>
          {target.pinnable && <ErpFavoriteStar targetId={target.id} />}
        </div>
        {active?.id === target.id && filters}
        {descendants.length > 0 && (
          <ul
            className={styles.children}
            id={`${idPrefix}-${target.id}`}
            hidden={!open.has(target.id)}
          >
            {descendants.map(renderTarget)}
          </ul>
        )}
      </li>
    );
  };
  const logistics = sales
    ? allowed.filter(
        ({ id }) => id === "customer-returns" || id === "shipments",
      )
    : [];
  return (
    <ul className={styles.branch}>
      {sales && (
        <li className={styles.branch}>
          <strong className={styles.section}>
            {locale === "de" ? "Verkauf" : "Sales"}
          </strong>
          <ul className={styles.documents}>
            {allowed.filter(isSalesWorkspace).map(renderTarget)}
          </ul>
          {logistics.length > 0 && (
            <>
              <strong className={styles.section}>
                {locale === "de" ? "Logistik" : "Logistics"}
              </strong>
              <ul className={styles.branch}>{logistics.map(renderTarget)}</ul>
            </>
          )}
        </li>
      )}
      <li>
        {!favorites?.loadError && (
          <div className={styles.row}>
            {disclosure(
              "favorites",
              locale === "de" ? "Favoriten" : "Favorites",
            )}
          </div>
        )}
        <div
          id={`${idPrefix}-favorites`}
          hidden={!favorites?.loadError && !open.has("favorites")}
        >
          <ErpFavoritesList markCurrent={!sales} />
        </div>
      </li>
      {erpAreas.map(({ id, label }) => {
        if (id === "dashboard")
          return (
            <li key={id} className={styles.row}>
              <Link
                href={hrefOf(erpDashboard.routeKey)}
                aria-current={dashboard ? "page" : undefined}
              >
                <LayoutDashboard size={16} aria-hidden="true" />
                {label[locale]}
              </Link>
            </li>
          );
        if (sales) return null;
        const entries = allowed.filter(
          ({ area, parentId }) => area === id && !parentId,
        );
        if (!entries.length) return null;
        return (
          <li key={id} className={styles.branch}>
            <div className={styles.row}>{disclosure(id, label[locale])}</div>
            <ul
              className={styles.children}
              id={`${idPrefix}-${id}`}
              hidden={!open.has(id)}
            >
              {entries.map((target, index) => {
                const group = target.group;
                if (!group) return renderTarget(target);
                if (
                  entries.slice(0, index).some((entry) => entry.group === group)
                )
                  return null;
                return (
                  <li key={group} className={styles.branch}>
                    <div className={styles.row}>
                      {disclosure(group, erpGroups[group][locale])}
                    </div>
                    <ul
                      className={styles.children}
                      id={`${idPrefix}-${group}`}
                      hidden={!open.has(group)}
                    >
                      {entries
                        .filter((entry) => entry.group === group)
                        .map(renderTarget)}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

export function ErpDashboard() {
  const { locale, t, project, identity } = useWorkspace();
  const favorites = useErpFavorites();
  const available = useErpAvailable();
  const { hrefOf, homeSections, features } = useShell();
  const FinanceSummary = favorites?.availableTargetIds.has("invoice-payments")
    ? homeSections.find(({ moduleId }) => moduleId === "finance")?.component
    : undefined;
  if (!favorites || favorites.loading) return <Loading label={t("loading")} />;
  if (!available && !favorites.loadError)
    return (
      <Alert>
        <p>
          {locale === "de"
            ? "In diesem Projekt sind keine ERP-Ansichten verfügbar."
            : "No ERP views are available in this project."}
        </p>
        <Link className="text-link" href={hrefOf("home")}>
          {t("backHome")}
        </Link>
      </Alert>
    );
  return (
    <>
      <PageHead title={erpDashboard.label[locale]} description="" />
      {features?.studioDashboards ? (
        <>
          <DashboardLinks source="erp" />
          <DashboardSurface key={identity.user.id + ":" + project.id} dashboardId="erp.overview" />
        </>
      ) : <div className={styles.dashboardWidgets}>
        <ErpFavoritesWidget />
        {FinanceSummary && <FinanceSummary />}
      </div>}
    </>
  );
}

export function ErpBreadcrumbs({ route }: { route: Route }) {
  const { locale, project } = useWorkspace();
  const screen = useContext(ErpScreenContext);
  const title = route.title?.[locale];
  const parts =
    route.key === erpDashboard.routeKey
      ? [erpDashboard.label[locale]]
      : [
          "ERP",
          ...((screen?.active &&
            erpOrigin(screen.active, locale).split(" · ")) ??
            []),
          screen?.active?.routeKey !== route.key ? title : undefined,
        ].filter((part): part is string => !!part);
  const page = parts.join(" / ");
  useEffect(() => {
    document.title = `${page} · ${project.name} · EDS Orbit`;
  }, [page, project.name]);
  return parts.map((part, index) =>
    index === parts.length - 1 ? (
      <strong key={index} aria-current="page">
        {part}
      </strong>
    ) : (
      <span key={index}>
        {part}
        <span aria-hidden="true"> / </span>
      </span>
    ),
  );
}

export function ErpPageStar() {
  const active = useContext(ErpScreenContext)?.active;
  return active?.pinnable ? <ErpFavoriteStar targetId={active.id} /> : null;
}
