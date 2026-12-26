import { beforeAll, describe, expect, it } from "vitest";
import { designRegistry } from "./registry.ts";
import { scanTypeScript } from "./typescript.ts";

let registry;
beforeAll(async () => {
  registry = await designRegistry();
});

const path = "apps/web/src/modules/sample/view.tsx";
const scan = (source, name = path) => scanTypeScript(name, source, registry);
const issues = (findings) => findings.map(({ rule, value }) => [rule, value]);

function identities(findings) {
  return findings.map(({ anchor, rule, subject, value }) => ({
    anchor,
    rule,
    subject,
    value,
  }));
}

describe("Orbit TypeScript design checks", () => {
  it("flags arbitrary and default Tailwind scales while preserving approved utilities and structural classes", () => {
    expect(
      issues(
        scan(`
      export const View = () => <div className="flex w-full min-w-0 w-1/2 gap-ods-8 bg-background rounded-lg text-ods-body font-ods-ui text-ellipsis p-3 min-h-11 rounded-sm text-sm bg-blue-500 hover:bg-[#fff] [margin:19px] text-[length:13px] w-(--ods-unknown) p-ods-unknown" />;
    `),
      ),
    ).toEqual([
      ["literal-spacing", "p-3"],
      ["literal-size", "min-h-11"],
      ["literal-radius", "rounded-sm"],
      ["literal-typography", "text-sm"],
      ["literal-color", "bg-blue-500"],
      ["literal-color", "#fff"],
      ["literal-spacing", "19px"],
      ["literal-typography", "13px"],
      ["unknown-token", "--ods-unknown"],
      ["unknown-token", "p-ods-unknown"],
    ]);
  });

  it("binds imported aliases, lexical constants, argv branches, and static segments without deduplicating repeated uses", () => {
    const source = `
      import styles from './sample.module.css';
      import { cn as classes } from '@/lib/utils';
      import clsx from 'clsx';
      const spacing = 'p-6';
      const constants = { frame: 'rounded-md' } as const;
      export const View = ({ active }) => <div className={classes(spacing, spacing, active ? constants.frame : 'gap-9', clsx({ 'm-4': active }), \`grid \${styles.panel} px-7 p-\${active}\`)} />;
      export const Shadow = ({ spacing }) => <span className={spacing} />;
      export const Unknown = (classes) => <span className={classes('p-5')} />;
    `;
    const found = scan(source);
    expect(issues(found)).toEqual([
      ["literal-spacing", "p-6"],
      ["literal-spacing", "p-6"],
      ["literal-radius", "rounded-md"],
      ["literal-spacing", "m-4"],
      ["literal-spacing", "px-7"],
      ["literal-spacing", "gap-9"],
    ]);
    expect(new Set(found.map((finding) => finding.anchor))).toEqual(
      new Set(["View/div.className"]),
    );
  });

  it("keeps stable identities across comments, formatting and quote styles", () => {
    const before = scan(
      `function View() { return <div className="p-3 text-sm" style={{ padding: 18 }} />; }`,
    );
    const after = scan(`
      function View () {
        return <div /* comment */ className={ 'p-3  text-sm' }
          style={{ padding : 18, }} />;
      }
    `);
    expect(identities(after)).toEqual(identities(before));
    expect(after[0].line).not.toBe(before[0].line);
  });

  it("checks inline declarations, type assertions and local spreads but leaves runtime geometry intact", () => {
    const source = `
      import { cssTokens as token } from '@/platform/design-tokens/tokens.generated';
      const object = { form: { color: token['color-text'], margin: 20 } };
      const fontSize = 13;
      export const View = ({ layout, state }) => (
        <section style={{ ...object.form, ...layout.customProperties, fontSize, borderRadius: state ? '9px' : '5px', padding: 'var(--ods-space-8)', width: layout.width, height: \`\${layout.height}%\`, transform: layout.transform } as React.CSSProperties} />
      );
    `;
    expect(issues(scan(source))).toEqual([
      ["literal-spacing", "20px"],
      ["literal-typography", "13px"],
      ["literal-radius", "9px"],
      ["literal-radius", "5px"],
    ]);
  });

  it("distinguishes viewport and container queries and tailwind's exclusive max variant", () => {
    const source = `
      import { mediaQueries as media, containerQueries } from '@/platform/design-tokens/tokens.generated';
      const raw = '(max-width: 760px)';
      const saved = () => matchMedia(raw);
      const known = () => window.matchMedia(media['orbit-shell-mobile']);
      const wrong = () => window.matchMedia(containerQueries['orbit-studio-form-medium']);
      const unknown = () => window.matchMedia(media['orbit-shell-missing']);
      const cssOnly = () => window.matchMedia('(--orbit-shell-mobile)');
      export const View = () => <div className="orbit-shell-mobile:flex orbit-studio-form-wide:grid max-[760px]:block @max-[32rem]:hidden [@media_(min-width:801px)]:block sm:grid orbit-shell-missing:flex" />;
    `;
    const findings = scan(source);
    expect(findings.map(({ rule, subject }) => [rule, subject])).toEqual([
      ["responsive-breakpoint", "media"],
      ["responsive-breakpoint", "media"],
      ["unknown-token", "media query"],
      ["responsive-breakpoint", "media"],
      ["responsive-breakpoint", "media"],
      ["responsive-breakpoint", "container"],
      ["responsive-breakpoint", "media"],
      ["responsive-breakpoint", "media"],
      ["unknown-token", "Tailwind responsive variant"],
    ]);
    expect(findings[0].suggestion).toContain("orbit-shell-mobile");
    expect(findings[4].value).toMatch(/width\s*<\s*760px/);
    expect(findings[4].suggestion).not.toContain("orbit-shell-mobile");
    expect(
      scan(
        "const isDark = window.matchMedia('(prefers-color-scheme: dark)');",
        "apps/web/src/theme.ts",
      ),
    ).toEqual([]);
  });

  it("flags exact button and heading copies while allowing native summaries, upload labels and shared components", () => {
    expect(
      scan(`
      import Go from 'next/link';
      import { cn } from '@/lib/utils';
      const base = 'button';
      export const View = ({ mode }) => <>
        <a className="button button-primary" />
        <Go className={cn(base, mode && 'button-outline')} />
        <button className="button button-ghost" />
        <button className={mode ? 'button' : 'button-outline'} />
        <button className={cn({ 'button': mode, 'button-outline': !mode })} />
        <label className="button button-primary" />
        <summary className="button button-ghost" />
        <Button className="button button-outline" />
        <div className="page-head"><div><h1>Title</h1></div></div>
        <div className="page-head"><span>Caption</span></div>
        <PageHead title="Title" />
      </>;
    `).map(({ rule, subject }) => [rule, subject]),
    ).toEqual([
      ["standard-component-copy", "Button"],
      ["standard-component-copy", "Button"],
      ["standard-component-copy", "Button"],
      ["standard-component-copy", "PageHead"],
    ]);
  });

  it("reports exact textarea, switch and badge copies while leaving native controls and local styles available", () => {
    const source = `
      import { cn } from '@/lib/utils';
      import styles from './sample.module.css';
      const fixedType = 'checkbox';
      export const View = ({ compact }) => <>
        <textarea className={cn("input", "textarea", compact && styles.compact)} />
        <input type={fixedType} className="switch" />
        <span className="badge badge-success">Ready</span>
        <textarea className="input" />
        <textarea className={compact ? "input" : "textarea"} />
        <input type="checkbox" className={styles.switch} />
        <input type="button" className="switch" />
        <select className="input" />
        <span className="badge">Chip</span>
        <Badge className="badge badge-success">Ready</Badge>
        <details data-disclosure-style="custom"><summary>More</summary></details>
        <div style={{ inlineSize: layout.columnWidth }}>Preview</div>
      </>;
    `;
    expect(
      scan(source).map(({ rule, subject, value }) => [rule, subject, value]),
    ).toEqual([
      ["standard-component-copy", "Textarea", "input + textarea"],
      ["standard-component-copy", "Switch", "checkbox + switch"],
      ["standard-component-copy", "Badge", "badge + badge-success"],
    ]);
    expect(scan(source, "apps/web/src/components/ui/primitives.tsx")).toEqual(
      [],
    );
  });
});
