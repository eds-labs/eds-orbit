import {
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
} from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isIP } from "node:net";
import { performance } from "node:perf_hooks";
import {
  isPublicAddress,
  resolvePublic,
} from "../../../../../packages/knowledge/src/safe-fetch.ts";

export const SEO_AUDIT_USER_AGENT = "EDS-Orbit-SEO/1.0";
const MAX_RESPONSE_BYTES = 512_000;
const REQUEST_TIMEOUT_MS = 6_000;
const AZURE_PLATFORM_ADDRESS = "168.63.129.16";

/** Single server-side observation. Both durations include DNS and connection setup. */
export type AuditHttpTiming = { headersMs: number; responseMs: number };

export type AuditResponse = {
  status: number;
  location: string | null;
  contentType: string;
  robotsHeaders: string[];
  body: string;
  timing?: AuditHttpTiming;
  bodyError?: "compressed" | "oversized" | "invalid_encoding";
};

export type AuditFetch = (
  url: URL,
  signal: AbortSignal,
) => Promise<AuditResponse>;
type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;
type Dial = (
  url: URL,
  options: RequestOptions,
  onResponse: (response: IncomingMessage) => void,
) => ClientRequest;

export async function fetchAuditUrl(
  url: URL,
  parentSignal: AbortSignal,
  dependencies: {
    resolve?: Resolve;
    dial?: Dial;
  } = {},
): Promise<AuditResponse> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !host.includes(".") ||
    isIP(host)
  ) {
    throw new Error("SEO_CRAWL_TARGET_BLOCKED");
  }
  const requestStarted = performance.now();
  const elapsed = () => Math.round(performance.now() - requestStarted);
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  ]);
  signal.throwIfAborted();
  const addresses = await (dependencies.resolve?.(host) ??
    resolvePublic(host, undefined, REQUEST_TIMEOUT_MS));
  signal.throwIfAborted();
  if (
    !addresses.length ||
    addresses.some(
      ({ address, family }) =>
        family !== isIP(address) ||
        !isPublicAddress(address) ||
        address === AZURE_PLATFORM_ADDRESS,
    )
  ) {
    throw new Error("SEO_CRAWL_TARGET_BLOCKED");
  }
  const selected = addresses[0]!;
  const dial =
    dependencies.dial ??
    (url.protocol === "https:" ? httpsRequest : httpRequest);
  return new Promise((resolve, reject) => {
    const request = dial(
      url,
      {
        method: "GET",
        agent: false,
        signal,
        maxHeaderSize: 16_384,
        rejectUnauthorized: true,
        lookup: (_hostname, options, callback) => {
          const respond = callback as (
            error: NodeJS.ErrnoException | null,
            value: typeof selected | (typeof selected)[] | string,
            family?: number,
          ) => void;
          if (options.all) respond(null, [selected]);
          else respond(null, selected.address, selected.family);
        },
        headers: {
          "user-agent": SEO_AUDIT_USER_AGENT,
          accept:
            "text/html, application/xhtml+xml, application/xml, text/xml, text/plain",
          "accept-encoding": "identity",
        },
      },
      (response) => {
        const headersMs = elapsed();
        const result: AuditResponse = {
          status: response.statusCode ?? 502,
          location: response.headers.location ?? null,
          contentType: (response.headers["content-type"] ?? "")
            .split(";")[0]!
            .trim()
            .toLowerCase(),
          robotsHeaders: response.headersDistinct?.["x-robots-tag"] ?? [],
          body: "",
        };
        const failBody = (
          bodyError: NonNullable<AuditResponse["bodyError"]>,
        ) => {
          resolve({ ...result, bodyError });
          response.destroy();
        };
        response.on("error", reject);
        if (result.status !== 200) {
          resolve(result);
          response.destroy();
          return;
        }
        if (
          response.headers["content-encoding"] &&
          response.headers["content-encoding"] !== "identity"
        ) {
          failBody("compressed");
          return;
        }
        if (
          Number(response.headers["content-length"] ?? 0) > MAX_RESPONSE_BYTES
        ) {
          failBody("oversized");
          return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) failBody("oversized");
          else chunks.push(chunk);
        });
        response.on("end", () => {
          const responseMs = elapsed();
          try {
            resolve({
              ...result,
              timing: { headersMs, responseMs },
              body: new TextDecoder("utf-8", { fatal: true }).decode(
                Buffer.concat(chunks),
              ),
            });
          } catch {
            failBody("invalid_encoding");
          }
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}
