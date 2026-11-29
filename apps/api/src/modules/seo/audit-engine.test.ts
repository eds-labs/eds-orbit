import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { analyzeAuditHtml, parseAuditSitemap } from "./audit-analysis.ts";
import { runSeoAudit } from "./audit-engine.ts";
import {
  fetchAuditUrl,
  SEO_AUDIT_USER_AGENT,
  type AuditResponse,
} from "./audit-transport.ts";

const websiteUrl = "https://site.example/";
const input = { websiteUrl, blockedHosts: ["orbit.example"] };
const html = (body: string, fields: Partial<AuditResponse> = {}) => ({
  status: 200,
  contentType: "text/html",
  robotsHeader: "",
  location: null,
  body,
  ...fields,
});
const status = (value: number, location: string | null = null) =>
  html("", { status: value, location });
const robots = (body: string) => html(body, { contentType: "text/plain" });
const sitemap = (body: string) =>
  html(body, { contentType: "application/xml" });

function fixture(responses: Record<string, AuditResponse>) {
  return vi.fn(async (url: URL) => {
    expect(url.origin).toBe(new URL(websiteUrl).origin);
    expect(url.search).toBe("");
    return responses[url.pathname] ?? status(404);
  });
}

describe("SEO audit observations", () => {
  it("finds observed technical issues, with URL and status evidence from fetched pages", async () => {
    const fetch = fixture({
      "/robots.txt": robots(
        "User-agent: EDS-Orbit-SEO\nDisallow: /robots-blocked\nSitemap: https://site.example/sitemap.xml",
      ),
      "/sitemap.xml": sitemap(
        "<sitemapindex><sitemap><loc>https://site.example/news.xml</loc></sitemap></sitemapindex>",
      ),
      "/news.xml": sitemap(
        "<urlset><url><loc>https://site.example/news</loc></url></urlset>",
      ),
      "/": html(
        '<title>Shared title</title><h1>Home</h1><h1>Secondary</h1><img src="/none"><a href="/news">News</a><a href="/missing">Missing</a><a href="/robots-blocked">Denied</a><a href="/redirect-loop">Circular</a><a href="/leave-site">External redirect</a><a href="/private?tracking=value">Query</a><a href="https://external.example/">External</a>',
      ),
      "/news": html(
        '<title>Shared title</title><meta name="robots" content="noindex"><link rel="canonical" href="/"><script type="application/ld+json">{ malformed }</script><a href="/missing">Missing again</a>',
      ),
      "/redirect-loop": status(301, "/redirect-loop"),
      "/leave-site": status(302, "https://external.example/"),
    });
    const onProgress = vi.fn(async () => {});
    const result = await runSeoAudit({ ...input, onProgress }, { fetch });
    expect(onProgress).toHaveBeenLastCalledWith({
      checkedUrls: 3,
      requests: 8,
    });
    expect(result.coverage).toContain("robots_disallowed_paths");
    expect(result.coverage).toContain("redirect_outside_scope");
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: websiteUrl,
          code: "H1_COUNT",
          evidence: { count: 2 },
        }),
        expect.objectContaining({
          url: websiteUrl,
          code: "IMAGE_ALT_MISSING",
          evidence: { count: 1 },
        }),
        expect.objectContaining({
          url: websiteUrl,
          code: "DESCRIPTION_MISSING",
        }),
        expect.objectContaining({
          url: websiteUrl,
          source: "crawl",
          code: "BROKEN_INTERNAL_LINK",
          evidence: { target: websiteUrl + "missing", status: 404 },
        }),
        expect.objectContaining({
          url: websiteUrl + "news",
          code: "BROKEN_INTERNAL_LINK",
          evidence: { target: websiteUrl + "missing", status: 404 },
        }),
        expect.objectContaining({
          url: websiteUrl + "news",
          code: "TITLE_DUPLICATE",
          evidence: { sameAs: websiteUrl },
        }),
        expect.objectContaining({
          url: websiteUrl + "news",
          code: "NOINDEX_IN_SITEMAP",
          evidence: { meta: true, responseHeader: false },
        }),
        expect.objectContaining({
          url: websiteUrl + "news",
          code: "CANONICAL_DIFFERENT",
          evidence: { target: websiteUrl, outsideScope: false },
        }),
        expect.objectContaining({
          url: websiteUrl + "news",
          code: "STRUCTURED_DATA_INVALID",
        }),
        expect.objectContaining({
          url: websiteUrl + "redirect-loop",
          code: "REDIRECT_LOOP",
        }),
        expect.objectContaining({
          url: websiteUrl + "leave-site",
          code: "REDIRECT_OUTSIDE_SCOPE",
        }),
      ]),
    );
    expect(fetch.mock.calls.map(([url]) => url.pathname)).not.toContain(
      "/robots-blocked",
    );
  });

  it("blocks paths outside the approved prefix including redirect hops and sitemap input", async () => {
    const fetch = fixture({
      "/docs/": html(
        '<a href="/docs/two">Two</a><a href="/docshare">Other</a>',
      ),
      "/docs/two": status(301, "/private"),
      "/docs/sitemap.xml": sitemap(
        "<urlset><url><loc>https://site.example/outside</loc></url></urlset>",
      ),
    });
    const result = await runSeoAudit(
      {
        ...input,
        websiteUrl: websiteUrl + "docs/",
        sitemapUrls: [
          websiteUrl + "docs/sitemap.xml",
          websiteUrl + "other.xml",
        ],
        knownUrls: [websiteUrl + "private"],
      },
      { fetch },
    );
    expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/robots.txt",
      "/docs/sitemap.xml",
      "/docs/",
      "/docs/two",
    ]);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "REDIRECT_OUTSIDE_SCOPE" }),
      ]),
    );
  });

  it("fails closed when robots cannot be read", async () => {
    const fetch = fixture({ "/robots.txt": status(503) });
    const result = await runSeoAudit(input, { fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.checkedUrls).toBe(0);
    expect(result.coverage).toContain("robots_unavailable");
  });

  it("validates same-origin robots redirects and applies the robots file to the page", async () => {
    const fetch = fixture({
      "/robots.txt": status(301, "/public/robots.txt"),
      "/public/robots.txt": robots("User-agent: *\nDisallow: /"),
    });
    const result = await runSeoAudit(input, { fetch });
    expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/robots.txt",
      "/public/robots.txt",
    ]);
    expect(result.coverage).toContain("robots_disallowed_paths");
  });

  it("respects the page and depth limits and stops the run when the site rate-limits it", async () => {
    const responses = {
      "/": html('<a href="/one">One</a><a href="/two">Two</a>'),
      "/one": status(429),
      "/two": html("Two"),
    };
    const shallow = await runSeoAudit(
      { ...input, maxDepth: 0 },
      { fetch: fixture(responses) },
    );
    expect(shallow.checkedUrls).toBe(1);
    expect(shallow.coverage).toContain("depth_limit");
    const bounded = await runSeoAudit(
      { ...input, maxPages: 1 },
      { fetch: fixture(responses) },
    );
    expect(bounded.checkedUrls).toBe(1);
    expect(bounded.coverage).toContain("page_limit");
    const fetch = fixture(responses);
    const limited = await runSeoAudit(input, { fetch });
    expect(limited.coverage).toContain("site_rate_limit");
    expect(fetch.mock.calls.map(([url]) => url.pathname)).not.toContain("/two");
  });

  it("cancels before the next request and observes changed authorization before I/O", async () => {
    const controller = new AbortController();
    const fetch = fixture({});
    const onProgress = vi.fn(async () =>
      controller.abort(new Error("cancelled")),
    );
    await expect(
      runSeoAudit(
        { ...input, signal: controller.signal, onProgress },
        { fetch },
      ),
    ).rejects.toThrow("cancelled");
    await expect(
      runSeoAudit(
        {
          ...input,
          onProgress: async () => {
            throw new Error("access revoked");
          },
        },
        { fetch },
      ),
    ).rejects.toThrow("access revoked");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    "https://orbit.example/",
    "https://tools.orbit.example/",
    "https://service.internal/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://site.example:1234/",
  ])(
    "rejects denied registered targets before transport",
    async (websiteUrl) => {
      const fetch = vi.fn();
      await expect(
        runSeoAudit({ ...input, websiteUrl }, { fetch }),
      ).rejects.toThrow("SEO_CRAWL_WEBSITE_NOT_ALLOWED");
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("labels an explicitly approved HTTP site without following an unapproved new origin", async () => {
    const fetch = vi.fn(async (url: URL) =>
      url.pathname === "/" ? status(301, websiteUrl) : status(404),
    );
    const result = await runSeoAudit(
      { ...input, websiteUrl: "http://site.example/" },
      { fetch },
    );
    expect(result.findings.map(({ code }) => code)).toContain("HTTPS_ABSENT");
    expect(fetch.mock.calls.every(([url]) => url.protocol === "http:")).toBe(
      true,
    );
  });
});

