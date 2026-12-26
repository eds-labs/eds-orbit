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
    for (const props of [
      { disabled: true },
      { "aria-disabled": true },
    ] as const) {
      const markup = renderToStaticMarkup(
        <Button asChild variant="secondary" {...props}>
          <a
            href="/export"
            target="_blank"
            aria-describedby="reason"
            tabIndex={0}
          >
            Export
          </a>
        </Button>,
      );
      expect(markup).toContain('<span role="link" aria-disabled="true"');
      expect(markup).toContain('aria-describedby="reason"');
      expect(markup).toContain(">Export</span>");
      expect(markup).not.toMatch(/<a\b|href=|target=|tabindex=/i);
    }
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
