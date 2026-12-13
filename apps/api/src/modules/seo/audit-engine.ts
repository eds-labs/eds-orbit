import { isIP } from "node:net";
import type { InventoryAuditPage } from "./competitive-content-contract.ts";
import { robotsAllows } from "../../../../../packages/knowledge/src/safe-fetch.ts";
import {
  analyzeAuditHtml,
  auditRobotsHeaders,
  MAX_AUDIT_URL_LENGTH,
  parseAuditSitemap,
} from "./audit-analysis.ts";
import {
  fetchAuditUrl,
  type AuditFetch,
  type AuditHttpTiming,
  type AuditResponse,
} from "./audit-transport.ts";

const MAX_DURATION_MS = 90_000;
const MAX_REQUESTS = 120;
const MAX_REDIRECTS = 4;
const MAX_FINDINGS = 400;
const MAX_SITEMAPS = 6;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const HREFLANG_SHAPE = /^(?:[a-z]{2}(?:-[a-z]{4})?(?:-[a-z]{2})?|x-default)$/u;
const AUDIT_SCOPE = ["html_without_javascript", "registered_origin_path_only"];

export type SeoAuditFinding = {
  code: string;
  severity: "error" | "warning" | "info";
  source: "crawl";
  url: string;
  evidence: Record<string, string | number | boolean | null>;
};
export type SeoAuditProgress = { checkedUrls: number; requests: number };
export type SeoAuditInput = {
  websiteUrl: string;
  blockedHosts: readonly string[];
  maxPages?: number;
  maxDepth?: number;
  sitemapUrls?: readonly string[];
  knownUrls?: readonly string[];
  signal?: AbortSignal;
  onProgress?: (progress: SeoAuditProgress) => Promise<void>;
};
export type SeoAuditResult = SeoAuditProgress & {
  analyzedPages: number;
  coverageStatus: "complete" | "partial" | "unavailable";
  httpTiming: {
    method: "crawler_http";
    sampledPages: number;
    medianHeadersMs: number;
    medianResponseMs: number;
    slowestResponseMs: number;
  } | null;
  findings: SeoAuditFinding[];
  coverage: string[];
  inventory: {
    pages: InventoryAuditPage[];
    sitemapUrls: string[];
    truncated: boolean;
  };
};

type PageCandidate = { url: URL; depth: number; from: Set<string> };
type Observation = { url: URL; response: AuditResponse };
type HtmlAnalysis = ReturnType<typeof analyzeAuditHtml>;
type CheckedDocument = Pick<
  HtmlAnalysis,
  "titles" | "contentFingerprint" | "alternatesTruncated"
> & {
  hreflangTargets: Set<string>;
  hasHtmlAlternates: boolean;
};

function inventoryEvidenceUrl(raw: string | undefined, base: URL) {
  if (!raw || raw.length > MAX_AUDIT_URL_LENGTH || /\p{C}/u.test(raw))
    return null;
  const url = URL.parse(raw, base);
  return url &&
    ["https:", "http:"].includes(url.protocol) &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password &&
    !url.port &&
    url.href.length <= MAX_AUDIT_URL_LENGTH
    ? url.href
    : null;
}

const median = (values: number[]) => {
  const ordered = values.toSorted((a, b) => a - b);
  const right = Math.floor(ordered.length / 2);
  return Math.round(
    (ordered[right]! + ordered[Math.floor((ordered.length - 1) / 2)]!) / 2,
  );
};
const clamp = (
  value: number | undefined,
  defaultValue: number,
  min: number,
  max: number,
) =>
  Number.isSafeInteger(value)
    ? Math.min(max, Math.max(min, value!))
    : defaultValue;
const normalizeHost = (host: string) => host.toLowerCase().replace(/\.$/, "");

