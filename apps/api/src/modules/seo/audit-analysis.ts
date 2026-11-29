import sanitizeHtml from "sanitize-html";

const MAX_LINKS_PER_PAGE = 100;
const directives = (value: string | undefined) =>
  (value ?? "").toLowerCase().split(/[\s,]+/);
export const containsNoindex = (value: string | undefined) =>
  directives(value).some(
    (directive) => directive === "noindex" || directive === "none",
  );

export function analyzeAuditHtml(html: string) {
  const anchors = new Set<string>();
  const titles: string[] = [];
  const canonicals: string[] = [];
  let descriptionCount = 0;
  let headings = 0;
  let missingAlt = 0;
  let jsonLd = 0;
  let invalidJsonLd = 0;
  let noindex = false;
  let nofollow = false;
  let linksTruncated = false;
  let base: string | undefined;

  // Only the parser callbacks are used. The resulting markup is discarded here.
  sanitizeHtml(html, {
    allowedTags: ["a", "base", "h1", "img", "link", "meta", "title", "script"],
    allowedAttributes: { script: ["type"] },
    allowVulnerableTags: true,
    nestingLimit: 80,
    nonTextTags: [
      "style",
      "textarea",
      "option",
      "svg",
      "math",
      "iframe",
      "noscript",
      "template",
    ],
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href?.trim();
        if (
          href &&
          !href.startsWith("#") &&
          !directives(attribs.rel).includes("nofollow")
        ) {
          if (anchors.size < MAX_LINKS_PER_PAGE) anchors.add(href);
          else if (!anchors.has(href)) linksTruncated = true;
        }
        return { tagName, attribs };
      },
      base: (tagName, attribs) => {
        base ??= attribs.href;
        return { tagName, attribs };
      },
      h1: (tagName, attribs) => {
        headings++;
        return { tagName, attribs };
      },
      img: (tagName, attribs) => {
        if (!Object.hasOwn(attribs, "alt")) missingAlt++;
        return { tagName, attribs };
      },
      link: (tagName, attribs) => {
        if (
          directives(attribs.rel).includes("canonical") &&
          canonicals.length < 2
        ) {
          canonicals.push(attribs.href?.trim() ?? "");
        }
        return { tagName, attribs };
      },
      meta: (tagName, attribs) => {
        const name = attribs.name?.toLowerCase().trim();
        if (name === "description" && attribs.content?.trim())
          descriptionCount++;
        if (name === "robots" || name === "googlebot") {
          noindex ||= containsNoindex(attribs.content);
          nofollow ||= directives(attribs.content).some(
            (directive) => directive === "nofollow" || directive === "none",
          );
        }
        return { tagName, attribs };
      },
    },
    exclusiveFilter: (frame) => {
      if (frame.tag === "title" && titles.length < 2) {
        titles.push(frame.text.trim().replace(/\s+/g, " ").slice(0, 1_024));
      }
      if (
        frame.tag === "script" &&
        frame.attribs.type?.toLowerCase().trim() === "application/ld+json"
      ) {
        jsonLd++;
        try {
          const value: unknown =
            frame.text.length <= 64_000 ? JSON.parse(frame.text) : null;
          const nodes: unknown[] = Array.isArray(value) ? value : [value];
          if (
            !nodes.length ||
            nodes.some(
              (node) =>
                !node ||
                typeof node !== "object" ||
                Array.isArray(node) ||
                (!Object.hasOwn(node, "@type") &&
                  !Object.hasOwn(node, "@graph")),
            )
          )
            invalidJsonLd++;
        } catch {
          invalidJsonLd++;
        }
      }
      return true;
    },
  });

  return {
    anchors: [...anchors],
    titles,
    canonicals,
    descriptionCount,
    headings,
    missingAlt,
    jsonLd,
    invalidJsonLd,
    noindex,
    nofollow,
    linksTruncated,
    base,
  };
}

