"use client";

import { useRef, useState } from "react";
import { ApiError } from "@/lib/api";

export function useReturnOperation<Request, Result>() {
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Request | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run({
    request,
    send,
    complete,
    failure,
    uncertain,
  }: {
    request: Request;
    send: (request: Request) => Promise<Result>;
    complete: (result: Result) => void;
    failure: (error: ApiError) => string;
    uncertain: string;
  }) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    const input = retry ?? request;
    try {
      const result = await send(input);
      setRetry(null);
      complete(result);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        [400, 401, 403, 404, 409, 422].includes(cause.status)
      ) {
        // Loss of access after an uncertain submission cannot settle that attempt.
        if (!retry || [400, 409, 422].includes(cause.status)) setRetry(null);
        setError(failure(cause));
      } else {
        setRetry(input);
        setError(uncertain);
      }
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return { busy, error, retry, run, setError, locked: () => operation.current };
}