describe("inert SEO document parsing", () => {
  it("captures HTML semantics without returning arbitrary external text", () => {
    const result = analyzeAuditHtml(
      '<title>Title &amp; display</title><meta name="description" content="Example"><h1>Title</h1><img alt=""><template><h1>Hidden</h1><a href="/hidden">Hidden</a></template><script type="application/ld+json">{"@type":"WebPage","name":"Ignored text"}</script><script>console.log("never runs")</script>',
    );
    expect(result).toMatchObject({
      headings: 1,
      titles: ["Title & display"],
      descriptionCount: 1,
      missingAlt: 0,
      anchors: [],
      jsonLd: 1,
      invalidJsonLd: 0,
    });
    expect(JSON.stringify(result)).not.toContain("Ignored text");
  });

  it("recognizes ordinary sitemap and index syntax, limiting discovered locations", () => {
    const sample =
      '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://site.example/a&amp;b</loc></url><url><loc>https://site.example/b</loc></url></urlset>';
    expect(parseAuditSitemap(sample, 1)).toEqual({
      kind: "urlset",
      locations: ["https://site.example/a&b"],
      truncated: true,
    });
  });

  it.each([
    "<urlset><url><loc>https://site.example/</url></loc></urlset>",
    '<urlset xmlns="first" xmlns="second"></urlset>',
    "<urlset/><urlset/>",
    "<!DOCTYPE urlset><urlset/>",
    "<urlset><url><loc>&unknown;</loc></url></urlset>",
    "<html></html>",
  ])("rejects unsupported or invalid sitemap markup", (xml) => {
    expect(() => parseAuditSitemap(xml, 10)).toThrow("SEO_SITEMAP_XML_INVALID");
  });
});

