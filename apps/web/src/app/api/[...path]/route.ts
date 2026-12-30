import type { NextRequest } from "next/server";
import { forwardToApi } from "@/lib/api-upstream";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const forwardedHeaders = [
  "accept",
  "content-type",
  "cookie",
  // A reconnecting EventSource resumes after its last event (WP4.3 Part B).
  "last-event-id",
  "origin",
  "user-agent",
  "x-csrf-token",
  // A platform file upload's type and name (WP4.6); the API validates both.
  "x-file-name",
  "x-file-type",
  "x-slack-signature",
  "x-slack-request-timestamp",
  // Telegram authenticates its webhook calls with this header.
  "x-telegram-bot-api-secret-token",
];
/**
 * OAuth clients (MCP) authenticate token, revoke and introspect calls with it;
 * public API clients send their session's bearer token in it (WP4.2b).
 */
const oauthHeaders = [...forwardedHeaders, "authorization"];
// The public API (WP4.2b) authenticates by key, origin and bearer token only
// and never reads a cookie, so an Orbit session cookie does not travel there.
const publicHeaders = oauthHeaders.filter((name) => name !== "cookie");
// The versioned API (ADR 0029) also reads a write's Idempotency-Key and a
// cached read's If-None-Match (304 answers).
const v1Headers = [...publicHeaders, "idempotency-key", "if-none-match"];
const desktopHeaders = [...publicHeaders, "x-orbit-pack-device", "x-orbit-pack-credential"];
// A provider's webhook (WP4.2a) is signed with headers of its own choosing
// (x-hub-signature-256, stripe-signature, webhook-id ...), so under
// /api/hooks/ every header passes except these. The hooks route reads no
// cookie or session, and the client address is set by the proxy alone.
const hookDropped = new Set([
  "accept-encoding",
  "connection",
  "content-length",
  "cookie",
  "expect",
  "forwarded",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-real-ip",
]);
const hookHeaders = (request: NextRequest) =>
  [...request.headers.keys()].filter(
    (name) =>
      !hookDropped.has(name) &&
      !/^(x-orbit-|x-forwarded-|x-middleware-|x-nextjs-|sec-)/.test(name),
  );
async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  if (
    path.some(
      (segment) =>
        segment === "." || segment === ".." || segment.includes("\0"),
    )
  )
    return Response.json(
      { error: { code: "INVALID_PATH", message: "Invalid API path." } },
      { status: 400 },
    );
  // Authorization only under /api/auth/oauth2/, /api/public/ and /api/v1/:
  // nowhere else does the API read it. The versioned API (ADR 0029) takes a
  // project API key and, like the public API, never an Orbit session cookie.
  const oauth = path[0] === "auth" && path[1] === "oauth2";
  const desktop = path[0] === "desktop" && path[1] === "v1" &&
    path[2] === "projects" && path[4] === "packtisch";
  const desktopSetup = request.method === "GET" && path.length === 4 &&
    path[0] === "desktop" && path[1] === "v1" && path[2] === "packtisch" &&
    (path[3] === "compatibility" || path[3] === "projects");
  // Their answers carry their own caching (ETag reads, immutable media), which
  // websites and their CDNs rely on while Orbit is unreachable.
  const socialMediaContent = request.method === "GET" && path.length === 6 &&
    path[0] === "projects" && path[2] === "social" && path[3] === "media" && path[5] === "content";
  const cacheable =
    path[0] === "v1" ||
    (path[0] === "public" && path[1] === "cms" && path[2] === "media");
  return forwardToApi(
    request,
    `/api/${path.map((segment) => encodeURIComponent(segment)).join("/")}`,
    path[0] === "hooks"
      ? hookHeaders(request)
      : desktop
        ? desktopHeaders
        : desktopSetup
        ? publicHeaders
        : path[0] === "v1"
        ? v1Headers
        : path[0] === "public"
          ? publicHeaders
          : socialMediaContent
            ? [...forwardedHeaders, "range"]
            : oauth
            ? oauthHeaders
            : forwardedHeaders,
    { keepCaching: cacheable },
  );
}
export {
  proxy as GET,
  proxy as POST,
  proxy as PATCH,
  proxy as PUT,
  proxy as DELETE,
  proxy as OPTIONS,
  proxy as HEAD,
};