function approvedWebsite(input: SeoAuditInput) {
  const site = URL.parse(input.websiteUrl);
  const host = normalizeHost(site?.hostname ?? "");
  const denied = input.blockedHosts.map(normalizeHost);
  const target = site && allowedTarget(site.href, site);
  const privateName = ["localhost", "local", "internal", "home.arpa"].some(
    (suffix) => host === suffix || host.endsWith("." + suffix),
  );
  if (
    !target ||
    !host.includes(".") ||
    isIP(host) ||
    privateName ||
    denied.some((name) => name && (host === name || host.endsWith("." + name)))
  ) {
    throw new Error("SEO_CRAWL_WEBSITE_NOT_ALLOWED");
  }
  return target;
}

function allowedTarget(raw: string, site: URL, base = site) {
  if (raw.length > MAX_AUDIT_URL_LENGTH) return null;
  const url = URL.parse(raw, base);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.origin !== site.origin ||
    url.port ||
    url.search ||
    url.username ||
    url.password
  )
    return null;
  try {
    const path = decodeURIComponent(url.pathname);
    const prefix = decodeURIComponent(site.pathname).replace(/\/$/, "");
    if (
      /[%\\]/.test(path) ||
      /%(2f|2e|5c|00)/i.test(url.pathname) ||
      /[\u0000-\u001f\u007f]/.test(path) ||
      (path !== prefix && !path.startsWith(prefix + "/"))
    ) {
      return null;
    }
  } catch {
    return null;
  }
  url.hash = "";
  url.search = "";
  return url.href.length <= MAX_AUDIT_URL_LENGTH ? url : null;
}

class AuditCrawler {
  private readonly findings: SeoAuditFinding[] = [];
  private readonly coverage = new Set<string>();
  private readonly observed = new Map<string, number | null>();
  private readonly documents = new Map<string, CheckedDocument>();
  private readonly inventoryPages = new Map<string, InventoryAuditPage>();
  private readonly timings: AuditHttpTiming[] = [];
  private readonly sitemapPages = new Set<string>();
  private readonly pagePool = new Map<string, PageCandidate>();
  private readonly maxPages: number;
  private readonly maxDepth: number;
  private readonly deadline = AbortSignal.timeout(MAX_DURATION_MS);
  private readonly signal: AbortSignal;
  private robots = "";
  private requests = 0;
  private checkedUrls = 0;
  private rateLimited = false;

  constructor(
    private readonly input: SeoAuditInput,
    private readonly site: URL,
    private readonly fetch: AuditFetch,
  ) {
    this.maxPages = clamp(input.maxPages, 20, 1, 50);
    this.maxDepth = clamp(input.maxDepth, 2, 0, 4);
    this.signal = input.signal
      ? AbortSignal.any([input.signal, this.deadline])
      : this.deadline;
  }

  private finding(
    code: string,
    severity: SeoAuditFinding["severity"],
    url: URL | string,
    evidence: SeoAuditFinding["evidence"] = {},
  ) {
    if (this.findings.length >= MAX_FINDINGS) {
      this.coverage.add("finding_limit");
      return;
    }
    this.findings.push({
      code,
      severity,
      source: "crawl",
      url: String(url),
      evidence,
    });
  }

  private progress(): SeoAuditProgress {
    return { checkedUrls: this.checkedUrls, requests: this.requests };
  }

  private hasBudget() {
    this.input.signal?.throwIfAborted();
    if (this.deadline.aborted) this.coverage.add("time_limit");
    if (this.requests >= MAX_REQUESTS) this.coverage.add("request_limit");
    return (
      !this.rateLimited &&
      !this.deadline.aborted &&
      this.requests < MAX_REQUESTS
    );
  }

