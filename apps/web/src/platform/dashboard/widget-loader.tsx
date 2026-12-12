"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { useWorkspace } from "@/components/workspace-context";
import { useDashboardWidget } from "./widget-context";

export function useDashboardWidgetResource<T>(path: string) {
  const widget = useDashboardWidget();
  if (!widget) throw new Error("Dashboard widget context required");
  const { visible, requests, instance } = widget;
  const { revision } = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    requests: typeof requests;
    data?: T;
    error?: unknown;
    checkedAt?: Date;
  }>();
  useEffect(() => {
    if (!visible) return;
    let active = true;
    const job = requests.acquire<T>(path);
    void job.promise.then(
      (data) => {
        if (active)
          setResult({ path, revision, requests, data, checkedAt: new Date() });
      },
      (error: unknown) => {
        if (active) setResult({ path, revision, requests, error });
      },
    );
    return () => {
      active = false;
      job.release();
    };
  }, [path, attempt, visible, revision, requests]);

  const seconds = instance.config.refreshSeconds ?? 0;
  useEffect(() => {
    if (!visible || !seconds) return;
    const timer = window.setInterval(refresh, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [refresh, seconds, visible]);

  const current =
    result?.path === path &&
    result.revision === revision &&
    result.requests === requests
      ? result
      : undefined;
  return {
    ...current,
    refresh,
    denied:
      current?.error instanceof ApiError &&
      [401, 403, 404].includes(current.error.status),
  };
}
