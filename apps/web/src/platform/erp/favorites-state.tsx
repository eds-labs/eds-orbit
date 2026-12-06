"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { paths } from "@orbit/api-client";
import { api, ApiError, collectionPath, patch } from "@/lib/api";

type FavoritesEndpoint = paths["/api/projects/{projectId}/erp-favorites"];
type FavoritesResponse =
  FavoritesEndpoint["get"]["responses"][200]["content"]["application/json"];
type FavoriteMutation =
  FavoritesEndpoint["patch"]["requestBody"]["content"]["application/json"];
type WithoutRevision<T> = T extends { revision: number }
  ? Omit<T, "revision">
  : never;
type FavoriteChange = WithoutRevision<FavoriteMutation>;

export type ErpFavorite = FavoritesResponse["items"][number];

export type ErpFavoriteTarget = {
  id: string;
  href: string;
  label: string;
  origin: string;
};

type FavoritesState = {
  items: readonly ErpFavorite[];
  targets: ReadonlyMap<string, ErpFavoriteTarget>;
  availableTargetIds: ReadonlySet<string>;
  activeTargetId?: string;
  navigationHref?: string;
  openNavigation?: () => void;
  enabled: boolean;
  loading: boolean;
  loadError: boolean;
  saving: boolean;
  mutationError: "conflict" | "save" | null;
  refresh: () => void;
  mutate: (change: FavoriteChange) => Promise<boolean>;
};

const FavoritesContext = createContext<FavoritesState | null>(null);

export function useErpFavorites() {
  return useContext(FavoritesContext);
}

type ProviderProps = {
  userId: string;
  projectId: string;
  enabled: boolean;
  targets: readonly ErpFavoriteTarget[];
  availabilityRevision?: string | number;
  activeTargetId?: string;
  navigationHref?: string;
  openNavigation?: () => void;
  children: ReactNode;
};

export function ErpFavoritesProvider(props: ProviderProps) {
  // The key changes before effects run, including for two different users
  // opening the same project in a retained shell.
  return (
    <ProjectFavorites
      key={JSON.stringify([props.userId, props.projectId])}
      {...props}
    />
  );
}

function ProjectFavorites({
  projectId,
  enabled,
  targets,
  availabilityRevision,
  activeTargetId,
  navigationHref,
  openNavigation,
  children,
}: ProviderProps) {
  const path = collectionPath(projectId, "erp-favorites");
  const [reload, setReload] = useState(0);
  const [settled, setSettled] = useState<{
    key: string;
    data: FavoritesResponse | null;
  }>();
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] =
    useState<FavoritesState["mutationError"]>(null);
  const lock = useRef(false);
  const key = JSON.stringify([availabilityRevision, reload]);
  const current = settled?.key === key ? settled : undefined;
  const data = enabled ? current?.data : null;
  const needsLoad = enabled && !current;

  function refresh() {
    setReload((count) => count + 1);
  }

  useEffect(() => {
    if (!needsLoad || saving) return;
    const controller = new AbortController();
    api<FavoritesResponse>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ key, data });
      },
      () => {
        if (!controller.signal.aborted) setSettled({ key, data: null });
      },
    );
    return () => controller.abort();
  }, [key, needsLoad, path, saving]);

  async function mutate(change: FavoriteChange) {
    if (!enabled || !data || lock.current) return false;
    lock.current = true;
    setSaving(true);
    setMutationError(null);
    try {
      const updated = await patch<FavoritesResponse>(path, {
        ...change,
        revision: data.revision,
      });
      setSettled({ key, data: updated });
      return true;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "ERP_FAVORITES_CONFLICT"
      ) {
        setMutationError("conflict");
        try {
          const updated = await api<FavoritesResponse>(path);
          setSettled({ key, data: updated });
        } catch {
          refresh();
        }
      } else {
        setMutationError("save");
        if (error instanceof ApiError && [401, 403, 404].includes(error.status))
          refresh();
      }
      return false;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <FavoritesContext.Provider
      value={{
        items: data?.items ?? [],
        targets: new Map(targets.map((target) => [target.id, target])),
        availableTargetIds: new Set(data?.availableTargetIds),
        activeTargetId,
        navigationHref,
        openNavigation,
        enabled,
        loading: needsLoad,
        loadError: current?.data === null,
        saving,
        mutationError,
        refresh,
        mutate,
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}