  private async request(url: URL) {
    if (!this.hasBudget()) return null;
    await this.input.onProgress?.(this.progress());
    if (!this.hasBudget()) return null;
    this.requests++;
    try {
      const response = await this.fetch(url, this.signal);
      if (response.status === 429) {
        this.rateLimited = true;
        this.coverage.add("site_rate_limit");
        this.finding("SITE_RATE_LIMIT", "warning", url, { status: 429 });
      }
      return response;
    } catch (error) {
      this.hasBudget();
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" ||
          error.message === "SOURCE_TIMEOUT" ||
          (error.cause instanceof Error &&
            error.cause.name === "TimeoutError"));
      this.coverage.add(timedOut ? "request_timed_out" : "request_failed");
      this.finding(
        timedOut ? "FETCH_TIMED_OUT" : "FETCH_UNAVAILABLE",
        "warning",
        url,
      );
      return null;
    }
  }

  private async loadRobots() {
    const url = new URL("/robots.txt", this.site);
    const response = (await this.observe(url, "robots"))?.response;
    if (response?.status === 404 || response?.status === 410) {
      this.finding("ROBOTS_MISSING", "info", url, { status: response.status });
      return true;
    }
    if (
      response?.status === 200 &&
      response.contentType === "text/plain" &&
      !response.bodyError &&
      !response.body.includes("\0") &&
      Buffer.byteLength(response.body) <= 256_000 &&
      !response.body
        .split(/\r?\n/)
        .some((line) => /^\s*(?:disallow|allow):\s*[^#]{2001}/i.test(line))
    ) {
      this.robots = response.body;
      return true;
    }
    this.finding("ROBOTS_UNAVAILABLE", "warning", url, {
      status: response?.status ?? null,
    });
    this.coverage.add("robots_unavailable");
    return false;
  }

  private robotsPermit(url: URL) {
    try {
      if (robotsAllows(this.robots, url, "eds-orbit-seo")) return true;
      this.finding("ROBOTS_DISALLOWED", "info", url);
      this.coverage.add("robots_disallowed_paths");
    } catch {
      this.finding("ROBOTS_RULE_LIMIT", "warning", url);
      this.coverage.add("robots_rule_limit");
    }
    return false;
  }

  private inventoryPage(
    url: URL,
    httpStatus: number | null,
    redirectUrl: string | null = null,
  ) {
    const current = this.inventoryPages.get(url.href);
    if (current?.htmlAnalyzed) return current;
    const row: InventoryAuditPage = {
      url: url.href,
      httpStatus,
      redirectUrl,
      canonicalUrl: null,
      description: null,
      language: null,
      pageType: null,
      hreflang: [],
      headings: [],
      internalLinks: [],
      title: null,
      noindex: null,
      htmlAnalyzed: false,
    };
    this.inventoryPages.set(url.href, row);
    return row;
  }

  private async observe(
    start: URL,
    kind: "page" | "robots" | "sitemap" = "page",
  ): Promise<Observation | null> {
    const seen = new Set<string>();
    let current = start;
    for (;;) {
      if (seen.has(current.href)) {
        this.finding("REDIRECT_LOOP", "error", start, { hops: seen.size });
        this.coverage.add("redirect_loop");
        return null;
      }
      if (seen.size > MAX_REDIRECTS) {
        this.finding("REDIRECT_LIMIT", "warning", start, {
          hops: MAX_REDIRECTS,
        });
        this.coverage.add("redirect_limit");
        return null;
      }
      if (kind !== "robots" && !this.robotsPermit(current)) return null;
      seen.add(current.href);
      const response = await this.request(current);
      if (!response) return null;
      if (!REDIRECT_STATUS.has(response.status)) {
        if (kind === "page") this.inventoryPage(current, response.status);
        return { url: current, response };
      }
      let next = response.location
        ? allowedTarget(response.location, this.site, current)
        : null;
      if (kind === "page")
        this.inventoryPage(current, response.status, next?.href ?? null);
      if (kind === "robots" && next && !next.pathname.endsWith("/robots.txt"))
        next = null;
      this.finding("HTTP_REDIRECT", "info", current, {
        status: response.status,
        to: next?.href ?? null,
      });
      if (!next) {
        this.finding("REDIRECT_OUTSIDE_SCOPE", "warning", current, {
          status: response.status,
        });
        this.coverage.add("redirect_outside_scope");
        return null;
      }
      current = next;
    }
  }

  private addPage(raw: string, depth: number, from?: string, base?: URL) {
    const url = allowedTarget(raw, this.site, base);
    if (!url) return;
    const candidate = this.pagePool.get(url.href);
    if (candidate) {
      if (from) candidate.from.add(from);
      candidate.depth = Math.min(candidate.depth, depth);
    } else if (depth > this.maxDepth) {
      this.coverage.add("depth_limit");
    } else if (this.pagePool.size < this.maxPages + 100) {
      this.pagePool.set(url.href, {
        url,
        depth,
        from: new Set(from ? [from] : []),
      });
    } else {
      this.coverage.add("candidate_limit");
    }
  }

  private async loadSitemaps() {
    const queue = new Map<string, URL>();
    const add = (raw: string, base?: URL) => {
      const url = allowedTarget(raw, this.site, base);
      if (!url || queue.has(url.href)) return;
      if (queue.size >= MAX_SITEMAPS) this.coverage.add("sitemap_limit");
      else queue.set(url.href, url);
    };
    for (const raw of (this.input.sitemapUrls ?? []).slice(0, 100)) add(raw);
    for (const line of this.robots.split(/\r?\n/)) {
      const declared = /^\s*sitemap:\s*(\S+)/i.exec(line);
      if (declared?.[1]) add(declared[1]);
    }
    const conventional = queue.size === 0;
    if (conventional) add(new URL("/sitemap.xml", this.site).href);

    for (const url of queue.values()) {
      if (!this.hasBudget()) break;
      const observation = await this.observe(url, "sitemap");
      if (!observation) continue;
      const { response, url: fetchedUrl } = observation;
      if (response.status !== 200 || response.bodyError) {
        if (!conventional || ![404, 410].includes(response.status))
          this.coverage.add("sitemap_unavailable");
        this.finding("SITEMAP_UNAVAILABLE", "warning", fetchedUrl, {
          status: response.status,
          bodyError: response.bodyError ?? null,
        });
        continue;
      }
      try {
        const parsed = parseAuditSitemap(response.body, 250);
        if (parsed.truncated) this.coverage.add("sitemap_location_limit");
        if (!parsed.locations.length)
          this.finding("SITEMAP_EMPTY", "warning", fetchedUrl);
        for (const raw of parsed.locations) {
          if (parsed.kind === "sitemapindex") {
            add(raw, fetchedUrl);
            continue;
          }
          const member = allowedTarget(raw, this.site, fetchedUrl);
          if (!member) continue;
          if (this.sitemapPages.size >= 250)
            this.coverage.add("sitemap_location_limit");
          else this.sitemapPages.add(member.href);
          this.addPage(member.href, 0);
        }
      } catch {
        this.coverage.add("sitemap_invalid_xml");
        this.finding("SITEMAP_XML_INVALID", "error", fetchedUrl);
      }
    }
  }

  private inspectPage(url: URL, response: AuditResponse, page: HtmlAnalysis) {
    const hreflangTargets = this.inspectHtmlAlternates(url, page);
    this.documents.set(url.href, {
      hreflangTargets,
      hasHtmlAlternates: !!(
        page.alternates.length || page.alternateOutsideHead
      ),
      alternatesTruncated: page.alternatesTruncated,
      titles: page.titles,
      contentFingerprint: page.contentFingerprint,
    });
    if (response.timing) this.timings.push(response.timing);
    if (!page.titles.some(Boolean))
      this.finding("TITLE_MISSING", "warning", url);
    if (page.titles.length > 1)
      this.finding("TITLE_MULTIPLE", "warning", url, { countAtLeast: 2 });
    if (!page.descriptionCount)
      this.finding("DESCRIPTION_MISSING", "warning", url);
    if (page.descriptionCount > 1)
      this.finding("DESCRIPTION_MULTIPLE", "warning", url, {
        count: page.descriptionCount,
      });
    if (page.headings !== 1)
      this.finding("H1_COUNT", "warning", url, { count: page.headings });
    if (page.headingLevelSkips)
      this.finding("HEADING_LEVEL_SKIP", "info", url, {
        count: page.headingLevelSkips,
      });
    if (page.missingAlt)
      this.finding("IMAGE_ALT_MISSING", "warning", url, {
        count: page.missingAlt,
      });
    if (page.invalidJsonLd)
      this.finding("STRUCTURED_DATA_INVALID", "warning", url, {
        count: page.invalidJsonLd,
        total: page.jsonLd,
      });
    if (!page.jsonLd) this.finding("STRUCTURED_DATA_ABSENT", "info", url);

    const base = page.base ? (URL.parse(page.base, url) ?? url) : url;
    const headerRobots = auditRobotsHeaders(
      response.robotsHeaders,
      "googlebot",
    );
    const noindex = page.noindex || headerRobots.noindex;
    const nofollow =
      page.nofollow ||
      headerRobots.nofollow ||
      auditRobotsHeaders(response.robotsHeaders, "eds-orbit-seo").nofollow;
    if (noindex)
      this.finding(
        this.sitemapPages.has(url.href)
          ? "NOINDEX_IN_SITEMAP"
          : "NOINDEX_PRESENT",
        this.sitemapPages.has(url.href) ? "error" : "info",
        url,
        {
          meta: page.noindex,
          responseHeader: headerRobots.noindex,
        },
      );
    if (page.canonicals.length === 0) {
      this.finding("CANONICAL_MISSING", "info", url);
    } else if (page.canonicals.length > 1) {
      this.finding("CANONICAL_MULTIPLE", "warning", url);
    } else {
      const canonical = page.canonicals[0]
        ? URL.parse(page.canonicals[0], base)
        : null;
      if (
        !canonical ||
        !["http:", "https:"].includes(canonical.protocol) ||
        canonical.username ||
        canonical.password ||
        canonical.hash
      ) {
        this.finding("CANONICAL_INVALID", "warning", url);
      } else if (canonical.href !== url.href) {
        const target = allowedTarget(canonical.href, this.site);
        this.finding("CANONICAL_DIFFERENT", "info", url, {
          target: target?.href ?? null,
          outsideScope: !target,
        });
      }
    }

    const internalLinks = page.anchors.filter((href) =>
      allowedTarget(href, this.site, base),
    );
    if (!internalLinks.length)
      this.finding("INTERNAL_LINKS_ABSENT", "info", url);
    if (page.linksTruncated) this.coverage.add("per_page_link_limit");
    if (nofollow && internalLinks.length) {
      this.coverage.add("nofollow_links_skipped");
      this.finding("NOFOLLOW_PRESENT", "info", url, {
        excludedInternalLinks: internalLinks.length,
      });
    }
    const inventory = this.inventoryPage(url, response.status);
    const declaredCanonical =
      page.canonicals.length === 1
        ? inventoryEvidenceUrl(page.canonicals[0], base)
        : null;
    this.inventoryPages.set(url.href, {
      ...inventory,
      title: page.titles.find(Boolean) ?? null,
      canonicalUrl: declaredCanonical
        ? (allowedTarget(declaredCanonical, this.site)?.href ?? null)
        : null,
      description: page.description,
      language: page.language,
      pageType: page.pageType,
      headings: page.headingText,
      hreflang: page.alternates.flatMap(({ language, href }) => {
        const hrefUrl = /^https?:\/\//i.test(href)
          ? inventoryEvidenceUrl(href, base)
          : null;
        return hrefUrl && HREFLANG_SHAPE.test(language)
          ? [{ language, url: allowedTarget(hrefUrl, this.site)?.href ?? null }]
          : [];
      }),
      internalLinks: [
        ...new Set(
          internalLinks.flatMap((link) => {
            const target = allowedTarget(link, this.site, base);
            return target ? [target.href] : [];
          }),
        ),
      ].slice(0, 40),
      noindex,
      htmlAnalyzed: true,
    });
    return { base, internalLinks: nofollow ? [] : internalLinks };
  }

  private async loadPages() {
    for (const candidate of this.pagePool.values()) {
      if (this.observed.size >= this.maxPages) {
        this.coverage.add("page_limit");
        break;
      }
      if (!this.hasBudget()) break;
      if (this.observed.has(candidate.url.href)) continue;
      const observation = await this.observe(candidate.url);
      this.observed.set(
        candidate.url.href,
        observation?.response.status ?? null,
      );
      if (!observation) continue;
      this.checkedUrls++;
      const { url, response } = observation;
      if (response.status >= 400) {
        this.coverage.add("http_error_pages");
        this.finding("PAGE_HTTP_STATUS", "error", url, {
          status: response.status,
        });
        continue;
      }
      if (
        response.status !== 200 ||
        response.bodyError ||
        !["text/html", "application/xhtml+xml"].includes(response.contentType)
      ) {
        this.finding("PAGE_HTML_UNAVAILABLE", "info", url, {
          status: response.status,
          bodyError: response.bodyError ?? null,
        });
        this.coverage.add("non_html_or_unreadable");
        continue;
      }
      if (this.documents.has(url.href)) continue;
      let page: HtmlAnalysis;
      try {
        page = analyzeAuditHtml(response.body);
      } catch {
        this.coverage.add("html_analysis_failed");
        this.finding("PAGE_HTML_ANALYSIS_FAILED", "warning", url);
        continue;
      }
      const { base, internalLinks } = this.inspectPage(url, response, page);
      for (const link of internalLinks)
        this.addPage(link, candidate.depth + 1, url.href, base);
    }
    for (const [key, candidate] of this.pagePool) {
      const status = this.observed.get(key);
      if (status === 404 || status === 410) {
        for (const from of candidate.from) {
          this.finding("BROKEN_INTERNAL_LINK", "error", from, {
            target: key,
            status,
          });
        }
      }
    }
  }

  private inspectHtmlAlternates(url: URL, page: HtmlAnalysis) {
    const inScopeTargets = new Set<string>();
    const byLanguage = new Map<string, string>();
    let invalid = 0;
    let conflicts = 0;
    let selfReference = false;
    for (const { language, href } of page.alternates) {
      const target = /^https?:\/\//i.test(href) ? URL.parse(href) : null;
      if (
        !HREFLANG_SHAPE.test(language) ||
        !target ||
        !["https:", "http:"].includes(target.protocol) ||
        target.href.length > MAX_AUDIT_URL_LENGTH ||
        target.username ||
        target.password ||
        target.hash
      ) {
        invalid++;
        continue;
      }
      const earlier = byLanguage.get(language);
      if (earlier && earlier !== target.href) conflicts++;
      else byLanguage.set(language, target.href);
      if (target.href === url.href) selfReference = true;
      const inScope = allowedTarget(target.href, this.site);
      if (inScope) inScopeTargets.add(inScope.href);
      else this.coverage.add("hreflang_target_outside_scope");
    }
    if (page.alternateOutsideHead)
      this.finding("HREFLANG_HTML_OUTSIDE_HEAD", "warning", url, {
        count: page.alternateOutsideHead,
      });
    if (invalid)
      this.finding("HREFLANG_HTML_INVALID", "warning", url, { count: invalid });
    if (conflicts)
      this.finding("HREFLANG_HTML_LOCALE_CONFLICT", "warning", url, {
        count: conflicts,
      });
    if (page.alternatesTruncated)
      this.coverage.add("hreflang_declaration_limit");
    if (byLanguage.size && !selfReference && !page.alternatesTruncated)
      this.finding("HREFLANG_HTML_SELF_MISSING", "info", url);
    return inScopeTargets;
  }

  private compareDocuments() {
    const byTitle = new Map<string, string>();
    const byText = new Map<string, string>();
    for (const [url, page] of this.documents) {
      const title = page.titles[0]?.toLowerCase();
      if (title) {
        const first = byTitle.get(title);
        if (first)
          this.finding("TITLE_DUPLICATE", "warning", url, { sameAs: first });
        else byTitle.set(title, url);
      }
      if (page.contentFingerprint) {
        const { digest, characters } = page.contentFingerprint;
        const first = byText.get(digest);
        if (first)
          this.finding("DUPLICATE_VISIBLE_TEXT", "info", url, {
            sameAs: first,
            characters,
          });
        else byText.set(digest, url);
      }
      for (const target of page.hreflangTargets) {
        if (target === url) continue;
        const alternate = this.documents.get(target);
        if (!alternate) {
          this.coverage.add("hreflang_target_not_analyzed");
          continue;
        }
        if (
          alternate.hasHtmlAlternates &&
          !alternate.alternatesTruncated &&
          !alternate.hreflangTargets.has(url)
        )
          this.finding("HREFLANG_HTML_RETURN_MISSING", "info", url, { target });
      }
    }
  }

  private httpTiming(): SeoAuditResult["httpTiming"] {
    if (!this.timings.length) return null;
    const timings = this.timings.map(({ responseMs }) => responseMs);
    return {
      method: "crawler_http",
      sampledPages: this.timings.length,
      medianHeadersMs: median(this.timings.map(({ headersMs }) => headersMs)),
      medianResponseMs: median(timings),
      slowestResponseMs: Math.max(...timings),
    };
  }

  private inventory(): SeoAuditResult["inventory"] {
    const pages = [];
    const sitemapUrls = [];
    let bytes = 0;
    for (const page of this.inventoryPages.values()) {
      const rowBytes = Buffer.byteLength(JSON.stringify(page));
      if (bytes + rowBytes > 160_000 || pages.length >= 150) continue;
      bytes += rowBytes;
      pages.push(page);
    }
    for (const url of this.sitemapPages) {
      const urlBytes = Buffer.byteLength(url);
      if (bytes + urlBytes > 240_000) continue;
      bytes += urlBytes;
      sitemapUrls.push(url);
    }
    return {
      pages,
      sitemapUrls,
      truncated:
        pages.length < this.inventoryPages.size ||
        sitemapUrls.length < this.sitemapPages.size,
    };
  }

  async run(): Promise<SeoAuditResult> {
    if (this.site.protocol !== "https:")
      this.finding("HTTPS_ABSENT", "error", this.site);
    if (await this.loadRobots()) {
      this.addPage(this.site.href, 0);
      for (const raw of (this.input.knownUrls ?? []).slice(0, 100))
        this.addPage(raw, 0);
      await this.loadSitemaps();
      await this.loadPages();
      this.compareDocuments();
    }
    this.input.signal?.throwIfAborted();
    await this.input.onProgress?.(this.progress());
    return {
      ...this.progress(),
      analyzedPages: this.documents.size,
      coverageStatus: this.documents.size
        ? this.coverage.size
          ? "partial"
          : "complete"
        : "unavailable",
      httpTiming: this.httpTiming(),
      findings: this.findings,
      coverage: [...AUDIT_SCOPE, ...this.coverage],
      inventory: this.inventory(),
    };
  }
}

/** Only a reauthorized background job may supply an owner-approved registered website. */
export async function runSeoAudit(
  input: SeoAuditInput,
  dependencies: { fetch?: AuditFetch } = {},
): Promise<SeoAuditResult> {
  return new AuditCrawler(
    input,
    approvedWebsite(input),
    dependencies.fetch ?? fetchAuditUrl,
  ).run();
}
