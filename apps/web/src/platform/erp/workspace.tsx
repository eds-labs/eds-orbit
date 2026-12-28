"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowDownUp,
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
  Settings,
  ShoppingBasket,
  ShoppingCart,
  Truck,
  UsersRound,
  Wallet,
  Warehouse,
  X,
} from "lucide-react";
import { Button, Alert, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  controlSizes,
  mediaQueries,
} from "@/platform/design-tokens/tokens.generated";
import { useWorkspaceContextPreference } from "../ui/master-detail-workspace";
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
  erpDataTransfer,
  erpDataTransferPath,
  isErpRoute,
  type ErpTransferCatalog,
  erpNavigationTargets,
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
  settings: Settings,
};

export function useErpAvailable() {
  const favorites = useErpFavorites();
  return Boolean(favorites?.availableTargetIds.size || favorites?.items.length);
}

export function ErpSidebarNav({ groups, ...props }: SidebarNavProps) {
  const favorites = useErpFavorites();
  const transfer = useErpTransfer();
  const available = useErpAvailable() || Boolean(transfer?.canTransfer);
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
  openNavigation,
  children,
}: {
  route: Route | null;
  enabled: boolean;
  availabilityRevision: string;
  openNavigation: () => void;
  children: ReactNode;
}) {
  const { project, identity, locale } = useWorkspace();
  const { table, modules, hrefOf, projectCenterHref, features } = useShell();
  const pathname = usePathname();
  const params = useSearchParams();
  const location = pathname + (params.size ? `?${params}` : "");
  const transferPath = isErpRoute(route) ? erpDataTransferPath(project.id) : null;
  const transferResource = useResource<ErpTransferCatalog>(transferPath);
  const { refresh: refreshTransfer } = transferResource;
  const lastAvailability = useRef({ transferPath, availabilityRevision });
  useEffect(() => {
    const previous = lastAvailability.current;
    lastAvailability.current = { transferPath, availabilityRevision };
    if (
      transferPath &&
      previous.transferPath === transferPath &&
      previous.availabilityRevision !== availabilityRevision
    ) {
      refreshTransfer();
    }
  }, [transferPath, availabilityRevision, refreshTransfer]);
  const catalog =
    transferPath && transferResource.path === transferPath ? transferResource.data : null;
  const transfer = {
    catalog,
    error:
      transferPath && transferResource.errorPath === transferPath ? transferResource.error : null,
    loading:
      !transferPath || transferResource.loading ||
      (transferResource.path !== transferPath && transferResource.errorPath !== transferPath),
    refresh: refreshTransfer,
    active: route?.key === erpDataTransfer.routeKey,
    canTransfer: Boolean(
      catalog?.datasets.some(({ canImport, canExport }) => canImport || canExport),
    ),
  };
  const intent = useRef<string | null>(null);
  const explicitOpen = intent.current === location;
  const salesRole = modules.find(({ id }) => id === "sales")?.access;
  const projectRole =
    project.role ??
    identity.workspaces.find(({ id }) => id === project.workspaceId)?.role;
  const active = activeErpTarget(
    route,
    params,
    (salesRole ?? projectRole) === "owner",
  );
  const scope = {
    projectId: project.id,
    workspaceId: project.workspaceId,
    userId: identity.user.id,
  };
  const [resetCount, setResetCount] = useState(0);
  useEffect(() => {
    if (intent.current === location) intent.current = null;
  }, [location, resetCount]);
  const [filterHost, setFilterHost] = useState<HTMLDivElement | null>(null);
  const dashboard = route?.key === erpDashboard.routeKey;
  // A refresh against another module state must not leave the previous links active.
  const targets = useMemo(
    () =>
      erpNavigationTargets({
        table,
        hrefOf,
        projectCenterHref,
        locale,
        features,
        moduleShown: (id) =>
          modules.some((module) => module.id === id && module.enabled),
      }),
    [table, hrefOf, projectCenterHref, locale, modules, features],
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
      openNavigation={dashboard ? openNavigation : undefined}
    >
      <ErpViewOpen.Provider
        value={(href, reopen) => {
          intent.current = href;
          if (reopen) setResetCount((count) => count + 1);
        }}
      >
        <ErpScreenContext.Provider
          value={{
            scope, active, resetCount, dashboard, explicitOpen, filterHost, setFilterHost, transfer,
          }}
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
  dashboard: boolean;
  transfer: {
    catalog: ErpTransferCatalog | null;
    error: ReturnType<typeof useResource<ErpTransferCatalog>>["error"];
    loading: boolean;
    refresh: () => void;
    active: boolean;
    canTransfer: boolean;
  };
  explicitOpen: boolean;
  filterHost: HTMLDivElement | null;
  setFilterHost: (host: HTMLDivElement | null) => void;
} | null>(null);

export function useErpTransfer() {
  return useContext(ErpScreenContext)?.transfer;
}


export function useErpExplicitOpen() {
  return useContext(ErpScreenContext)?.explicitOpen ?? false;
}

export const erpNavigationId = "erp-navigation";
export const erpDrawerMedia = mediaQueries["orbit-erp-drawer"];

const minErpSidebarWidth = 200;
const maxErpSidebarWidth = 420;
export const defaultErpSidebarWidth = controlSizes.erpSidebarDefault;

function clampErpSidebarWidth(width: number) {
  return Math.min(maxErpSidebarWidth, Math.max(minErpSidebarWidth, Math.round(width)));
}

function erpSidebarWidthKey(userId: string) {
  return `orbit.erp.sidebar.width.v1:${userId}`;
}

export function readErpSidebarWidth(userId: string) {
  try {
    const stored = localStorage.getItem(erpSidebarWidthKey(userId));
    if (stored && Number.isFinite(Number(stored))) {
      return clampErpSidebarWidth(Number(stored));
    }
  } catch {
    // Storage can be unavailable.
  }
  return defaultErpSidebarWidth;
}

export function saveErpSidebarWidth(userId: string, width: number) {
  try {
    localStorage.setItem(erpSidebarWidthKey(userId), String(width));
  } catch {
    // The resized layout is still available for the current page.
  }
}

export function ErpSidebarResizeHandle({
  locale,
  width,
  onChange,
  onCommit,
}: {
  locale: "de" | "en";
  width: number;
  onChange: (width: number) => void;
  onCommit: (width: number) => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);

  return (
    <div
      className="erp-sidebar-resize"
      role="separator"
      tabIndex={0}
      aria-label={locale === "de" ? "Breite der ERP-Navigation" : "ERP navigation width"}
      aria-orientation="vertical"
      aria-controls={erpNavigationId}
      aria-valuemin={minErpSidebarWidth}
      aria-valuemax={maxErpSidebarWidth}
      aria-valuenow={width}
      onKeyDown={(event) => {
        const widths: Record<string, number> = {
          ArrowLeft: width - 16,
          ArrowRight: width + 16,
          Home: minErpSidebarWidth,
          End: maxErpSidebarWidth,
        };
        if (!Object.hasOwn(widths, event.key)) return;
        event.preventDefault();
        const next = clampErpSidebarWidth(widths[event.key]!);
        onChange(next);
        onCommit(next);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        drag.current = { pointerId: event.pointerId, x: event.clientX, width };
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.pointerId !== event.pointerId) return;
        onChange(clampErpSidebarWidth(start.width + event.clientX - start.x));
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (start?.pointerId !== event.pointerId) return;
        const next = clampErpSidebarWidth(start.width + event.clientX - start.x);
        drag.current = null;
        onChange(next);
        onCommit(next);
      }}
      onLostPointerCapture={(event) => {
        const start = drag.current;
        if (start?.pointerId !== event.pointerId) return;
        drag.current = null;
        onChange(start.width);
      }}
    />
  );
}

