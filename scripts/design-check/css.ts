import { parsers } from "prettier/plugins/postcss";
import type { Finding, Registry, Site } from "./types.ts";

type CssAst = {
  type: string;
  name?: string;
  prop?: string;
  important?: boolean;
  raws?: { params?: string; selector?: string; value?: string };
  source?: { start?: { line: number; column: number } };
  nodes?: CssAst[];
};

type ValueNode = string | { name: string; args: ValueNode[] };

const cssTokens =
  /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\s+|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[a-zA-Z]+|%)?|#[-\w]+|[-_a-zA-Z][-_a-zA-Z0-9]*|[\s\S]/g;
const cssVar = /^--[-\w]+$/;
const identifier = /^[-_a-z][-_a-z0-9]*$/i;
const fixedLengthUnit = /^(?:px|rem|em|cm|mm|in|pt|pc|q)$/i;
const number = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const dimension = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]+)$/i;
const hexColor = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;

const namedColors = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
  cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
  darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon
  darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray
  dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
  greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
  lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
  lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
  magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy
  oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip
  peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
  thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(
    /\s+/,
  ),
);
const colorFunctions = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
  "device-cmyk",
]);
const typographyProperties = new Set([
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
]);
const sizeProperty =
  /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|flex-basis|(?:grid-template|grid-auto)-(?:rows|columns)|background-size)$/;
const spacingProperty =
  /^(?:(?:scroll-)?(?:margin|padding)(?:-|$)|(?:row-|column-)?gap$|inset(?:-|$))/;
const colorProperty =
  /(?:^color$|-color$|^background$|^border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$|^outline$|^text-decoration$|^(?:box|text)-shadow$|^fill$|^stroke$)/;
const relativeTypeWords = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
  "important",
]);

function tokens(raw: string): string[] {
  return (raw.match(cssTokens) ?? []).filter(
    (token) => !token.startsWith("/*"),
  );
}

function quoted(token: string): boolean {
  return token.startsWith('"') || token.startsWith("'");
}

function canonicalQuote(token: string): string {
  const quote = token[0];
  return JSON.stringify(token.slice(1, -1).replaceAll("\\" + quote, quote));
}

function normalizeCss(
  raw: string,
  context: "value" | "selector" | "query" = "value",
): string {
  const stripAround =
    context === "value"
      ? new Set([","])
      : context === "selector"
        ? new Set([",", ">", "+", "~", "="])
        : new Set([",", ":", "<", ">", "="]);
  let result = "";
  let pendingSpace = false;
  let previous = "";
  for (const token of tokens(raw)) {
    if (/^\s+$/.test(token)) {
      pendingSpace = true;
      continue;
    }
    if (
      pendingSpace &&
      previous &&
      previous !== "(" &&
      previous !== "[" &&
      token !== ")" &&
      token !== "]" &&
      !(context === "query" && token === "(" && previous === ")") &&
      !stripAround.has(previous) &&
      !stripAround.has(token)
    ) {
      result += " ";
    }
    result += quoted(token) ? canonicalQuote(token) : token;
    pendingSpace = false;
    previous = token;
  }
  return result;
}

function readValue(raw: string): ValueNode[] {
  const words = tokens(raw);
  let index = 0;
  function readGroup(nested: boolean): ValueNode[] {
    const result: ValueNode[] = [];
    while (index < words.length) {
      const current = words[index++];
      if (/^\s+$/.test(current)) continue;
      if (current === ")" && nested) return result;
      if (current === "(") {
        result.push({ name: "", args: readGroup(true) });
      } else if (identifier.test(current) && words[index] === "(") {
        index++;
        result.push({ name: current.toLowerCase(), args: readGroup(true) });
      } else {
        result.push(current);
      }
    }
    return result;
  }
  return readGroup(false);
}

function fixedLength(token: string): boolean {
  const match = dimension.exec(token);
  return (
    match !== null && Number(match[1]) !== 0 && fixedLengthUnit.test(match[2])
  );
}

