/** An operation keeps its ID across transport retries. No automatic retry of a write. */
export function chatKitRequestBody(
  raw: string,
  context: {
    locale: "de" | "en";
    requestId?: string;
    pageContext?: unknown;
    focusProjectId?: string;
  },
) {
  const body = JSON.parse(raw) as {
    type: string;
    metadata?: Record<string, unknown>;
  };
  const writes =
    body.type === "threads.create" || body.type === "threads.add_user_message";
  return JSON.stringify({
    ...body,
    metadata: {
      locale: context.locale,
      ...(writes
        ? {
            requestId: body.metadata?.requestId ?? context.requestId,
            ...(context.pageContext
              ? { pageContext: context.pageContext }
              : {}),
            ...(context.focusProjectId
              ? { focusProjectId: context.focusProjectId }
              : {}),
          }
        : {}),
    },
  });
}

/** A lost HTTP response must not create a second paid run on an SDK retry. */
export function chatKitRequestLedger() {
  let pending: { raw: string; body: string } | null = null;
  return {
    prepare(raw: string, context: Parameters<typeof chatKitRequestBody>[1]) {
      const { type } = JSON.parse(raw) as { type: string };
      if (type !== "threads.create" && type !== "threads.add_user_message")
        return chatKitRequestBody(raw, context);
      if (pending?.raw === raw) return pending.body;
      const body = chatKitRequestBody(raw, context);
      pending = { raw, body };
      return body;
    },
    acknowledge(raw: string) {
      if (pending?.raw === raw) pending = null;
    },
  };
}