const xmlName = "[A-Za-z_][A-Za-z0-9_.:-]*";
const xmlTag = new RegExp(`<(\/?)(${xmlName})([^<>]*?)>`, "y");
const xmlAttribute = new RegExp(
  `\\s+(${xmlName})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`,
  "y",
);
const invalidEntity =
  /&(?!amp;|lt;|gt;|quot;|apos;|#(?:[0-9]+|x[0-9a-fA-F]+);)/;
const invalidXml = () => new Error("SEO_SITEMAP_XML_INVALID");
const nsName = (name: string) => name.slice(name.lastIndexOf(":") + 1);

function decodeXmlText(text: string) {
  if (text.includes("]]>") || invalidEntity.test(text)) throw invalidXml();
  return text.replace(
    /&(amp|lt|gt|quot|apos|#(?:[0-9]+|x[0-9a-fA-F]+));/g,
    (_match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const code = entity.startsWith("#x")
            ? Number.parseInt(entity.slice(2), 16)
            : Number(entity.slice(1));
          if (
            code === 9 ||
            code === 10 ||
            code === 13 ||
            (code >= 32 && code < 0xd800) ||
            (code >= 0xe000 && code <= 0xfffd) ||
            (code >= 0x10000 && code <= 0x10ffff)
          )
            return String.fromCodePoint(code);
          throw invalidXml();
        }
      }
    },
  );
}

function requireXmlAttributes(attributes: string) {
  let position = 0;
  const seen = new Set<string>();
  while (position < attributes.length) {
    xmlAttribute.lastIndex = position;
    const parsed = xmlAttribute.exec(attributes);
    if (!parsed && !attributes.slice(position).trim()) break;
    if (!parsed || seen.size >= 100 || seen.has(parsed[1]!)) throw invalidXml();
    seen.add(parsed[1]!);
    decodeXmlText(parsed[2] ?? parsed[3] ?? "");
    position = xmlAttribute.lastIndex;
  }
}

/** Recognizes the bounded UTF-8 XML subset used by ordinary sitemaps. No DTD or entity processing. */
export function parseAuditSitemap(xml: string, maxLocations: number) {
  if (
    xml.length > 512_000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(xml)
  )
    throw invalidXml();
  const stack: string[] = [];
  const locations: string[] = [];
  let root: "sitemapindex" | "urlset" | undefined;
  let pendingLocation: string | undefined;
  let truncated = false;

  const text = (value: string) => {
    if (stack.length === 0 && value.trim()) throw invalidXml();
    if (pendingLocation !== undefined) pendingLocation += value;
  };
  for (
    let cursor = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
    cursor < xml.length;
  ) {
    if (xml[cursor] !== "<") {
      const next = xml.indexOf("<", cursor);
      const end = next < 0 ? xml.length : next;
      text(decodeXmlText(xml.slice(cursor, end)));
      cursor = end;
      continue;
    }
    const comment = xml.startsWith("<!--", cursor);
    const cdata = xml.startsWith("<![CDATA[", cursor);
    const instruction = xml.startsWith("<?", cursor);
    if (comment || cdata || instruction) {
      const closing = comment ? "-->" : cdata ? "]]>" : "?>";
      const start = cursor + (comment ? 4 : cdata ? 9 : 2);
      const end = xml.indexOf(closing, start);
      if (
        end < 0 ||
        (comment && xml.slice(start, end).includes("--")) ||
        (cdata && !stack.length)
      )
        throw invalidXml();
      if (cdata) text(xml.slice(start, end));
      cursor = end + closing.length;
      continue;
    }
    xmlTag.lastIndex = cursor;
    const parsed = xmlTag.exec(xml);
    if (!parsed) throw invalidXml();
    cursor = xmlTag.lastIndex;
    const [, close, name, rawAttributes = ""] = parsed;
    if (close) {
      if (rawAttributes.trim() || stack.pop() !== name) throw invalidXml();
      if (pendingLocation !== undefined) {
        const location = pendingLocation.trim();
        if (location) {
          if (locations.length < maxLocations) locations.push(location);
          else truncated = true;
        }
        pendingLocation = undefined;
      }
      continue;
    }
    if (pendingLocation !== undefined || stack.length >= 20) throw invalidXml();
    const selfClosing = rawAttributes.endsWith("/");
    requireXmlAttributes(
      selfClosing ? rawAttributes.slice(0, -1) : rawAttributes,
    );
    const localName = nsName(name!);
    if (!stack.length) {
      if (root || (localName !== "urlset" && localName !== "sitemapindex"))
        throw invalidXml();
      root = localName;
    }
    if (selfClosing) continue;
    if (
      stack.length === 2 &&
      localName === "loc" &&
      nsName(stack[1]!) === (root === "urlset" ? "url" : "sitemap")
    ) {
      pendingLocation = "";
    }
    stack.push(name!);
  }
  if (!root || stack.length) throw invalidXml();
  return { kind: root, locations, truncated };
}
