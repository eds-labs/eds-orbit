import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MasterDetailWorkspace } from "./master-detail-workspace";
import {
  defaultPanePreference,
  isWorkspaceTabId,
  maximumQuickHeight,
  minimumQuickHeight,
  parsePanePreference,
  workspacePreferenceKey,
} from "./workspace-preferences";

const scope = {
  userId: "user-1",
  workspaceId: "workspace-1",
  projectId: "project-1",
  viewKey: "inventory.article.quick",
};

describe("workspace presentation preferences", () => {
  it("isolates pane, tab and context preferences by user, workspace, project and view", () => {
    const baseline = workspacePreferenceKey("pane", scope);
    expect(baseline).toMatch(/^orbit\.workspace\.pane\.v1\./);
    expect(workspacePreferenceKey("tab", scope)).not.toBe(baseline);
    expect(workspacePreferenceKey("context", scope)).toMatch(/^orbit\.workspace\.context\.v1\./);
    expect(workspacePreferenceKey("context", { ...scope, projectId: "another" }))
      .not.toBe(workspacePreferenceKey("context", scope));
    for (const field of Object.keys(scope) as (keyof typeof scope)[]) {
      expect(workspacePreferenceKey("pane", { ...scope, [field]: "another" })).not.toBe(baseline);
      expect(workspacePreferenceKey("pane", { ...scope, [field]: "" })).toBeNull();
    }
    expect(workspacePreferenceKey("pane", null)).toBeNull();
    expect(workspacePreferenceKey("pane", { ...scope, projectId: "x.y", viewKey: "z" })).not.toBe(
      workspacePreferenceKey("pane", { ...scope, projectId: "x", viewKey: "y.z" }),
    );
  });

  it("parses only recognized pane settings and bounds persisted heights", () => {
    expect(parsePanePreference('{"height":302.7,"collapsed":true,"draft":"ignored"}')).toEqual({
      height: 303,
      collapsed: true,
    });
    expect(parsePanePreference('{"height":6000,"collapsed":false}').height).toBe(maximumQuickHeight);
    expect(parsePanePreference('{"height":0,"collapsed":false}').height).toBe(minimumQuickHeight);
    const compactFallback = { height: 400, collapsed: false };
    expect(parsePanePreference('{"height":240,"collapsed":true}', compactFallback))
      .toEqual({ height: 240, collapsed: true });
    for (const invalid of [null, "<invalid>", "[]", '{"height":"330","collapsed":true}', '{"height":300,"collapsed":"true"}']) {
      expect(parsePanePreference(invalid)).toEqual(defaultPanePreference);
      expect(parsePanePreference(invalid, compactFallback)).toEqual(compactFallback);
    }
  });

  it("accepts stable registry and layout IDs in tab preferences", () => {
    expect(isWorkspaceTabId("article.overview:15")).toBe(true);
    expect(isWorkspaceTabId("9bef5776-b4b2-43de-ac48-c817033dbcc2")).toBe(true);
    expect(isWorkspaceTabId("overview content")).toBe(false);
    expect(isWorkspaceTabId("<overview>")).toBe(false);
    expect(isWorkspaceTabId("a".repeat(129))).toBe(false);
  });
});

describe("MasterDetailWorkspace", () => {
  function render(detailActive: boolean) {
    return renderToStaticMarkup(
      <MasterDetailWorkspace
        scope={scope}
        locale="en"
        masterLabel="Article list"
        detailLabel="Article quick details"
        master={<button type="button">Example article</button>}
        detail={<input aria-label="Description" />}
        detailActive={detailActive}
      />,
    );
  }

  it("renders a named keyboard-focusable separator wired to the detail body", () => {
    const html = render(true);
    expect(html).toContain('data-mode="split"');
    expect(html).toContain('role="region" aria-label="Article list" tabindex="0"');
    expect(html).toContain('aria-label="Resize quick details" aria-orientation="horizontal" aria-valuenow="330"');
    expect(html).toContain('aria-label="Collapse quick details"');
    expect(html).toContain('aria-label="Maximize quick details"');
    const bodyId = /role="separator" aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(bodyId).toBeTruthy();
    expect(html).toContain(`id="${bodyId}"`);
  });

  it("keeps the master and the empty-state slot usable without a selection", () => {
    const html = render(false);
    expect(html).toContain('data-mode="stacked"');
    expect(html).toContain("Example article");
    expect(html).toContain('aria-label="Description"');
    expect(html).not.toContain('role="separator"');
    expect(html).not.toContain("Maximize quick details");
  });
});
