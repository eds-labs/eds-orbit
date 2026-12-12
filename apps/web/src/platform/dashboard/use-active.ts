"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { DashboardActive } from "./api";

const ACCESS_CHECK_MS = 60_000;

type Answer = {
  path: string;
  data?: DashboardActive;
  error?: unknown;
};

/** Revalidate metadata and access without remounting an unchanged grid. */
export function useDashboardActive(path: string) {
  const [answer, setAnswer] = useState<Answer>();
  const load = useRef<() => void>(() => {});
  const refresh = useCallback(() => load.current(), []);
  useEffect(() => {
    let active = true;
    let pending: AbortController | undefined;
    function stop() {
      pending?.abort();
      pending = undefined;
    }
    function run() {
      if (!active || document.hidden) return;
      stop();
      const request = new AbortController();
      pending = request;
      void api<DashboardActive>(path, {
        signal: request.signal,
        cache: "no-store",
      })
        .then(
          (data) => {
            if (!active || request.signal.aborted) return;
            setAnswer((previous) =>
              previous?.path === path &&
              JSON.stringify(previous.data) === JSON.stringify(data)
                ? previous
                : { path, data },
            );
          },
          (error: unknown) => {
            if (active && !request.signal.aborted) setAnswer({ path, error });
          },
        )
        .finally(() => {
          if (pending === request) pending = undefined;
        });
    }
    function visibility() {
      if (document.hidden) stop();
      else run();
    }
    load.current = run;
    run();
    const timer = window.setInterval(run, ACCESS_CHECK_MS);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      stop();
      load.current = () => {};
      window.clearInterval(timer);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [path]);
  return { ...(answer?.path === path ? answer : undefined), refresh };
}
