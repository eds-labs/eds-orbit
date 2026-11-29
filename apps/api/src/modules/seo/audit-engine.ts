import { isIP } from "node:net";
import { robotsAllows } from "../../../../../packages/knowledge/src/safe-fetch.ts";
import {
  analyzeAuditHtml,
  containsNoindex,
  parseAuditSitemap,
} from "./audit-analysis.ts";
import {
  fetchAuditUrl,
  type AuditFetch,
  type AuditResponse,
} from "./audit-transport.ts";

const MAX_DURATION_MS = 90_000;
const MAX_REQUESTS = 120;
const MAX_REDIRECTS = 4;
const MAX_FINDINGS = 400;
const MAX_SITEMAPS = 6;
const MAX_URL_LENGTH = 2_048;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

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
  findings: SeoAuditFinding[];
  coverage: string[];
};

type PageCandidate = { url: URL; depth: number; from: Set<string> };
type Observation = { url: URL; response: AuditResponse };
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
  if (raw.length > MAX_URL_LENGTH) return null;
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
  return url.href.length <= MAX_URL_LENGTH ? url : null;
}

class AuditCrawler {
  private readonly findings: SeoAuditFinding[] = [];
  private readonly coverage = new Set<string>([
    "html_without_javascript",
    "registered_origin_path_only",
  ]);
  private readonly observed = new Map<string, Observation | null>();
  private readonly documents = new Map<
    string,
    NonNullable<ReturnType<typeof analyzeAuditHtml>>
  >();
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
    } catch {
      this.hasBudget();
      this.coverage.add("request_failed");
      this.finding("FETCH_UNAVAILABLE", "warning", url);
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

  private async observe(
    start: URL,
    kind: "page" | "robots" = "page",
  ): Promise<Observation | null> {
    const seen = new Set<string>();
    let current = start;
    for (;;) {
      if (seen.has(current.href)) {
        this.finding("REDIRECT_LOOP", "error", start, { hops: seen.size });
        return null;
      }
      if (seen.size > MAX_REDIRECTS) {
        this.finding("REDIRECT_LIMIT", "warning", start, {
          hops: MAX_REDIRECTS,
        });
        this.coverage.add("redirect_limit");
        return null;
      }
      if (kind === "page" && !this.robotsPermit(current)) return null;
      seen.add(current.href);
      const response = await this.request(current);
      if (!response) return null;
      if (!REDIRECT_STATUS.has(response.status))
        return { url: current, response };
      let next = response.location
        ? allowedTarget(response.location, this.site, current)
        : null;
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
    const conventional = new URL("/sitemap.xml", this.site);
    if (!queue.size) add(conventional.href);

    for (const url of queue.values()) {
      if (!this.hasBudget()) break;
      const observation = await this.observe(url);
      if (!observation) continue;
      const { response, url: fetchedUrl } = observation;
      if (response.status !== 200 || response.bodyError) {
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
        this.finding("SITEMAP_XML_INVALID", "error", fetchedUrl);
      }
    }
  }

  private inspectPage(url: URL, response: AuditResponse) {
    const page = analyzeAuditHtml(response.body);
    this.documents.set(url.href, page);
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
    const noindex = page.noindex || containsNoindex(response.robotsHeader);
    if (noindex)
      this.finding(
        this.sitemapPages.has(url.href)
          ? "NOINDEX_IN_SITEMAP"
          : "NOINDEX_PRESENT",
        this.sitemapPages.has(url.href) ? "error" : "info",
        url,
        {
          meta: page.noindex,
          responseHeader: containsNoindex(response.robotsHeader),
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
    if (page.nofollow) this.coverage.add("nofollow_links_skipped");
    return { base, internalLinks: page.nofollow ? [] : internalLinks };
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
      this.observed.set(candidate.url.href, observation);
      if (!observation) continue;
      this.checkedUrls++;
      const { url, response } = observation;
      if (response.status >= 400) {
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
      const { base, internalLinks } = this.inspectPage(url, response);
      for (const link of internalLinks)
        this.addPage(link, candidate.depth + 1, url.href, base);
    }
    for (const [key, candidate] of this.pagePool) {
      const status = this.observed.get(key)?.response.status;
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

  private findDuplicateTitles() {
    const byTitle = new Map<string, string>();
    for (const [url, page] of this.documents) {
      const title = page.titles[0]?.toLowerCase();
      if (!title) continue;
      const first = byTitle.get(title);
      if (first)
        this.finding("TITLE_DUPLICATE", "warning", url, { sameAs: first });
      else byTitle.set(title, url);
    }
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
      this.findDuplicateTitles();
    }
    this.input.signal?.throwIfAborted();
    await this.input.onProgress?.(this.progress());
    return {
      ...this.progress(),
      findings: this.findings,
      coverage: [...this.coverage],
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
