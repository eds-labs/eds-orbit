import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const requireWeb = createRequire(
  new URL("../apps/web/postcss.config.mjs", import.meta.url),
);
const requireTailwind = createRequire(
  requireWeb.resolve("@tailwindcss/postcss"),
);
const postcss = requireTailwind("postcss");
const tailwind = requireWeb("@tailwindcss/postcss");
const orbitResponsive = requireWeb("./orbit-responsive.postcss.cjs");
const queries = requireWeb(
  "./src/platform/design-tokens/responsive.generated.cjs",
);

const native = postcss([tailwind({ optimize: false })]);
const responsive = postcss([
  orbitResponsive(queries),
  tailwind({ optimize: false }),
]);

describe("Orbit responsive aliases", () => {
  it("preserves native conditions, declaration order, and plain CSS output", async () => {
    const css = `
.rule { background: color-mix(in srgb, var(--primary) 12%, var(--surface)); }
@media (--orbit-shell-mobile) { .rule { display: block; } }
.rule { display: grid; }
@media (--orbit-erp-drawer-or-print) { .rule { padding: 0; } }
@supports (display: grid) {
  @container (--orbit-studio-form-tablet) { .rule { display: flex; } }
}
@media (prefers-reduced-motion: reduce) { .rule { transition: none; } }
@media print { .rule { display: none; } }`;
    const expected = css
      .replace("(--orbit-shell-mobile)", "(max-width: 760px)")
      .replace("(--orbit-erp-drawer-or-print)", "(max-width: 900px), print")
      .replace(
        "(--orbit-studio-form-tablet)",
        "(min-width: 32rem) and (max-width: 48.999rem)",
      );

    const options = { from: undefined };
    expect((await responsive.process(css, options)).css).toBe(
      (await native.process(expected, options)).css,
    );
  });

  it.each([
    [
      "@media (--orbit-unknown) {}",
      'Unknown Orbit responsive alias "--orbit-unknown" for @media.',
    ],
    [
      "@container (--orbit-shell-mobile) {}",
      'Unknown Orbit responsive alias "--orbit-shell-mobile" for @container.',
    ],
    [
      "@media (--orbit-shell-mobile) and (hover: none) {}",
      "Expected one Orbit responsive alias.",
    ],
  ])("rejects invalid aliases in %s", async (css, error) => {
    await expect(responsive.process(css, { from: undefined })).rejects.toThrow(
      error,
    );
  });
});
