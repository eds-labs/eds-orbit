import { posix } from "node:path";
import ts from "typescript";
import { inspectBreakpoint, inspectDeclaration } from "./css.ts";
import type { Finding, Registry, Site } from "./types.ts";

type Scalar = string | number | boolean;
type ScalarValue = {
  value: Scalar;
  responsive?: "media" | "container" | "unknown";
};
type ClassToken = { name: string; guard?: ts.Node };
type ClassAlternatives = ClassToken[][];
type JsxTag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

const designTokenModule = "@/platform/design-tokens/tokens.generated";
const textareaClasses = new Set(["textarea"]);
const badgeTones = new Set([
  "badge-neutral",
  "badge-success",
  "badge-warning",
  "badge-danger",
  "badge-blue",
]);
const buttonVariants = new Set([
  "button-primary",
  "button-outline",
  "button-ghost",
  "button-danger",
]);
const unitlessStyles = new Set([
  "font-weight",
  "line-height",
  "opacity",
  "scale",
  "stroke-width",
  "z-index",
]);
const viewportSizes: Record<string, string> = {
  sm: "40rem",
  md: "48rem",
  lg: "64rem",
  xl: "80rem",
  "2xl": "96rem",
};
const containerSizes: Record<string, string> = {
  "3xs": "16rem",
  "2xs": "18rem",
  xs: "20rem",
  sm: "24rem",
  md: "28rem",
  lg: "32rem",
  xl: "36rem",
  "2xl": "42rem",
  "3xl": "48rem",
  "4xl": "56rem",
  "5xl": "64rem",
  "6xl": "72rem",
  "7xl": "80rem",
};

