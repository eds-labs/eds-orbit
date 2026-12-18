"use client";

import { Plus, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type SetStateAction,
} from "react";
import { Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { cn } from "@/lib/utils";
import { useShell } from "@/platform/shell/shell-context";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { orderDraftHref, orderListResumeHref, salesOrdersVisit } from "./api";

type WorkTab = {
  key: string;
  href: string;
  title: string;
  dirty?: boolean;
  saving?: boolean;
};

function createWorkStore() {
  let tabs: readonly WorkTab[] = [];
  const values = new Map<string, Map<string, unknown>>();
  const mountedSaves = new Map<string, () => Promise<boolean>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listen) => listen());
  return {
    subscribe(listen: () => void) {
      listeners.add(listen);
      return () => {
        listeners.delete(listen);
      };
    },
    tabs: () => tabs,
    attachSave(key: string, save: () => Promise<boolean>) {
      mountedSaves.set(key, save);
      return () => {
        if (mountedSaves.get(key) === save) mountedSaves.delete(key);
      };
    },
    save(key: string) {
      return mountedSaves.get(key)?.() ?? Promise.resolve(false);
    },
    canSave(key: string) {
      return mountedSaves.has(key);
    },
    remember(tab: WorkTab) {
      const current = tabs.find((entry) => entry.key === tab.key);
      if (
        current &&
        Object.keys(tab).every(
          (key) => current[key as keyof WorkTab] === tab[key as keyof WorkTab],
        )
      )
        return;
      tabs = current
        ? tabs.map((entry) =>
            entry.key === tab.key ? { ...entry, ...tab } : entry,
          )
        : [...tabs, tab];
      notify();
    },
    close(key: string) {
      tabs = tabs.filter((tab) => tab.key !== key);
      values.delete(key);
      notify();
    },
    read<T>(key: string, field: string, initial: T): T {
      const fields = values.get(key);
      return fields?.has(field) ? (fields.get(field) as T) : initial;
    },
    write<T>(key: string, field: string, next: SetStateAction<T>, initial: T) {
      const previous = this.read(key, field, initial);
      const value =
        typeof next === "function" ? (next as (value: T) => T)(previous) : next;
      if (Object.is(value, previous)) return;
      let fields = values.get(key);
      if (!fields) {
        fields = new Map();
        values.set(key, fields);
      }
      fields.set(field, value);
      notify();
    },
    initialize<T>(key: string, field: string, value: T) {
      if (values.get(key)?.has(field)) return;
      if (!values.has(key)) values.set(key, new Map());
      values.get(key)!.set(field, value);
    },
    reset(key: string) {
      values.delete(key);
      notify();
    },
  };
}

const WorkContext = createContext<ReturnType<typeof createWorkStore> | null>(
  null,
);
const noTabs: readonly WorkTab[] = [];
const emptyTabs = () => noTabs;

export function SalesWorkProvider({ children }: PropsWithChildren) {
  const [store] = useState(createWorkStore);
  const tabs = useSyncExternalStore(store.subscribe, store.tabs, emptyTabs);
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const transition = useRecordTransition({
    dirty: tabs.some((tab) => tab.dirty),
    saving: tabs.some((tab) => tab.saving),
    save: async () => false,
    discard: () => tabs.forEach((tab) => store.close(tab.key)),
    locale,
    workspacePath: hrefOf("home"),
    saveBlockReason:
      locale === "de"
        ? "Speichere die offenen Vorgänge vor dem Verlassen des Projekts."
        : "Save the open documents before leaving the project.",
  });
  return (
    <WorkContext.Provider value={store}>
      {children}
      {transition.dialog}
    </WorkContext.Provider>
  );
}

export function useSalesWork() {
  const store = useContext(WorkContext);
  if (!store) throw new Error("Sales workspace required");
  return store;
}

export function useWorkDraft<T>(
  key: string,
  field: string,
  initialValue: T | (() => T),
) {
  const store = useSalesWork();
  const [initial] = useState(initialValue);
  useEffect(
    () => store.initialize(key, field, initial),
    [store, key, field, initial],
  );
  const value = useSyncExternalStore(
    store.subscribe,
    () => store.read(key, field, initial),
    () => initial,
  );
  return [
    value,
    (next: SetStateAction<T>) => store.write(key, field, next, initial),
  ] as const;
}

