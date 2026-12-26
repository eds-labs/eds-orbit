import { describe, expect, it } from "vitest";
import { inspectBreakpoint, inspectDeclaration, scanCss } from "./css.ts";

const registry = {
  variables: new Set([
    "--ods-space-8",
    "--ods-color-text",
    "--ods-color-surface",
    "--ods-radius-panel",
    "--ods-font-size-body",
    "--surface",
  ]),
  deprecatedVariables: new Map([["--gap-3", "--ods-space-8"]]),
  utilities: new Set(),
  deprecatedUtilities: new Map(),
  media: { "orbit-shell-mobile": "(max-width: 760px)" },
  containers: { "orbit-studio-form-wide": "(min-width: 49rem)" },
};

const site = {
  path: "apps/web/src/app/globals.css",
  anchor: "test-style",
  line: 12,
  column: 3,
};

describe("Orbit CSS design rules", () => {
  it("uses the authored declaration and its source location", async () => {
    const findings = await scanCss(
      site.path,
      `.card {
        padding: 8px 0;
        width: min(100%, 28rem);
        border-radius: 6px;
        color: light-dark(red, #abc);
        line-height: 1.4;
      }`,
      registry,
    );
    expect(
      findings.map(({ rule, line, column }) => [rule, line, column]),
    ).toEqual([
      ["literal-spacing", 2, 9],
      ["literal-size", 3, 9],
      ["literal-radius", 4, 9],
      ["literal-color", 5, 9],
      ["literal-typography", 6, 9],
    ]);
    expect(findings[0].suggestion).toContain("--ods-space-8");
  });

  it("tolerates fluid and dynamic geometry, escaped data and system values", async () => {
    const findings = await scanCss(
      site.path,
      `.panel {
        padding: 0;
        width: min(90%, 50vw);
        height: var(--detail-height);
        margin: env(safe-area-inset-top, 10px);
        border-radius: 50%;
        max-inline-size: 64ch;
        background-image: url("data:image/svg+xml,%23fff");
        mask: url(#logo);
        color: CanvasText;
        outline-color: currentColor;
        background: color-mix(in srgb, var(--surface) 30%, transparent);
        fill: rgb(from var(--ods-color-text) r g b);
        grid-column: span var(--widget-tablet-width, 6);
        --widget-tablet-width: 3;
      }`,
      registry,
    );
    expect(findings).toEqual([]);
  });

  it("flags unknown and deprecated tokens and literal semantic fallbacks", () => {
    expect(
      inspectDeclaration(
        site,
        "color",
        "var(--ods-unknown, rgb(2, 3, 4))",
        registry,
      ).map(({ rule }) => rule),
    ).toEqual(["unknown-token", "literal-theme-fallback"]);
    expect(
      inspectDeclaration(
        site,
        "padding",
        "var(--gap-3, calc(8px + 1px))",
        registry,
      ).map(({ rule }) => rule),
    ).toEqual(["deprecated-token", "literal-theme-fallback"]);
    expect(
      inspectDeclaration(
        site,
        "padding",
        "var(--scope-gap, 8px)",
        registry,
      ).map(({ rule }) => rule),
    ).toEqual(["literal-spacing"]);
    expect(
      inspectDeclaration(site, "color", "var(--surface)", registry),
    ).toEqual([]);
    expect(
      inspectDeclaration(site, "--ods-color-text", "#eee", registry).map(
        ({ rule }) => rule,
      ),
    ).toContain("token-override");
  });

  it("keeps duplicate declarations visible and fingerprints stable through formatting", async () => {
    const before = `@media (--orbit-shell-mobile) {
      :is(.item,.tile) > [data-kind='card']{padding:8px; padding: 8px}
    }`;
    const after = `@media ( --orbit-shell-mobile ) {
      :is(.item, .tile)>[data-kind = "card"] {
        padding: 8px;
        /* Reformatting leaves both authored declarations available. */
        padding: 8px;
      }
    }`;
    const identify = ({ anchor, rule, subject, value }) =>
      JSON.stringify([anchor, rule, subject, value]);
    const original = (await scanCss(site.path, before, registry)).map(identify);
    const changed = (await scanCss(site.path, after, registry)).map(identify);
    expect(original).toHaveLength(2);
    expect(new Set(original).size).toBe(1);
    expect(changed).toEqual(original);

    const nested = (
      await scanCss(site.path, ".outer .inner { margin: 8px; }", registry)
    ).map(identify);
    const sameElement = (
      await scanCss(site.path, ".outer.inner { margin: 8px; }", registry)
    ).map(identify);
    expect(nested).not.toEqual(sameElement);
  });

  it("hands static CSS @apply candidates to the same utility checker", async () => {
    const seen = [];
    await scanCss(
      site.path,
      `.demo {
        @apply p-[13px] hover:bg-[var(--surface)] [content:'keep words'] !important;
      }`,
      registry,
      (location, candidate, tokens) => {
        expect(location.line).toBe(2);
        expect(tokens).toBe(registry);
        seen.push(candidate);
        return [];
      },
    );
    expect(seen).toEqual([
      "p-[13px]",
      "hover:bg-[var(--surface)]",
      "[content:'keep words']",
    ]);

    const identify = async (value) => {
      const anchors = [];
      await scanCss(
        site.path,
        `.demo { @apply ${value}; }`,
        registry,
        (location) => {
          anchors.push(location.anchor);
          return [];
        },
      );
      return anchors;
    };
    expect((await identify("p-[13px] p-[13px]")).slice(0, 1)).toEqual(
      await identify("p-[13px]"),
    );
  });

  it("distinguishes viewport and container aliases, strict comparisons and print", () => {
    expect(
      inspectBreakpoint(site, "media", "(--orbit-shell-mobile)", registry),
    ).toEqual([]);
    expect(
      inspectBreakpoint(
        site,
        "media",
        "(--orbit-shell-mobile)",
        registry,
        false,
      )[0].rule,
    ).toBe("responsive-breakpoint");
    expect(
      inspectBreakpoint(
        site,
        "container",
        "(--orbit-studio-form-wide)",
        registry,
      ),
    ).toEqual([]);
    expect(
      inspectBreakpoint(
        site,
        "media",
        "(--orbit-studio-form-wide)",
        registry,
      )[0].rule,
    ).toBe("responsive-breakpoint");
    expect(
      inspectBreakpoint(site, "media", "(--orbit-typo)", registry)[0].rule,
    ).toBe("responsive-breakpoint");
    expect(
      inspectBreakpoint(site, "media", "(max-width : 760px)", registry)[0]
        .suggestion,
    ).toContain("orbit-shell-mobile");
    expect(
      inspectBreakpoint(site, "media", "(width < 760px)", registry)[0]
        .suggestion,
    ).not.toContain("orbit-shell-mobile");
    expect(inspectBreakpoint(site, "media", "print", registry)).toEqual([]);
    expect(
      inspectBreakpoint(
        site,
        "media",
        "(prefers-reduced-motion: reduce)",
        registry,
      ),
    ).toEqual([]);
    expect(
      inspectBreakpoint(
        site,
        "container",
        "card style(--width: 4px)",
        registry,
      ),
    ).toEqual([]);
    expect(
      inspectBreakpoint(
        site,
        "container",
        "card (width > calc(2rem + 300px))",
        registry,
      ),
    ).toHaveLength(1);
  });
});