export function ErpNavigation({
  open,
  obscured,
  onClose,
}: {
  open: boolean;
  obscured: boolean;
  onClose: () => void;
}) {
  const screen = useContext(ErpScreenContext);
  const { locale } = useWorkspace();
  const label = locale === "de" ? "ERP-Navigation" : "ERP navigation";
  return (
    <aside
      id={erpNavigationId}
      className="erp-sidebar"
      role={open ? "dialog" : undefined}
      aria-modal={open || undefined}
      aria-label={open ? label : undefined}
      data-open={open}
      inert={obscured || undefined}
      aria-hidden={obscured || undefined}
      onClick={(event) => {
        if (
          open &&
          !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) &&
          (event.target as Element).closest("a[href]")
        ) {
          onClose();
        }
      }}
    >
      <div className={styles.sidebarHeading}>
        <Package size={18} aria-hidden="true" />
        <strong>
          {locale === "de" ? "ERP & Warenwirtschaft" : "ERP & inventory"}
        </strong>
        {open && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={locale === "de" ? "ERP-Menü schließen" : "Close ERP menu"}
            onClick={onClose}
          >
            <X />
          </Button>
        )}
      </div>
      <nav className={styles.tree} aria-label={label} tabIndex={-1}>
        {screen && (
          <ErpTree
            scope={screen.scope}
            active={screen.active}
            dashboard={screen.dashboard}
          />
        )}
        <div className={styles.filters} ref={screen?.setFilterHost} />
      </nav>
    </aside>
  );
}