function literalColor(node: ValueNode): boolean {
  if (typeof node === "string")
    return hexColor.test(node) || namedColors.has(node.toLowerCase());
  return (
    colorFunctions.has(node.name) &&
    node.args[0] !== "from" &&
    node.args.length > 0 &&
    !node.args.some((arg) => typeof arg !== "string")
  );
}

function literalTypeWord(property: string, word: string): boolean {
  const value = word.toLowerCase();
  if (relativeTypeWords.has(value)) return false;
  if (fixedLength(word)) return true;
  if (property === "font-weight")
    return number.test(word) || /^(normal|bold|bolder|lighter)$/.test(value);
  if (property === "line-height")
    return (number.test(word) && Number(word) !== 0) || value === "normal";
  if (property === "font-size")
    return /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)$/.test(
      value,
    );
  if (property === "font-family" || property === "font")
    return quoted(word) || identifier.test(word);
  return false;
}

type LiteralRule =
  | "literal-spacing"
  | "literal-size"
  | "literal-radius"
  | "literal-color"
  | "literal-typography";

function literalRules(property: string, node: ValueNode): LiteralRule[] {
  const result: LiteralRule[] = [];
  if (
    (colorProperty.test(property) || property.startsWith("--")) &&
    literalColor(node)
  )
    result.push("literal-color");
  if (typeof node !== "string") return result;
  if (typographyProperties.has(property) && literalTypeWord(property, node))
    result.push("literal-typography");
  if (fixedLength(node)) {
    if (spacingProperty.test(property)) result.push("literal-spacing");
    if (sizeProperty.test(property) || property.startsWith("--"))
      result.push("literal-size");
    if (/^border(?:-[a-z]+){0,3}-radius$/.test(property))
      result.push("literal-radius");
  }
  return result;
}

function preferredToken(
  rule: LiteralRule,
  property: string,
  value: string,
  registry: Registry,
): string {
  const spacing = /^(\d+)px$/.exec(value)?.[1];
  const token =
    rule === "literal-spacing"
      ? spacing && registry.variables.has(`--ods-space-${spacing}`)
        ? `--ods-space-${spacing}`
        : "--ods-space-8"
      : rule === "literal-typography"
        ? property === "font-family"
          ? "--ods-font-family-ui"
          : property === "line-height"
            ? "--ods-line-height-body"
            : "--ods-font-size-body"
        : rule === "literal-radius"
          ? value === "4px"
            ? "--ods-radius-control"
            : "--ods-radius-panel"
          : rule === "literal-color"
            ? property === "color" ||
              property === "fill" ||
              property === "stroke"
              ? "--ods-color-text"
              : property.includes("border")
                ? "--ods-color-border-default"
                : "--ods-color-surface"
            : "--ods-size-button-default";
  return registry.variables.has(token)
    ? `Choose the matching design role, such as var(${token}).`
    : "Choose the matching role from the Orbit token source.";
}

function report(
  site: Site,
  rule: string,
  subject: string,
  value: string,
  suggestion: string,
): Finding {
  return { ...site, rule, subject, value, suggestion, severity: "violation" };
}

function tokenFinding(
  site: Site,
  subject: string,
  token: string,
  registry: Registry,
): Finding | undefined {
  const replacement = registry.deprecatedVariables.get(token);
  if (replacement !== undefined)
    return report(
      site,
      "deprecated-token",
      subject,
      token,
      replacement.startsWith("--") ? `Use var(${replacement}).` : replacement,
    );
  if (token.startsWith("--ods-") && !registry.variables.has(token))
    return report(
      site,
      "unknown-token",
      subject,
      token,
      "Use a registered CSS token from the Orbit token source.",
    );
  return undefined;
}

