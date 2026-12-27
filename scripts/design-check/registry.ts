import {
  containerQueries,
  mediaQueries,
} from "../../packages/design-system/src/tokens/tokens.source";
import { renderTokenFiles } from "../design-tokens";
import type { Registry } from "./types";

const colorUtilities = [
  "accent",
  "bg",
  "border",
  "border-x",
  "border-y",
  "border-s",
  "border-e",
  "border-t",
  "border-r",
  "border-b",
  "border-l",
  "caret",
  "decoration",
  "divide",
  "fill",
  "from",
  "outline",
  "placeholder",
  "ring",
  "ring-offset",
  "shadow",
  "stroke",
  "text",
  "to",
  "via",
];

const spacingUtilities = [
  "basis",
  "end",
  "gap",
  "gap-x",
  "gap-y",
  "h",
  "inset",
  "inset-x",
  "inset-y",
  "left",
  "m",
  "mb",
  "me",
  "ml",
  "mr",
  "ms",
  "mt",
  "mx",
  "my",
  "max-h",
  "max-w",
  "min-h",
  "min-w",
  "p",
  "pb",
  "pe",
  "pl",
  "pr",
  "ps",
  "pt",
  "px",
  "py",
  "right",
  "scroll-m",
  "scroll-mx",
  "scroll-my",
  "scroll-mb",
  "scroll-me",
  "scroll-ml",
  "scroll-mr",
  "scroll-ms",
  "scroll-mt",
  "scroll-p",
  "scroll-px",
  "scroll-py",
  "scroll-pb",
  "scroll-pe",
  "scroll-pl",
  "scroll-pr",
  "scroll-ps",
  "scroll-pt",
  "size",
  "space-x",
  "space-y",
  "start",
  "top",
  "w",
  "bottom",
];

const utilityNamespaces: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["color", colorUtilities],
  ["spacing", spacingUtilities],
  ["text", ["text"]],
  ["font", ["font"]],
  [
    "radius",
    [
      "rounded",
      "rounded-t",
      "rounded-r",
      "rounded-b",
      "rounded-l",
      "rounded-s",
      "rounded-e",
      "rounded-ss",
      "rounded-se",
      "rounded-es",
      "rounded-ee",
      "rounded-tl",
      "rounded-tr",
      "rounded-bl",
      "rounded-br",
    ],
  ],
  ["shadow", ["shadow"]],
  ["blur", ["blur", "backdrop-blur"]],
  ["ease", ["ease"]],
];

const deprecatedVariables = new Map([
  [
    "--gap-3",
    "Use an appropriate --ods-space-* token after checking the computed gap.",
  ],
  [
    "--space-3",
    "Use an appropriate --ods-space-* token after checking the computed spacing.",
  ],
  [
    "--surface-subtle",
    "Choose an ODS surface role from the generated appearance palette.",
  ],
]);

export async function designRegistry(): Promise<Registry> {
  const files = await renderTokenFiles();
  const appearance = files["appearance.generated.css"] ?? "";
  const foundation = [
    files["foundation.generated.css"],
    files["tailwind.generated.css"],
  ].join("\n");
  const declarations = /^\s*(--[a-z][a-z0-9-]*):/gm;
  const variables = new Set(
    [
      ...appearance.matchAll(declarations),
      ...foundation.matchAll(declarations),
    ].map(([, name]) => name),
  );
  for (const name of [
    "--radius",
    "--control-radius",
    "--page-gutter",
    "--mobile-nav-height",
    "--select-chevron",
  ])
    variables.add(name);

  // The token generator owns the theme namespace and its legacy mappings.
  const utilities = new Set<string>();
  const theme = foundation.slice(foundation.indexOf("@theme inline"));
  for (const [, name] of theme.matchAll(declarations)) {
    if (name.slice(2).includes("--")) continue;
    for (const [namespace, prefixes] of utilityNamespaces) {
      const prefix = `--${namespace}-`;
      if (!name.startsWith(prefix)) continue;
      const suffix = name.slice(prefix.length);
      for (const utility of prefixes) utilities.add(`${utility}-${suffix}`);
    }
  }

  return {
    variables,
    deprecatedVariables,
    utilities,
    deprecatedUtilities: new Map(),
    media: mediaQueries,
    containers: containerQueries,
  };
}
