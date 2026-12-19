import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";

type QueryState<T> = {
  revision: number;
  settledPath: string | null;
  settledSourceRevision?: number;
  lastSuccess: { path: string; data: T } | null;
  error: Error | null;
};

// Keep the currently selected record during refresh while rejecting responses
// from superseded requests. The editing hook owns unsaved field values.
export function useInventoryQuery<T>(path: string | null, sourceRevision?: number) {
  const [state, setState] = useState<QueryState<T>>({
    revision: 0,
    settledPath: null,
    lastSuccess: null,
    error: null,
  });
  const revision = state.revision;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        setState((current) =>
          current.revision === revision
            ? {
                ...current,
                settledPath: path,
                settledSourceRevision: sourceRevision,
                lastSuccess: { path, data },
                error: null,
              }
            : current,
        );
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        const error =
          reason instanceof Error ? reason : new Error("Request failed");
        const inaccessible =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        setState((current) =>
          current.revision === revision
            ? {
                ...current,
                settledPath: path,
                settledSourceRevision: sourceRevision,
                lastSuccess: inaccessible ? null : current.lastSuccess,
                error,
              }
            : current,
        );
      },
    );
    return () => controller.abort();
  }, [path, revision, sourceRevision]);

  const settled = path !== null && state.settledPath === path && state.settledSourceRevision === sourceRevision;
  const data = state.lastSuccess?.path === path ? state.lastSuccess.data : null;
  function refresh(confirmed?: T) {
    setState((current) => ({
      ...current,
      revision: current.revision + 1,
      settledPath: null,
      lastSuccess:
        confirmed !== undefined && path
          ? { path, data: confirmed }
          : current.lastSuccess,
      error: null,
    }));
  }
  return {
    data,
    last: state.lastSuccess?.data ?? null,
    fresh: settled && !state.error ? data : null,
    error: settled ? state.error : null,
    loading: !!path && !settled,
    refresh,
  };
}