export function inspectDeclaration(
  site: Site,
  property: string,
  value: string,
  registry: Registry,
): Finding[] {
  const propertyName = property.startsWith("--")
    ? property
    : property.toLowerCase();
  const normalized = normalizeCss(value);
  const findings: Finding[] = [];
  const rules = new Set<LiteralRule>();
  if (propertyName.startsWith("--ods-")) {
    findings.push(
      tokenFinding(site, propertyName, propertyName, registry) ??
        report(
          site,
          "token-override",
          propertyName,
          normalized,
          "Set Orbit-owned token values in the foundation token source.",
        ),
    );
  }

  function walk(nodes: ValueNode[], into: Set<LiteralRule>) {
    for (const node of nodes) {
      if (typeof node === "string") {
        for (const rule of literalRules(propertyName, node)) into.add(rule);
        continue;
      }
      if (node.name === "url") continue;
      if (
        node.name === "env" &&
        typeof node.args[0] === "string" &&
        /^(safe-area(?:-max)?-inset|viewport-segment|titlebar-area|keyboard-inset)-/.test(
          node.args[0],
        )
      )
        continue;

      if (node.name === "var") {
        const [reference, separator, ...fallback] = node.args;
        if (typeof reference !== "string" || !cssVar.test(reference)) continue;
        const finding = tokenFinding(site, propertyName, reference, registry);
        if (finding) findings.push(finding);
        if (separator !== "," || fallback.length === 0) continue;
        const known =
          reference.startsWith("--ods-") ||
          registry.variables.has(reference) ||
          registry.deprecatedVariables.has(reference);

        const fallbackRules = new Set<LiteralRule>();
        walk(fallback, fallbackRules);
        if (known && fallbackRules.size) {
          const recommendation = preferredToken(
            [...fallbackRules][0],
            propertyName,
            normalized,
            registry,
          );
          findings.push(
            report(
              site,
              "literal-theme-fallback",
              `${propertyName}:${reference}`,
              normalized,
              `Use a registered semantic token for the fallback. ${recommendation}`,
            ),
          );
        } else {
          for (const rule of fallbackRules) into.add(rule);
        }
        continue;
      }

      for (const rule of literalRules(propertyName, node)) into.add(rule);
      walk(node.args, into);
    }
  }

  walk(readValue(value), rules);
  for (const rule of rules) {
    findings.push(
      report(
        site,
        rule,
        propertyName,
        normalized,
        preferredToken(rule, propertyName, normalized, registry),
      ),
    );
  }
  return findings;
}

const breakpointFeature =
  /^(?:(?:min|max)-)?(?:device-)?(?:width|height|inline-size|block-size)$/i;
const percentage = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/;

function hasBreakpointDimension(node: ValueNode): boolean {
  if (typeof node === "string")
    return fixedLength(node) || percentage.test(node);
  return (
    node.name !== "var" &&
    node.name !== "env" &&
    node.args.some(hasBreakpointDimension)
  );
}

function hasLiteralBreakpoint(nodes: ValueNode[]): boolean {
  if (
    nodes.some(
      (node) => typeof node === "string" && breakpointFeature.test(node),
    ) &&
    nodes.some(hasBreakpointDimension)
  ) {
    return true;
  }
  return nodes.some(
    (node) =>
      typeof node !== "string" &&
      node.name === "" &&
      hasLiteralBreakpoint(node.args),
  );
}

function aliasesFor(kind: "media" | "container", registry: Registry) {
  return kind === "media" ? registry.media : registry.containers;
}