export function SalesWorkTabs({
  activeKey,
  onCloseActive,
  showNewOrder = true,
  fallbackHref,
  compact = false,
}: {
  activeKey?: string;
  onCloseActive?: () => void;
  showNewOrder?: boolean;
  fallbackHref?: string;
  compact?: boolean;
}) {
  const work = useSalesWork();
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const tabs = useSyncExternalStore(work.subscribe, work.tabs, emptyTabs);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const bar = useRef<HTMLElement>(null);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const orderList = hrefOf("sales-orders");
  const visit = useSearchParams().get(salesOrdersVisit);
  const [closing, setClosing] = useState<string>();
  const canSave =
    closing !== undefined && closing === activeKey && work.canSave(closing);
  const transition = useRecordTransition({
    dirty: false,
    saving: tabs.some((tab) => tab.key === closing && tab.saving),
    save: () => (closing ? work.save(closing) : Promise.resolve(false)),
    discard: () => {},
    locale,
    saveBlockReason: canSave
      ? undefined
      : L("Zum Speichern öffne den Vorgang.", "Open the document to save it."),
  });
  const active = tabs.find((tab) => tab.key === activeKey);

  function open(tab: WorkTab) {
    router.push(tab.href);
  }

  function close(tab: WorkTab, index: number) {
    if (tab.saving) return;
    setClosing(tab.key);
    transition.run(() => {
      const neighbor = tabs[index + 1] ?? tabs[index - 1];
      if (tab.key === activeKey) {
        onCloseActive?.();
        const closingVisit = new URL(
          tab.href,
          window.location.origin,
        ).searchParams.get(salesOrdersVisit);
        router.push(
          neighbor?.href ??
            fallbackHref ??
            orderListResumeHref(orderList, closingVisit),
        );
      }
      work.close(tab.key);
      if (tab.key !== activeKey)
        requestAnimationFrame(() =>
          (neighbor
            ? buttons.current.get(neighbor.key)
            : bar.current?.querySelector("button")
          )?.focus(),
        );
    }, tab.dirty === true);
  }

  if (!tabs.length) return null;
  return (
    <nav
      ref={bar}
      className={cn("flex max-w-full items-center gap-1 overflow-x-auto py-1", !compact && "mb-3")}
      aria-label={L("Offene Vertriebsvorgänge", "Open sales documents")}
    >
      {tabs.map((tab, index) => {
        const sameTitle = tabs.filter(({ title }) => title === tab.title);
        const title =
          sameTitle.length > 1
            ? `${tab.title} ${sameTitle.indexOf(tab) + 1}`
            : tab.title;
        return (
          <div
            key={tab.key}
            className="flex shrink-0 items-center rounded-md border border-border"
          >
            <Button
              ref={(element) => {
                if (element) buttons.current.set(tab.key, element);
                else buttons.current.delete(tab.key);
              }}
              type="button"
              size="sm"
              className={cn(
                "min-h-11 min-w-0 max-w-[min(60vw,20rem)] justify-start sm:min-h-9",
                compact && "md:min-h-8",
              )}
              title={title}
              variant={tab.key === activeKey ? "default" : "ghost"}
              aria-current={tab.key === activeKey ? "page" : undefined}
              aria-label={
                tab.dirty
                  ? L(`${title}, ungespeichert`, `${title}, unsaved`)
                  : title
              }
              disabled={Boolean(active?.saving && tab.key !== activeKey)}
              onClick={() => open(tab)}
              onKeyDown={(event) => {
                if (event.key === "Delete") {
                  event.preventDefault();
                  close(tab, index);
                  return;
                }
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? tabs.length - 1
                      : event.key === "ArrowRight"
                        ? (index + 1) % tabs.length
                        : event.key === "ArrowLeft"
                          ? (index + tabs.length - 1) % tabs.length
                          : null;
                if (next === null) return;
                event.preventDefault();
                buttons.current.get(tabs[next]!.key)?.focus();
              }}
            >
              <span className="truncate">{title}</span>
              {tab.dirty && <span aria-hidden="true"> •</span>}
            </Button>
            <Button
              type="button"
              size="icon"
              className={cn(
                "min-h-11 min-w-11 sm:min-h-9 sm:min-w-9",
                compact && "md:size-8 md:min-h-8 md:min-w-8",
              )}
              variant="ghost"
              disabled={tab.saving}
              aria-label={L(`${title} schließen`, `Close ${title}`)}
              onClick={() => close(tab, index)}
            >
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
        );
      })}
      {showNewOrder && (
        <Button
          className={cn("min-h-11 shrink-0 sm:min-h-9", compact && "md:min-h-8")}
          type="button"
          size="sm"
          variant="outline"
          disabled={active?.saving}
          onClick={() =>
            router.push(
              orderDraftHref(
                hrefOf("sales-record"),
                "create",
                undefined,
                true,
                crypto.randomUUID(),
                false,
                visit,
              ),
            )
          }
        >
          <Plus aria-hidden="true" size={16} />
          {L("Neuer Auftrag", "New order")}
        </Button>
      )}
      {transition.dialog}
    </nav>
  );
}