describe("SEO audit transport", () => {
  it.each(["10.0.0.2", "fd00::1", "::ffff:127.0.0.1", "168.63.129.16"])(
    "rejects non-public or reserved DNS answers before opening a socket",
    async (address) => {
      const resolve = vi.fn(async () => [
        { address: "93.184.216.34", family: 4 },
        { address, family: address.includes(":") ? 6 : 4 },
      ]);
      const dial = vi.fn();
      await expect(
        fetchAuditUrl(new URL(websiteUrl), new AbortController().signal, {
          resolve,
          dial,
        }),
      ).rejects.toThrow("SEO_CRAWL_TARGET_BLOCKED");
      expect(dial).not.toHaveBeenCalled();
    },
  );

  it("honors an abort during DNS before dialing the request", async () => {
    const controller = new AbortController();
    const resolve = vi.fn(async () => {
      controller.abort(new Error("request canceled"));
      return [{ address: "93.184.216.34", family: 4 }];
    });
    const dial = vi.fn();
    await expect(
      fetchAuditUrl(new URL(websiteUrl), controller.signal, { resolve, dial }),
    ).rejects.toThrow("request canceled");
    expect(dial).not.toHaveBeenCalled();
  });

  it("pins the verified address with the original host, no credential headers, and a strict byte limit", async () => {
    const resolve = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700::1111", family: 6 },
    ]);
    const dial: NonNullable<Parameters<typeof fetchAuditUrl>[2]>["dial"] = (
      url,
      options,
      onResponse,
    ) => {
      expect(url.hostname).toBe("site.example");
      expect(options.rejectUnauthorized).toBe(true);
      expect(options.headers).toMatchObject({
        "user-agent": SEO_AUDIT_USER_AGENT,
        "accept-encoding": "identity",
      });
      expect(options.headers).not.toHaveProperty("cookie");
      expect(options.headers).not.toHaveProperty("authorization");
      const pinned = vi.fn();
      options.lookup?.(url.hostname, { family: 0, all: true }, pinned);
      expect(pinned).toHaveBeenCalledWith(null, [
        { address: "93.184.216.34", family: 4 },
      ]);
      const response = Object.assign(new PassThrough(), {
        statusCode: 200,
        headers: { "content-type": "text/html", "content-length": "512001" },
      });
      return Object.assign(new EventEmitter(), {
        end: () => onResponse(response as unknown as IncomingMessage),
      }) as unknown as ClientRequest;
    };
    await expect(
      fetchAuditUrl(new URL(websiteUrl), new AbortController().signal, {
        resolve,
        dial,
      }),
    ).resolves.toMatchObject({
      status: 200,
      body: "",
      bodyError: "oversized",
    });
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