export function inspectBreakpoint(
  site: Site,
  kind: "media" | "container",
  query: string,
  registry: Registry,
  allowCssAlias = true,
): Finding[] {
  const aliases = aliasesFor(kind, registry);
  const value = normalizeCss(query, "query");
  const uniqueAlias = /^\(--(orbit-[-\w]+)\)$/.exec(value)?.[1];
  if (/(^|\s)\(\s*--orbit-/.test(query)) {
    if (
      allowCssAlias &&
      uniqueAlias &&
      (Object.hasOwn(aliases, uniqueAlias) ||
        Object.hasOwn(aliases, `--${uniqueAlias}`))
    ) {
      return [];
    }
    return [
      report(
        site,
        "responsive-breakpoint",
        kind,
        value,
        allowCssAlias
          ? `Use a single registered Orbit ${kind} alias of the correct kind.`
          : "Use the generated responsive query or named Tailwind variant. CSS aliases are expanded only in authored stylesheets.",
      ),
    ];
  }

  // Inspect conditions, not quoted names, style feature values, or media flags.
  if (!hasLiteralBreakpoint(readValue(query))) return [];
  const exact = Object.entries(aliases).find(
    ([, condition]) => normalizeCss(condition, "query") === value,
  )?.[0];
  return [
    report(
      site,
      "responsive-breakpoint",
      kind,
      value,
      exact
        ? `Use the registered ${kind} query ${exact.replace(/^--/, "")}.`
        : `Choose a registered Orbit ${kind} condition with the same comparison, or document the required boundary.`,
    ),
  ];
}

type InspectUtility = (
  site: Site,
  candidate: string,
  registry: Registry,
) => Finding[];

function applyUtilities(value: string) {
  const candidates: string[] = [];
  let depth = 0;
  let candidate = "";
  for (const token of tokens(value)) {
    if (/^\s+$/.test(token) && depth === 0 && !candidate.endsWith("\\")) {
      if (candidate) candidates.push(candidate);
      candidate = "";
      continue;
    }
    if (token === "[" || token === "(") depth++;
    if (token === "]" || token === ")") depth--;
    candidate += token;
  }
  if (candidate) candidates.push(candidate);
  return candidates.filter((utility) => utility !== "!important");
}

export async function scanCss(
  path: string,
  source: string,
  registry: Registry,
  inspectUtility?: InspectUtility,
): Promise<Finding[]> {
  // The pinned CSS plugin uses these parser inputs. Its public Parser type
  // also includes formatter options which are immaterial to the CSS AST.
  const parserOptions = {
    parser: "css",
    originalText: source,
  } as Parameters<typeof parsers.css.parse>[1];
  const root = (await parsers.css.parse(source, parserOptions)) as CssAst;
  const findings: Finding[] = [];

  function visit(node: CssAst, chain: string[]) {
    const name = node.name?.toLowerCase();
    const query = node.raws?.params ?? "";
    const origin = node.source?.start;
    const site: Site = {
      path,
      anchor: JSON.stringify(chain),
      line: origin?.line ?? 1,
      column: origin?.column ?? 1,
    };
    if (node.type === "css-rule") {
      chain = [...chain, normalizeCss(node.raws?.selector ?? "", "selector")];
    } else if (node.type === "css-atrule") {
      chain = [
        ...chain,
        `@${name}${query ? ` ${normalizeCss(query, "query")}` : ""}`,
      ];
      if (name === "media" || name === "container")
        findings.push(...inspectBreakpoint(site, name, query, registry));

      if (name === "apply" && inspectUtility) {
        const utilitySite = {
          ...site,
          anchor: JSON.stringify([...chain.slice(0, -1), "@apply"]),
        };
        for (const candidate of applyUtilities(query))
          findings.push(...inspectUtility(utilitySite, candidate, registry));
      }

      const named = normalizeCss(query);
      if (name === "property" && named.startsWith("--ods-"))
        findings.push(
          ...inspectDeclaration(site, named, "@property", registry),
        );
      if (
        name === "variant" &&
        named.startsWith("orbit-") &&
        !Object.hasOwn(registry.media, named) &&
        !Object.hasOwn(registry.containers, named)
      )
        findings.push(
          report(
            site,
            "responsive-breakpoint",
            "variant",
            named,
            "Use a registered Orbit responsive variant.",
          ),
        );
      if (name === "custom-variant" && named.startsWith("orbit-"))
        findings.push(
          report(
            site,
            "token-override",
            "variant",
            named,
            "Define Orbit-owned variants in the foundation token source.",
          ),
        );
    } else if (
      node.type === "css-decl" &&
      node.prop &&
      node.raws?.value != null
    ) {
      findings.push(
        ...inspectDeclaration(
          site,
          node.prop,
          node.raws.value + (node.important ? " !important" : ""),
          registry,
        ),
      );
    }
    for (const child of node.nodes ?? []) visit(child, chain);
  }

  visit(root, []);
  return findings;
}
