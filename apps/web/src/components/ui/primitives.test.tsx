import { DateField } from "./date-field";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Button,
  Checkbox,
  ErrorState,
  FieldError,
  IconButton,
  Modal,
  Radio,
  Select,
  Switch,
  Tooltip,
} from "./primitives";

describe("ODS primitives", () => {
  it("preserves the button aliases and link semantics", () => {
    const primary = renderToStaticMarkup(
      <Button variant="primary">Open</Button>,
    );
    const legacy = renderToStaticMarkup(
      <Button variant="default">Open</Button>,
    );
    expect(primary).toBe(legacy);
    const secondary = renderToStaticMarkup(
      <Button variant="secondary" asChild>
        <a href="/manage">Manage</a>
      </Button>,
    );
    expect(secondary).toMatch(/^<a\b/);
    expect(secondary).toContain('href="/manage"');
    expect(secondary).toContain('class="button button-outline"');
    expect(secondary).not.toContain('type="button"');
  });

  it("renders disabled links as named placeholders without a navigation target", () => {
    for (const [disabled, outerAria, linkAria] of [
      [true, false, false],
      [undefined, true, false],
      [false, "true", false],
      [false, false, true],
      [undefined, undefined, "true"],
      [true, true, true],
    ] as const) {
      const markup = renderToStaticMarkup(
        <Button
          asChild
          variant="secondary"
          disabled={disabled}
          aria-disabled={outerAria}
        >
          <a
            href="/export"
            target="_blank"
            aria-disabled={linkAria}
            aria-label="Export record"
            aria-describedby="reason"
            aria-description="Report required"
            tabIndex={0}
          >
            Export
          </a>
        </Button>,
      );
      expect(markup).toContain('<span role="link" aria-disabled="true"');
      expect(markup).toContain('aria-label="Export record"');
      expect(markup).toContain('aria-describedby="reason"');
      expect(markup).toContain('aria-description="Report required"');
      expect(markup).toContain('class="button button-outline"');
      expect(markup).toContain(">Export</span>");
      expect(markup).not.toMatch(/<a\b|href=|target=|tabindex=/i);
    }

    const enabled = renderToStaticMarkup(
      <Button asChild disabled={false} aria-disabled="false">
        <a href="/export" aria-disabled={false}>
          Export
        </a>
      </Button>,
    );
    expect(enabled).toMatch(/^<a\b/);
    expect(enabled).toContain('href="/export"');
  });

  it("distinguishes focusable aria-disabled buttons from native disabled buttons", () => {
    const focusable = renderToStaticMarkup(
      <Button
        type="submit"
        aria-disabled="true"
        aria-label="Save record"
        aria-describedby="reason"
      >
        Save
      </Button>,
    );
    expect(focusable).toContain('aria-disabled="true"');
    expect(focusable).toContain('aria-label="Save record"');
    expect(focusable).toContain('aria-describedby="reason"');
    expect(focusable).not.toMatch(/\sdisabled=|\stabindex=/i);

    const native = renderToStaticMarkup(
      <Button disabled aria-disabled={false}>
        Save
      </Button>,
    );
    expect(native).toContain(' disabled=""');
    expect(native).not.toContain('aria-disabled="false"');
  });

  it("blocks native loading actions and retains their accessible names", () => {
    const saving = renderToStaticMarkup(
      <Button type="submit" loading>
        Save
      </Button>,
    );
    expect(saving).toContain('type="submit"');
    expect(saving).toContain('disabled=""');
    expect(saving).toContain('aria-busy="true"');
    expect(saving).toContain('aria-hidden="true"');
    expect(saving).toContain(">Save</button>");

    const icon = renderToStaticMarkup(
      <IconButton aria-label="Close">×</IconButton>,
    );
    expect(icon).toContain('type="button"');
    expect(icon).toContain('aria-label="Close"');
  });

  it("describes a native date in the Orbit language while keeping its ISO value", () => {
    for (const [locale, languageTag, date] of [
      ["de", "de-DE", "16.03.2026"],
      ["en", "en-US", "Mar 16, 2026"],
    ] as const) {
      const html = renderToStaticMarkup(
        <DateField
          label="Date"
          locale={locale}
          id="date"
          name="day"
          value="2026-03-16"
          aria-describedby="validation"
          min="2026-03-01"
          required
          readOnly
        />,
      );
      expect(html).toContain('<label for="date"');
      expect(html).toContain('type="date"');
      expect(html).toContain(`lang="${languageTag}"`);
      expect(html).toContain('name="day"');
      expect(html).toContain('value="2026-03-16"');
      expect(html).toContain('min="2026-03-01"');
      expect(html).toContain('required=""');
      expect(html).toMatch(/readonly=""/i);
      const readoutId = /aria-describedby="validation ([^"]+)"/.exec(html)?.[1];
      expect(readoutId).toBeTruthy();
      expect(html).toContain(`id="${readoutId}"`);
      expect(html).toContain(date);
    }
  });

  it("describes the initial ISO date of an uncontrolled field", () => {
    const html = renderToStaticMarkup(
      <DateField
        label="Expiry date"
        locale="de"
        id="expiry"
        name="expiresOn"
        form="receipt"
        defaultValue="2026-03-16"
        aria-describedby="validation"
      />,
    );

    expect(html).toContain('form="receipt"');
    expect(html).toContain('name="expiresOn"');
    expect(html).toContain('value="2026-03-16"');
    expect(html).toMatch(/aria-describedby="validation [^"]+"/);
    expect(html).toContain("Datum in Orbit: 16.03.2026");
  });

  it("renders native controls with their form names, values, and state", () => {
    const options = renderToStaticMarkup(
      <form>
        <Select name="state" defaultValue="open" density="compact">
          <option value="open">Open</option>
          <option value="closed">Closed</option>
        </Select>
        <Checkbox name="owned" value="yes" defaultChecked />
        <Radio name="period" required value="weekly" />
        <Switch name="reminders" defaultChecked disabled />
        <FieldError id="field-error">Enter a value</FieldError>
      </form>,
    );
    expect(options).toContain(
      'name="state" data-slot="select" data-density="compact"',
    );
    expect(options).toContain('value="open" selected=""');
    const [checkbox, radio, toggle] = options.match(/<input[^>]+>/g) ?? [];
    expect(checkbox).toContain('type="checkbox"');
    expect(checkbox).toContain('name="owned"');
    expect(checkbox).toContain('checked=""');
    expect(checkbox).toContain('value="yes"');
    expect(radio).toContain('type="radio"');
    expect(radio).toContain('name="period"');
    expect(radio).toContain('required=""');
    expect(toggle).toContain('type="checkbox"');
    expect(toggle).toContain('role="switch"');
    expect(toggle).toContain('disabled=""');
    expect(options).toContain('id="field-error" class="field-error"');
  });

  it("provides dialog and tooltip descriptions without replacing names", () => {
    const dialog = renderToStaticMarkup(
      <Modal title="Archive" description="Keep the history." onClose={() => {}}>
        Continue?
      </Modal>,
    );
    const descriptionId = /aria-describedby="([^"]+)"/.exec(dialog)?.[1];
    expect(descriptionId).toBeTruthy();
    expect(dialog).toContain(`<p id="${descriptionId}">Keep the history.</p>`);
    expect(dialog).toContain('aria-label="Close dialog"');

    const tooltip = renderToStaticMarkup(
      <Tooltip content="Help text">
        <IconButton aria-label="Help" aria-describedby="related">
          ?
        </IconButton>
      </Tooltip>,
    );
    const tooltipId = /aria-describedby="related ([^"]+)"/.exec(tooltip)?.[1];
    expect(tooltipId).toBeTruthy();
    expect(tooltip).toContain(`id="${tooltipId}" role="tooltip"`);
  });

  it("shows a retry only when the error is recoverable by the caller", () => {
    const error = renderToStaticMarkup(<ErrorState title="Could not load" />);
    const recoverable = renderToStaticMarkup(
      <ErrorState
        title="Could not load"
        retry={() => {}}
        retryLabel="Reload"
      />,
    );
    expect(error).toContain('role="alert"');
    expect(error).not.toContain("<button");
    expect(recoverable).toMatch(
      /<button[^>]+type="button"[^>]*>Reload<\/button>/,
    );
  });
});