/** Only the list body remounts on a deliberate canonical reopen. The ERP tree stays in the shell. */
export function ErpRouteWorkspace({
  route,
  children,
}: {
  route: Route;
  children: ReactNode;
}) {
  const screen = useContext(ErpScreenContext);
  const { identity, locale, project } = useWorkspace();
  const params = useSearchParams();
  // Other Sales lists retain their existing context placement. Orders own their filters.
  const active = screen?.active;
  const sales = active?.routeKey === route.key && isSalesWorkspace(active);
  const canUseFilterHost = sales && route.key !== "sales-orders";
  const favorites = useErpFavorites();
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!canUseFilterHost) return;
    const query = window.matchMedia(mediaQueries["orbit-erp-inline-filters-wide"]);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [canUseFilterHost]);
  const inlineFilters =
    canUseFilterHost &&
    wide &&
    active &&
    favorites?.availableTargetIds.has(active.id) &&
    favorites.targets.has(active.id);
  const view = params.get("view");
  const canonicalView = params.get("erpView");
  const categoryOverview = route.key === "inventory" && view === "categories";
  const articleOverview =
    route.key === "inventory" &&
    !view &&
    (!canonicalView || canonicalView === "articles");
  const ordersOverview =
    route.key === "sales-orders" &&
    !view &&
    (!canonicalView || canonicalView === "sales-orders");
  const compactWorkspace = articleOverview || categoryOverview || ordersOverview;
  // Existing record and category links open their working context immediately.
  const localByDefault =
    route.key === "inventory-article" ||
    route.key === "sales-pricing" ||
    categoryOverview ||
    (!params.get("erpView") && route.key !== erpDashboard.routeKey) ||
    [
      "partner",
      "customer",
      "supplier",
      "order",
      "addCustomer",
      "addSupplier",
    ].some((key) => params.has(key));
  const documentScope = route.key === "sales-record"
    ? ["kind", "id", "mode", "work"].map((key) => params.get(key) ?? "").join(":")
    : "";
  const routeScope = `${route.key}:${localByDefault}:${canonicalView ?? ""}:${documentScope}`;
  const [context, chooseContext] = useState<{ key: string; local: boolean }>();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [compactContext, setCompactContext] = useState(false);
  const contextFrame = useRef<HTMLDivElement>(null);
  const contextToggle = useRef<HTMLButtonElement>(null);
  const [articleRailWide, setArticleRailWide] = useState(false);
  const [storedArticleContext, saveArticleContext] = useWorkspaceContextPreference(
    articleOverview ? {
      userId: identity.user.id,
      workspaceId: project.workspaceId,
      projectId: project.id,
      viewKey: "inventory-article-list",
    } : null,
  );
  useLayoutEffect(() => {
    const frame = contextFrame.current;
    if (!articleOverview || !frame) return;
    const measure = () => {
      const wideEnough = frame.clientWidth >= controlSizes.erpContextRailMinimum;
      if (!wideEnough && storedArticleContext === undefined && host?.contains(document.activeElement))
        contextToggle.current?.focus({ preventScroll: true });
      setArticleRailWide(wideEnough);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [articleOverview, host, storedArticleContext]);

  const local = articleOverview
    ? storedArticleContext ?? (articleRailWide && !compactContext)
    : context?.key === routeScope ? context.local : localByDefault && !compactContext;
  const articleRail = articleOverview && local && articleRailWide;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const contextId = useId();
  return (
    <div
      ref={contextFrame}
      className={cn(styles.workContext, compactWorkspace && styles.compactWorkContext)}
      data-erp-context-layout={articleOverview ? (articleRail ? "rail" : "stacked") : undefined}
    >
      {!sales && (
        <Button
          ref={contextToggle}
          className={styles.contextToggle}
          variant="outline"
          size={articleOverview ? "sm" : "default"}
          type="button"
          aria-expanded={local}
          aria-controls={contextId}
          onClick={() => {
            if (articleOverview) saveArticleContext(!local);
            else chooseContext({ key: routeScope, local: !local });
          }}
        >
          {local
            ? L("Arbeitskontext ausblenden", "Hide workspace context")
            : L("Arbeitskontext", "Workspace context")}
        </Button>
      )}
      <RecordWorkspace
        className={cn(styles.frame, sales && styles.salesFrame)}
        navigation={
          !inlineFilters && (
            <div
              id={contextId}
              className={styles.local}
              ref={setHost}
              hidden={!sales && !local}
            />
          )
        }
      >
        <ErpFavoritesMutationError />
        <RecordNavigationSlot.Provider
          value={{ host: (inlineFilters ? screen?.filterHost : host) ?? null, setCompactContext }}
        >
          <div key={`${canonicalView ?? ""}:${screen?.resetCount ?? 0}`}>
            {children}
          </div>
        </RecordNavigationSlot.Provider>
      </RecordWorkspace>
    </div>
  );
}

function ErpTree({
  scope,
  active,
  dashboard,
}: {
  scope: NavCollapseScope;
  active?: ErpTarget;
  dashboard: boolean;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const transfer = useErpTransfer();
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
    const href = favorites?.targets.get(target.id)?.href;
    if (!href) return null;
    const TargetLink = target.settingsPath ? Link : ErpViewLink;
    return (
      <li key={target.id} className={styles.branch}>
        <div className={styles.row}>
          {descendants.length > 0 &&
            disclosure(target.id, target.label[locale], true)}
          <TargetLink
            href={href}
            aria-current={active?.id === target.id ? "page" : undefined}
          >
            {descendants.length === 0 && <Icon size={15} aria-hidden="true" />}
            <span>{target.label[locale]}</span>
          </TargetLink>
          {target.pinnable && <ErpFavoriteStar targetId={target.id} />}
        </div>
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
  return (
    <ul className={styles.branch}>
      <li className={styles.row}>
        <Link
          href={hrefOf(erpDashboard.routeKey)}
          aria-current={dashboard ? "page" : undefined}
        >
          <LayoutDashboard size={16} aria-hidden="true" />
          {erpAreas[0].label[locale]}
        </Link>
      </li>
      {transfer?.canTransfer && (
        <li className={styles.row}>
          <Link
            href={hrefOf(erpDataTransfer.routeKey)}
            aria-current={transfer.active ? "page" : undefined}
          >
            <ArrowDownUp size={16} aria-hidden="true" />
            <span>{erpDataTransfer.menuLabel[locale]}</span>
          </Link>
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
          <ErpFavoritesList markCurrent={false} />
        </div>
      </li>
      {erpAreas.map(({ id, label }) => {
        if (id === "dashboard") return null;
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
  const transfer = useErpTransfer();
  const transferError = transfer?.error && ![403, 404].includes(transfer.error.status);
  const FinanceSummary = favorites?.availableTargetIds.has("invoice-payments")
    ? homeSections.find(({ moduleId }) => moduleId === "finance")?.component
    : undefined;
  if (!favorites || favorites.loading) return <Loading label={t("loading")} />;
  if (
    !available && !transfer?.canTransfer && !transfer?.loading &&
    !transferError && !favorites.loadError
  )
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
      <PageHead title={erpDashboard.label[locale]} description="">
        {transfer?.canTransfer && (
          <Button asChild variant="outline">
            <Link href={hrefOf(erpDataTransfer.routeKey)}>
              <ArrowDownUp size={16} aria-hidden="true" />
              {erpDataTransfer.label[locale]}
            </Link>
          </Button>
        )}
      </PageHead>
      {transferError && (
        <Alert kind="warning">
          <p>
            {locale === "de"
              ? "Die Verfügbarkeit von Import und Export konnte nicht geladen werden."
              : "Could not load import and export availability."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={transfer?.refresh}>
            {locale === "de" ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      )}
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