// A colon inside brackets belongs to the utility, not to the Tailwind variant chain.
function splitOutside(text: string, separator: string): string[] {
  let depth = 0;
  let start = 0;
  const parts: string[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\") {
      index += 1;
    } else if (character === "[" || character === "(") {
      depth += 1;
    } else if (character === "]" || character === ")") {
      depth -= 1;
    } else if (character === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function styleProperty(name: string): string {
  return name.startsWith("--")
    ? name
    : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

function decodeArbitrary(value: string) {
  return value
    .replace(/var\(--[\w_-]+(?=\s*[,)])/g, (reference) =>
      reference.replaceAll("_", "\\_"),
    )
    .replace(/\\_|_/g, (character) => (character === "_" ? " " : "_"));
}

function responsiveVariant(
  site: Site,
  variant: string,
  registry: Registry,
): Finding[] {
  if (
    variant.startsWith("orbit-") &&
    !Object.hasOwn(registry.media, variant) &&
    !Object.hasOwn(registry.containers, variant)
  ) {
    return [
      {
        ...site,
        rule: "unknown-token",
        subject: "Tailwind responsive variant",
        value: variant,
        severity: "violation",
        suggestion:
          "Use an Orbit responsive variant declared by the token generator.",
      },
    ];
  }
  const atRule = /^\[@(media|container)_(.+)\]$/.exec(variant);
  if (atRule)
    return inspectBreakpoint(
      site,
      atRule[1] as "media" | "container",
      decodeArbitrary(atRule[2]),
      registry,
      false,
    );
  const match = /^(@)?(?:(min|max)-)?(\[[^\]]+\]|[\w]+)(?:\/[\w-]+)?$/.exec(
    variant,
  );
  if (!match) return [];
  const [, container, edge, name] = match;
  if (!container && !edge && name.startsWith("[")) return [];
  const value = name.startsWith("[")
    ? decodeArbitrary(name.slice(1, -1))
    : (container ? containerSizes : viewportSizes)[name];
  if (!value) return [];
  // Tailwind `max-*` emits a range with `<`, unlike an inclusive `max-width`.
  const query = edge === "max" ? `(width < ${value})` : `(min-width: ${value})`;
  return inspectBreakpoint(
    site,
    container ? "container" : "media",
    query,
    registry,
    false,
  );
}

const colorPrefix =
  /^(?:text|bg|border(?:-[xytrblse])?|divide|ring(?:-offset)?|outline|decoration|accent|caret|fill|stroke|placeholder|from|via|to|shadow|inset-shadow)-/;
const plainColor =
  /^(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe)-(?:50|[1-9]00|950)|black|white)$/;
const spacingPrefix =
  /^((?:scroll-)?[pm][xytrbles]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|start|end|top|right|bottom|left)-/;
const sizingPrefix = /^(size|[hw]|min-[hw]|max-[hw]|basis)-/;
const typographyPrefix = /^(text|font|leading|tracking)-/;
const radiusPrefix = /^rounded(?:-(?:[tblrse]|[tblrse]{2}))?(?:-|$)/;
const length =
  /^[-+]?(?:\d*\.\d+|\d+)(?:px|rem|em|ch|vw|vh|dvh|svh|lvh|cqw|cqh|%)?$/i;
const typeSize = /^(?:xs|sm|base|lg|(?:[2-9])?xl)$/;
const typeWeight =
  /^(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|[1-9]00)$/;
const typeLeading = /^(?:none|tight|snug|normal|relaxed|loose)$/;
const typeTracking = /^(?:tighter|tight|normal|wide|wider|widest)$/;

function literalClass(
  site: Site,
  rule: string,
  subject: string,
  value: string,
): Finding {
  return {
    ...site,
    rule,
    subject,
    value,
    severity: "violation",
    suggestion:
      "Use the corresponding Orbit token or shared component variant.",
  };
}

export function inspectUtility(
  site: Site,
  className: string,
  registry: Registry,
): Finding[] {
  const segments = splitOutside(className, ":");
  const last = segments.pop()!;
  const findings = segments.flatMap((variant) =>
    responsiveVariant(site, variant, registry),
  );
  const utility = last.replace(/^!|!$/g, "");
  const [base, modifier] = splitOutside(utility, "/");
  const positive = base.replace(/^-/, "");
  const replacement = registry.deprecatedUtilities.get(positive);
  const known = registry.utilities.has(positive);
  if (replacement) {
    return [
      ...findings,
      {
        ...site,
        rule: "deprecated-token",
        subject: "Tailwind utility",
        value: utility,
        severity: "violation",
        suggestion: replacement,
      },
    ];
  }
  if (known && !modifier) return findings;
  if (!known && /(?:^|-)ods-/.test(positive) && !/[\[(]/.test(positive)) {
    return [
      ...findings,
      {
        ...literalClass(site, "unknown-token", "Tailwind utility", utility),
        suggestion: "Use an Orbit utility declared in the generated theme.",
      },
    ];
  }

  const declaration = /^\[([^:\s]+):(.+)\]$/.exec(positive);
  if (declaration)
    return [
      ...findings,
      ...inspectDeclaration(
        site,
        declaration[1],
        decodeArbitrary(declaration[2]),
        registry,
      ),
    ];

  const spacing = spacingPrefix.exec(positive);
  const sizing = sizingPrefix.exec(positive);
  const typography = typographyPrefix.exec(positive);
  const color = colorPrefix.exec(positive);
  const radius = radiusPrefix.exec(positive);
  const arbitrary = /-\[(.+)\]$|-(\(--[^)]+\))$/.exec(positive);
  if (known && modifier && positive.startsWith("text-ods-")) {
    const lineHeight = /^\[(.+)\]$/.exec(modifier)?.[1];
    if (lineHeight)
      return [
        ...findings,
        ...inspectDeclaration(
          site,
          "line-height",
          decodeArbitrary(lineHeight),
          registry,
        ),
      ];
  }
  if (arbitrary) {
    const source = arbitrary[1] ?? `var${arbitrary[2]}`;
    const hint = /^(length|size|color|number|family-name|generic-name):/.exec(
      source,
    );
    const value = decodeArbitrary(hint ? source.slice(hint[0].length) : source);
    // Tailwind v4 treats `text-[length:…]` and `text-[color:…]` differently.
    let property: string | undefined;
    if (spacing) {
      const family = spacing[1].replace(/^scroll-/, "");
      property = family.startsWith("m")
        ? "margin"
        : family.startsWith("p")
          ? "padding"
          : /^(gap|space)/.test(family)
            ? "gap"
            : "inset";
    } else if (sizing) property = "width";
    else if (radius) property = "border-radius";
    else if (typography?.[1] === "font")
      property =
        hint?.[1] === "number" || /^\d+$/.test(value)
          ? "font-weight"
          : "font-family";
    else if (typography?.[1] === "tracking") property = "letter-spacing";
    else if (
      typography?.[1] === "leading" ||
      (known && positive.startsWith("text-ods-"))
    )
      property = "line-height";
    else if (
      typography?.[1] === "text" &&
      (hint?.[1] === "length" ||
        hint?.[1] === "size" ||
        length.test(value) ||
        /^(calc|min|max|clamp)\(/.test(value) ||
        /var\(--ods-(?:font-size|length)/.test(value))
    )
      property = "font-size";
    else if (color) property = "color";
    if (property)
      return [
        ...findings,
        ...inspectDeclaration(site, property, value, registry),
      ];
    return findings;
  }
  if (
    spacing &&
    !modifier &&
    /^(?:[1-9]\d*(?:\.\d+)?|0\.\d+|px)$/.test(positive.slice(spacing[0].length))
  ) {
    findings.push(
      literalClass(site, "literal-spacing", "Tailwind spacing", utility),
    );
  } else if (
    sizing &&
    !modifier &&
    /^(?:[1-9]\d*(?:\.\d+)?|0\.\d+|px|(?:[2-7]?xl|xs|sm|md|lg|prose|screen-(?:sm|md|lg|xl|2xl)))$/.test(
      positive.slice(sizing[0].length),
    )
  ) {
    findings.push(literalClass(site, "literal-size", "Tailwind size", utility));
  } else if (
    radius &&
    /^(?:|-|xs|sm|md|lg|[2-4]?xl|full)$/.test(positive.slice(radius[0].length))
  ) {
    findings.push(
      literalClass(site, "literal-radius", "Tailwind radius", utility),
    );
  } else if (
    typography &&
    ((typography[1] === "text" &&
      (typeSize.test(positive.slice(typography[0].length)) ||
        (known && positive.startsWith("text-ods-") && modifier))) ||
      (typography[1] === "font" &&
        (typeWeight.test(positive.slice(typography[0].length)) ||
          /^(sans|serif|mono)$/.test(positive.slice(typography[0].length)))) ||
      (typography[1] === "leading" &&
        (typeLeading.test(positive.slice(typography[0].length)) ||
          /^\d/.test(positive.slice(typography[0].length)))) ||
      (typography[1] === "tracking" &&
        typeTracking.test(positive.slice(typography[0].length))))
  ) {
    findings.push(
      literalClass(site, "literal-typography", "Tailwind typography", utility),
    );
  } else if (
    color &&
    (plainColor.test(positive.slice(color[0].length)) ||
      (known && modifier && /^(?:\d+|\[.+\])$/.test(modifier)))
  ) {
    findings.push(
      literalClass(site, "literal-color", "Tailwind color", utility),
    );
  }
  return findings;
}

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

function propertyName(
  name: ts.PropertyName | ts.BindingName | undefined,
): string | undefined {
  if (
    name &&
    (ts.isIdentifier(name) ||
      ts.isStringLiteralLike(name) ||
      ts.isNumericLiteral(name))
  )
    return name.text;
  return undefined;
}

function importedName(declaration: ts.Declaration | undefined) {
  if (declaration && ts.isImportSpecifier(declaration)) {
    return {
      module: declaration.parent.parent.parent.moduleSpecifier
        .getText()
        .slice(1, -1),
      name: declaration.propertyName?.text ?? declaration.name.text,
    };
  }
  if (declaration && ts.isImportClause(declaration)) {
    return {
      module: declaration.parent.moduleSpecifier.getText().slice(1, -1),
      name: "default",
    };
  }
  return undefined;
}

function classAtoms(text: string): ClassToken[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => ({ name }));
}

function guarded(
  alternatives: ClassAlternatives,
  guard: ts.Node,
): ClassAlternatives {
  const mapped = new Map<ClassToken, ClassToken>();
  return alternatives.map((tokens) =>
    tokens.map((token) => {
      if (token.guard) return token;
      if (!mapped.has(token)) mapped.set(token, { ...token, guard });
      return mapped.get(token)!;
    }),
  );
}

function combine(
  left: ClassAlternatives,
  right: ClassAlternatives,
): ClassAlternatives {
  if (left.length * right.length > 64) return [...left, ...right];
  return left.flatMap((before) => right.map((after) => [...before, ...after]));
}

export function scanTypeScript(
  path: string,
  source: string,
  registry: Registry,
): Finding[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  // Bind local declarations with TypeScript's lexical rules. Imports are inspected
  // as syntax; the detector reads no other files and does not resolve packages.
  const checker = ts
    .createProgram(
      [path],
      { noLib: true, noResolve: true },
      {
        getSourceFile: (name) => (name === path ? file : undefined),
        getDefaultLibFileName: () => "",
        writeFile: () => undefined,
        getCurrentDirectory: () => "",
        getCanonicalFileName: (name) => name,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => "\n",
        fileExists: (name) => name === path,
        readFile: (name) => (name === path ? source : undefined),
      },
    )
    .getTypeChecker();
  const findings: Finding[] = [];
  const declarationFor = (node: ts.Identifier) =>
    checker.getSymbolAtLocation(node)?.declarations?.[0];
  const imported = (node: ts.Identifier) => importedName(declarationFor(node));
  const isOrbitModule = (request: string, canonical: string) =>
    request.replace(/\.[cm]?tsx?$/, "") === canonical ||
    (request.startsWith(".") &&
      posix
        .normalize(posix.join(posix.dirname(path), request))
        .replace(/\.[cm]?tsx?$/, "") === `apps/web/src/${canonical.slice(2)}`);

  function constInitializer(declaration: ts.Declaration | undefined) {
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      declaration.parent.flags & ts.NodeFlags.Const
    )
      return declaration.initializer;
    return undefined;
  }

  function objectMember(
    expr: ts.Expression,
    member: string,
    visited: Set<ts.Node>,
  ): ts.Expression | undefined {
    const node = unwrap(expr);
    if (visited.has(node)) return undefined;
    if (ts.isArrayLiteralExpression(node) && /^\d+$/.test(member))
      return node.elements[Number(member)];
    if (ts.isObjectLiteralExpression(node)) {
      const entry = node.properties.findLast(
        (property) =>
          "name" in property && propertyName(property.name) === member,
      );
      if (entry && ts.isPropertyAssignment(entry)) return entry.initializer;
      if (entry && ts.isShorthandPropertyAssignment(entry))
        return constInitializer(
          checker.getShorthandAssignmentValueSymbol(entry)?.valueDeclaration,
        );
    }
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(declarationFor(node));
      if (initializer)
        return objectMember(initializer, member, new Set(visited).add(node));
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const next = new Set(visited).add(node);
      const initializer = memberInitializer(node, next);
      if (initializer) return objectMember(initializer, member, next);
    }
    return undefined;
  }

  function memberKey(
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    visited: Set<ts.Node>,
  ): string | undefined {
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : scalar(node.argumentExpression, visited)?.value;
    if (typeof key === "string" || typeof key === "number") return String(key);
    return undefined;
  }

  function memberInitializer(
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    visited: Set<ts.Node>,
  ) {
    const key = memberKey(node, visited);
    return key === undefined
      ? undefined
      : objectMember(node.expression, key, visited);
  }

  function scalar(
    expr: ts.Expression,
    visited = new Set<ts.Node>(),
  ): ScalarValue | undefined {
    const node = unwrap(expr);
    if (visited.has(node)) return undefined;
    if (ts.isStringLiteralLike(node)) return { value: node.text };
    if (ts.isNumericLiteral(node)) return { value: Number(node.text) };
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword
    )
      return { value: node.kind === ts.SyntaxKind.TrueKeyword };
    const next = new Set(visited).add(node);
    if (
      ts.isPrefixUnaryExpression(node) &&
      (node.operator === ts.SyntaxKind.MinusToken ||
        node.operator === ts.SyntaxKind.PlusToken)
    ) {
      const operand = scalar(node.operand, next)?.value;
      if (typeof operand === "number")
        return {
          value:
            node.operator === ts.SyntaxKind.MinusToken ? -operand : operand,
        };
    }
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(declarationFor(node));
      if (initializer) return scalar(initializer, next);
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const key = memberKey(node, next);
      if (key !== undefined) {
        const receiver = unwrap(node.expression);
        const binding = ts.isIdentifier(receiver)
          ? imported(receiver)
          : undefined;
        if (binding && isOrbitModule(binding.module, designTokenModule)) {
          if (binding.name === "mediaQueries")
            return Object.hasOwn(registry.media, key)
              ? { value: registry.media[key], responsive: "media" }
              : { value: key, responsive: "unknown" };
          if (binding.name === "containerQueries")
            return Object.hasOwn(registry.containers, key)
              ? { value: registry.containers[key], responsive: "container" }
              : { value: key, responsive: "unknown" };
          if (binding.name === "cssTokens")
            return { value: `var(--ods-${key})` };
        }
        const member = objectMember(receiver, String(key), next);
        if (member) return scalar(member, next);
      }
    }
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans) {
        const value = scalar(span.expression, next)?.value;
        if (value === undefined) return undefined;
        text += String(value) + span.literal.text;
      }
      return { value: text };
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const left = scalar(node.left, next)?.value;
      const right = scalar(node.right, next)?.value;
      if (left === undefined || right === undefined) return undefined;
      if (typeof left === "string" || typeof right === "string")
        return { value: String(left) + String(right) };
      if (typeof left === "number" && typeof right === "number")
        return { value: left + right };
    }
    return undefined;
  }

  function classValues(
    expr: ts.Expression,
    visited = new Set<ts.Node>(),
  ): ClassAlternatives {
    const node = unwrap(expr);
    if (visited.has(node)) return [[]];
    const staticValue = scalar(node)?.value;
    if (typeof staticValue === "string") return [classAtoms(staticValue)];
    if (staticValue !== undefined) return [[]];
    const next = new Set(visited).add(node);
    const parts = (expressions: readonly ts.Expression[]) =>
      expressions.reduce<ClassAlternatives>(
        (previous, item) => combine(previous, classValues(item, next)),
        [[]],
      );
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(declarationFor(node));
      if (initializer) return classValues(initializer, next);
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const initializer = memberInitializer(node, next);
      if (initializer) return classValues(initializer, next);
    }
    if (ts.isSpreadElement(node)) return classValues(node.expression, next);
    if (ts.isArrayLiteralExpression(node)) return parts(node.elements);
    if (ts.isConditionalExpression(node)) {
      const condition = scalar(node.condition)?.value;
      if (condition !== undefined)
        return classValues(condition ? node.whenTrue : node.whenFalse, next);
      return [
        ...guarded(classValues(node.whenTrue, next), node.whenTrue),
        ...guarded(classValues(node.whenFalse, next), node.whenFalse),
      ];
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      const left = scalar(node.left)?.value;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
        if (left === undefined)
          return guarded(classValues(node.right, next), node);
        return left ? classValues(node.right, next) : [[]];
      }
      if (
        operator === ts.SyntaxKind.BarBarToken ||
        operator === ts.SyntaxKind.QuestionQuestionToken
      ) {
        return [
          ...classValues(node.left, next),
          ...classValues(node.right, next),
        ];
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      return [
        node.properties.flatMap((property) => {
          if (!ts.isPropertyAssignment(property)) return [];
          const key = propertyName(property.name);
          const state = scalar(property.initializer)?.value;
          if (key === undefined) return [];
          if (state === undefined)
            return guarded([classAtoms(key)], property)[0];
          return state ? classAtoms(key) : [];
        }),
      ];
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const binding = imported(node.expression);
      if (
        binding &&
        ((binding.name === "cn" &&
          isOrbitModule(binding.module, "@/lib/utils")) ||
          (binding.module === "clsx" &&
            ["clsx", "default"].includes(binding.name)) ||
          (binding.module === "tailwind-merge" && binding.name === "twMerge"))
      )
        return parts(node.arguments);
    }
    if (ts.isTemplateExpression(node)) {
      // Preserve whole static classes even if a CSS module or a dynamic class is interpolated.
      let text = node.head.text;
      for (const span of node.templateSpans) {
        text += (scalar(span.expression)?.value ?? "\0") + span.literal.text;
      }
      return [classAtoms(text).filter((token) => !token.name.includes("\0"))];
    }
    return [[]];
  }

  function site(node: ts.Node, label: string): Site {
    const location = file.getLineAndCharacterOfPosition(node.getStart(file));
    const owners: string[] = [];
    for (
      let parent = node.parent;
      parent && parent !== file;
      parent = parent.parent
    ) {
      if (
        ts.isFunctionDeclaration(parent) ||
        ts.isMethodDeclaration(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isVariableDeclaration(parent)
      ) {
        const name = propertyName(parent.name);
        if (name) owners.unshift(name);
      }
    }
    return {
      path,
      anchor: [...owners, label].join("/"),
      line: location.line + 1,
      column: location.character + 1,
    };
  }

  function scanStyle(
    expr: ts.Expression,
    label: string,
    visited = new Set<ts.Node>(),
  ) {
    const node = unwrap(expr);
    if (visited.has(node)) return;
    const next = new Set(visited).add(node);
    if (ts.isConditionalExpression(node)) {
      scanStyle(node.whenTrue, label, next);
      scanStyle(node.whenFalse, label, next);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      scanStyle(node.right, label, next);
    } else if (ts.isIdentifier(node)) {
      const initializer = constInitializer(declarationFor(node));
      if (initializer) scanStyle(initializer, label, next);
    } else if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const initializer = memberInitializer(node, next);
      if (initializer) scanStyle(initializer, label, next);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          scanStyle(property.expression, label, next);
          continue;
        }
        if (
          !ts.isPropertyAssignment(property) &&
          !ts.isShorthandPropertyAssignment(property)
        )
          continue;
        const name = propertyName(property.name);
        if (!name) continue;
        const expression = ts.isPropertyAssignment(property)
          ? property.initializer
          : constInitializer(
              checker.getShorthandAssignmentValueSymbol(property)
                ?.valueDeclaration,
            );
        if (!expression) continue;
        for (const { value } of scalarChoices(expression)) {
          if (typeof value !== "string" && typeof value !== "number") continue;
          const declaration = styleProperty(name);
          const cssValue =
            typeof value === "number" &&
            value !== 0 &&
            !name.startsWith("--") &&
            !unitlessStyles.has(declaration)
              ? `${value}px`
              : String(value);
          findings.push(
            ...inspectDeclaration(
              site(property, label),
              declaration,
              cssValue,
              registry,
            ),
          );
        }
      }
    }
  }

  function nativeButtonTag(node: JsxTag) {
    const tag = node.tagName;
    if (!ts.isIdentifier(tag)) return false;
    if (tag.text === "a" || tag.text === "button") return true;
    const binding = imported(tag);
    return (
      (binding?.module === "next/link" && binding.name === "default") ||
      (!!binding &&
        binding.name === "AppLink" &&
        isOrbitModule(binding.module, "@/platform/ui/app-link"))
    );
  }

  function hasHeading(node: ts.Node): boolean {
    return (
      ts.forEachChild(node, (child) =>
        (ts.isJsxOpeningElement(child) &&
          /^h[12]$/.test(child.tagName.getText(file))) ||
        hasHeading(child)
          ? true
          : undefined,
      ) ?? false
    );
  }

  function cooccurringClasses(
    alternatives: ClassAlternatives,
    base: string,
    variants: ReadonlySet<string>,
  ) {
    return [
      ...new Set(
        alternatives.flatMap((parts) =>
          parts
            .filter(
              (variant) =>
                variants.has(variant.name) &&
                parts.some(
                  (token) =>
                    token.name === base &&
                    (!token.guard ||
                      !variant.guard ||
                      token.guard === variant.guard),
                ),
            )
            .map(({ name }) => name),
        ),
      ),
    ].sort();
  }

  function nativeControlCopy(
    node: JsxTag,
    tag: string,
    alternatives: ClassAlternatives,
  ) {
    if (path === "apps/web/src/components/ui/primitives.tsx") return;
    if (
      tag === "textarea" &&
      cooccurringClasses(alternatives, "input", textareaClasses).length
    )
      return { subject: "Textarea", value: "input + textarea" };

    if (
      tag !== "input" ||
      !alternatives.some((parts) => parts.some(({ name }) => name === "switch"))
    )
      return;
    const type = node.attributes.properties.find(
      (attribute): attribute is ts.JsxAttribute =>
        ts.isJsxAttribute(attribute) && attribute.name.getText(file) === "type",
    )?.initializer;
    const typeExpression =
      type && (ts.isJsxExpression(type) ? type.expression : type);
    if (typeExpression && scalar(typeExpression)?.value === "checkbox")
      return { subject: "Switch", value: "checkbox + switch" };
  }

  function checkJsx(node: JsxTag) {
    const tag = node.tagName.getText(file).replace(/\s+/g, "");
    for (const property of node.attributes.properties) {
      if (!ts.isJsxAttribute(property) || !property.initializer) continue;
      const name = property.name.getText(file);
      const expression = ts.isJsxExpression(property.initializer)
        ? property.initializer.expression
        : property.initializer;
      if (!expression) continue;
      const label = `${tag}.${name}`;
      if (name === "style") scanStyle(expression, label);
      if (name !== "className") continue;
      const alternatives = classValues(expression);
      const location = site(property, label);
      for (const token of new Set(alternatives.flat())) {
        findings.push(...inspectUtility(location, token.name, registry));
      }
      if (nativeButtonTag(node)) {
        const copiedVariants = cooccurringClasses(
          alternatives,
          "button",
          buttonVariants,
        );
        if (copiedVariants.length)
          findings.push({
            ...location,
            rule: "standard-component-copy",
            subject: "Button",
            value: ["button", ...copiedVariants].join(" + "),
            severity: "violation",
            suggestion: "Use Button with its variant and asChild for a link.",
          });
      }
      const control = nativeControlCopy(node, tag, alternatives);
      const tones =
        tag === "span" && path !== "apps/web/src/components/ui/primitives.tsx"
          ? cooccurringClasses(alternatives, "badge", badgeTones)
          : [];
      const copy =
        control ??
        (tones.length
          ? { subject: "Badge", value: ["badge", ...tones].join(" + ") }
          : undefined);
      if (copy)
        findings.push({
          ...location,
          ...copy,
          rule: "standard-component-copy",
          severity: "violation",
          suggestion: `Use the shared ${copy.subject} primitive with the same native semantics.`,
        });
      if (
        tag === "div" &&
        ts.isJsxElement(node.parent) &&
        alternatives.some((parts) =>
          parts.some(({ name }) => name === "page-head"),
        ) &&
        hasHeading(node.parent)
      ) {
        findings.push({
          ...location,
          rule: "standard-component-copy",
          subject: "PageHead",
          value: "page-head + heading",
          severity: "violation",
          suggestion:
            "Use the shared PageHead pattern and preserve heading focus and semantics.",
        });
      }
    }
  }

  function scalarChoices(
    expr: ts.Expression,
    visited = new Set<ts.Node>(),
  ): ScalarValue[] {
    const node = unwrap(expr);
    if (visited.has(node)) return [];
    const next = new Set(visited).add(node);
    if (ts.isConditionalExpression(node)) {
      const condition = scalar(node.condition)?.value;
      if (condition !== undefined)
        return scalarChoices(condition ? node.whenTrue : node.whenFalse, next);
      return [
        ...scalarChoices(node.whenTrue, next),
        ...scalarChoices(node.whenFalse, next),
      ];
    }
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(declarationFor(node));
      if (initializer) return scalarChoices(initializer, next);
    }
    const value = scalar(node);
    return value ? [value] : [];
  }

  function scan(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      checkJsx(node);
    if (ts.isCallExpression(node) && node.arguments[0]) {
      const callee = node.expression;
      const mediaCall =
        (ts.isIdentifier(callee) &&
          callee.text === "matchMedia" &&
          !declarationFor(callee)) ||
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === "matchMedia" &&
          ts.isIdentifier(callee.expression) &&
          ["window", "globalThis", "self"].includes(callee.expression.text) &&
          !declarationFor(callee.expression));
      if (mediaCall) {
        for (const query of scalarChoices(node.arguments[0])) {
          if (typeof query.value !== "string" || query.responsive === "media")
            continue;
          const location = site(node, "matchMedia");
          if (query.responsive === "unknown") {
            findings.push({
              ...location,
              rule: "unknown-token",
              subject: "media query",
              value: query.value,
              severity: "violation",
              suggestion:
                "Use a media query exported by the Orbit token generator.",
            });
          } else {
            findings.push(
              ...inspectBreakpoint(
                location,
                "media",
                query.value,
                registry,
                false,
              ),
            );
          }
        }
      }
    }
    ts.forEachChild(node, scan);
  }
  scan(file);
  return findings;
}
