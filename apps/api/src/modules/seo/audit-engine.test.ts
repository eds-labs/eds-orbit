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
  robotsHeaders: [],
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

  it("validates HTML hreflang without fetching external or unobserved alternate pages", async () => {
    const fetch = fixture({
      "/": html(`<head>
        <link rel="alternate" hreflang="en-GB" href="${websiteUrl}">
        <link rel="alternate" hreflang="EN-gb" href="${websiteUrl}other">
        <link rel="alternate" hreflang="de" href="${websiteUrl}de">
        <link rel="alternate" hreflang="pt" href="/relative">
        <link rel="alternate" hreflang="x-default" href="https://external.example/">
        <link rel="alternate" hreflang="de_DE" href="${websiteUrl}">
        <link rel="alternate" hreflang="zh-Hant-TW" href="${websiteUrl}">
      </head><body>
        <h1>Home</h1><a href="/de">German</a>
        <link rel="alternate" hreflang="fr" href="${websiteUrl}">
      </body>`),
      "/de": html(
        `<head><link rel="alternate" hreflang="de" href="${websiteUrl}de"></head><body><h1>Deutsch</h1></body>`,
      ),
    });
    const result = await runSeoAudit(input, { fetch });
    expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/robots.txt",
      "/sitemap.xml",
      "/",
      "/de",
    ]);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "HREFLANG_HTML_OUTSIDE_HEAD",
          evidence: { count: 1 },
        }),
        expect.objectContaining({
          code: "HREFLANG_HTML_INVALID",
          evidence: { count: 2 },
        }),
        expect.objectContaining({
          code: "HREFLANG_HTML_LOCALE_CONFLICT",
          evidence: { count: 1 },
        }),
        expect.objectContaining({
          code: "HREFLANG_HTML_RETURN_MISSING",
          evidence: { target: websiteUrl + "de" },
        }),
      ]),
    );
    expect(result.coverage).toEqual(
      expect.arrayContaining([
        "hreflang_target_outside_scope",
        "hreflang_target_not_analyzed",
      ]),
    );
    expect(JSON.stringify(result)).not.toContain("external.example");
  });

  it("preserves the distinction between a missing HTML self-reference and a reciprocal pair", async () => {
    const fetch = fixture({
      "/": html(`<head><link rel="alternate" hreflang="de" href="${websiteUrl}de"></head>
        <body><a href="/de">German</a></body>`),
      "/de": html(`<head>
        <link rel="alternate" hreflang="en" href="${websiteUrl}">
        <link rel="alternate" hreflang="de" href="${websiteUrl}de">
      </head><body><h1>German</h1></body>`),
    });
    const result = await runSeoAudit(input, { fetch });
    expect(result.coverageStatus).toBe("complete");
    expect(
      result.findings.filter(({ code }) => code.startsWith("HREFLANG_")),
    ).toEqual([
      expect.objectContaining({
        code: "HREFLANG_HTML_SELF_MISSING",
        url: websiteUrl,
      }),
    ]);
  });

  it("matches substantial static content across crawled URLs and ignores layout content", async () => {
    const text =
      "The guidance explains how visitors can compare plans and request help with everyday website settings. ".repeat(
        3,
      );
    const fetch = fixture({
      "/": html(`<title>Landing</title><nav>Global navigation</nav><main><p>${text}</p></main>
        <a href="/copy">Copy</a><a href="/different">Different</a><a href="/short-a">A</a><a href="/short-b">B</a>`),
      "/copy": html(
        `<title>Another page</title><header>Different header</header><main><p>${text.replaceAll(" ", "  ")}</p></main>`,
      ),
      "/different": html(
        `<title>Unique page</title><main><p>${text.replaceAll("guidance", "handbook")}</p></main>`,
      ),
      "/short-a": html("<main>A short label</main>"),
      "/short-b": html("<main>A short label</main>"),
    });
    const result = await runSeoAudit(input, { fetch });
    expect(
      result.findings.filter(({ code }) => code === "DUPLICATE_VISIBLE_TEXT"),
    ).toEqual([
      expect.objectContaining({
        url: websiteUrl + "copy",
        evidence: { sameAs: websiteUrl, characters: text.trim().length },
      }),
    ]);
    expect(JSON.stringify(result)).not.toContain("The guidance");
  });

  it("retains findings after individual failures and labels a partial audit with measured HTTP samples", async () => {
    const fetch = vi.fn(async (url: URL) => {
      switch (url.pathname) {
        case "/":
          return html(
            '<h1>Home</h1><h3>Details</h3><a href="/unreachable">A</a><a href="/next">B</a><a href="/large">C</a>',
            { timing: { headersMs: 45, responseMs: 80 } },
          );
        case "/unreachable":
          throw new Error("Fixture unavailable");
        case "/next":
          return html("<h1>Next</h1>", {
            timing: { headersMs: 55, responseMs: 90 },
          });
        case "/large":
          return html("", { bodyError: "oversized" });
        default:
          return status(404);
      }
    });
    const result = await runSeoAudit(input, { fetch });
    expect(result).toMatchObject({
      coverageStatus: "partial",
      checkedUrls: 3,
      analyzedPages: 2,
      httpTiming: {
        method: "crawler_http",
        sampledPages: 2,
        medianHeadersMs: 50,
        medianResponseMs: 85,
        slowestResponseMs: 90,
      },
    });
    expect(result.coverage).toEqual(
      expect.arrayContaining(["request_failed", "non_html_or_unreadable"]),
    );
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "HEADING_LEVEL_SKIP",
          url: websiteUrl,
          evidence: { count: 1 },
        }),
        expect.objectContaining({
          code: "FETCH_UNAVAILABLE",
          url: websiteUrl + "unreachable",
        }),
        expect.objectContaining({
          code: "PAGE_HTML_UNAVAILABLE",
          url: websiteUrl + "large",
        }),
      ]),
    );
  });

  it("applies X-Robots-Tag rules only to the relevant bot and keeps header fields distinct", async () => {
    const fetch = fixture({
      "/": html('<h1>Home</h1><a href="/not-followed">Next</a>', {
        robotsHeaders: [
          "anotherbot: noindex, nofollow",
          "EDS-Orbit-SEO: nofollow",
        ],
      }),
      "/explicit": html("<h1>Explicit</h1>", {
        robotsHeaders: ["anotherbot: nofollow", "noindex"],
      }),
    });
    const result = await runSeoAudit(
      { ...input, knownUrls: [websiteUrl + "explicit"] },
      { fetch },
    );
    expect(fetch.mock.calls.map(([url]) => url.pathname)).not.toContain(
      "/not-followed",
    );
    expect(
      result.findings.filter(({ code }) => code === "NOINDEX_PRESENT"),
    ).toEqual([
      expect.objectContaining({
        url: websiteUrl + "explicit",
        evidence: { meta: false, responseHeader: true },
      }),
    ]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: "NOFOLLOW_PRESENT", url: websiteUrl }),
    );
  });

  it("records a timed-out page and retains other analyzed pages", async () => {
    const fallback = fixture({ "/": html("<h1>Home</h1>") });
    const fetch = async (url: URL) => {
      if (url.pathname === "/slow")
        throw new DOMException("Fixture timeout", "TimeoutError");
      return fallback(url);
    };
    const result = await runSeoAudit(
      { ...input, knownUrls: [websiteUrl + "slow"] },
      { fetch },
    );
    expect(result).toMatchObject({
      analyzedPages: 1,
      coverageStatus: "partial",
    });
    expect(result.coverage).toContain("request_timed_out");
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: "FETCH_TIMED_OUT",
        url: websiteUrl + "slow",
      }),
    );
  });

  it("fails closed when robots cannot be read", async () => {
    const fetch = fixture({ "/robots.txt": status(503) });
    const result = await runSeoAudit(input, { fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      checkedUrls: 0,
      analyzedPages: 0,
      coverageStatus: "unavailable",
      httpTiming: null,
    });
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

  it("reports server-side headers and full-response durations only for a completed body", async () => {
    const resolve = async () => [{ address: "93.184.216.34", family: 4 }];
    const dial: NonNullable<Parameters<typeof fetchAuditUrl>[2]>["dial"] = (
      _url,
      _options,
      onResponse,
    ) => {
      const response = Object.assign(new PassThrough(), {
        statusCode: 200,
        headers: { "content-type": "text/html" },
      });
      return Object.assign(new EventEmitter(), {
        end: () => {
          onResponse(response as unknown as IncomingMessage);
          response.end(Buffer.from("<h1>Fixture</h1>"));
        },
      }) as unknown as ClientRequest;
    };
    const result = await fetchAuditUrl(
      new URL(websiteUrl),
      new AbortController().signal,
      { resolve, dial },
    );
    expect(result.body).toBe("<h1>Fixture</h1>");
    expect(result.timing).toEqual({
      headersMs: expect.any(Number),
      responseMs: expect.any(Number),
    });
    expect(result.timing!.headersMs).toBeGreaterThanOrEqual(0);
    expect(result.timing!.responseMs).toBeGreaterThanOrEqual(
      result.timing!.headersMs,
    );
  });
});
