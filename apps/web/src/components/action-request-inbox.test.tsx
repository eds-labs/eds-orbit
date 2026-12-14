import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { ApprovalContext, approvalTitle, OperationFields } from "@/platform/shell/approval-presentation";
import {
  channelLabel,
  decisionErrorText,
  mcpClientHost,
  RequestBoundary,
  RequestedViaMcp,
} from "./action-request-inbox";

describe("channel label in a decision", () => {
  it("names the channel and its network", () => {
    expect(
      channelLabel({
        channel: "cmufswv",
        channelName: "uLiquid",
        channelPlatform: "x",
      }),
    ).toBe("uLiquid (X)");
    expect(
      channelLabel({
        channel: "cmu9g",
        channelName: "uLiquid Desk",
        channelPlatform: "telegram",
      }),
    ).toBe("uLiquid Desk (Telegram)");
  });

  it("falls back to the ID when the channel is no longer assigned", () => {
    expect(channelLabel({ channel: "cmufswv", channelName: null })).toBe(
      "cmufswv",
    );
  });
});

describe("MCP origin of a decision (WP-M4)", () => {
  const mcp = (clientId: string) => ({
    kind: "mcp",
    userId: "u",
    clientId,
  });

  it("names the host of the client id", () => {
    expect(mcpClientHost(mcp("https://claude.ai/oauth/metadata.json"))).toBe(
      "claude.ai",
    );
  });

  it("falls back to the raw id when it is not a URL and shows nothing for other requesters", () => {
    expect(mcpClientHost(mcp("legacy-client"))).toBe("legacy-client");
    expect(mcpClientHost({ kind: "user", userId: "u" })).toBeNull();
    expect(mcpClientHost({ kind: "agent", userId: "u" })).toBeNull();
    expect(mcpClientHost({ kind: "mcp", userId: "u" })).toBeNull();
  });

  it("renders the label as text only, in both languages", () => {
    const requester = mcp("https://client.example/<script>alert(1)</script>");
    expect(
      renderToStaticMarkup(
        <RequestedViaMcp requestedBy={requester} de={false} />,
      ),
    ).toContain("via MCP client client.example");
    expect(
      renderToStaticMarkup(<RequestedViaMcp requestedBy={requester} de />),
    ).toContain("über MCP-Client client.example");
    expect(
      renderToStaticMarkup(
        <RequestedViaMcp requestedBy={mcp("javascript:alert(1)")} de={false} />,
      ),
    ).not.toContain("<script");
    expect(
      renderToStaticMarkup(
        <RequestedViaMcp requestedBy={{ kind: "user", userId: "u" }} de />,
      ),
    ).toBe("");
  });
});

describe("decision error text (WP-M4)", () => {
  it("explains MCP_GRANT_ENDED in both languages instead of the raw code", () => {
    const ended = new ApiError("MCP_GRANT_ENDED", 409);
    const en = decisionErrorText(ended, false);
    const de = decisionErrorText(ended, true);
    expect(en).toContain("may no longer propose");
    expect(en).toContain("reject");
    expect(de).toContain("darf nicht mehr vorschlagen");
    for (const text of [en, de]) {
      expect(text).not.toContain("MCP_GRANT_ENDED");
      expect(text).not.toContain("MCP GRANT ENDED");
    }
  });

  it("keeps the message of other errors and falls back for non-errors", () => {
    expect(
      decisionErrorText(new ApiError("ACTION_REQUEST_STALE", 409), false),
    ).toBe("ACTION REQUEST STALE");
    expect(decisionErrorText("nope", false)).toBe("Decision failed");
    expect(decisionErrorText(undefined, true)).toBe(
      "Entscheidung fehlgeschlagen",
    );
  });
});

describe("agent decisions", () => {
  const lifecycle = "platform.mcp.agent_lifecycle_propose";
  const run = "platform.mcp.agent_run_propose";

  it("names the exact action in both languages", () => {
    expect(approvalTitle(lifecycle, true, { action: "activate" })).toBe("Agenten aktivieren");
    expect(approvalTitle(run, false, { action: "retry" })).toBe("Retry agent run");
  });

  it("shows the named agent, version, triggers, and ceiling as readable fields", () => {
    const html = renderToStaticMarkup(
      <OperationFields
        de
        actionType={lifecycle}
        projectId="project-id"
        operation={{
          action: "activate",
          agentId: "internal-agent-id",
          agentName: "Redaktion & SEO",
          version: 3,
          draftHash: "bound-draft-hash",
          ceilingMicros: 1_000_000,
          triggers: [{ kind: "schedule", rhythm: "daily", times: ["09:00"] }],
        }}
      />,
    );
    expect(html).toContain("Redaktion &amp; SEO");
    expect(html).toContain('/p/project-id/agents/internal-agent-id?tab=configuration');
    expect(html).toContain("<dt>Konfigurationsstand</dt><dd>3</dd>");
    expect(html).toContain("Kostenobergrenze");
    expect(html).toContain("Täglich 09:00");
    expect(html).not.toContain("bound-draft-hash");
  });

  it("explains cooperative cancellation as an internal operation even with a paid run type", () => {
    const html = renderToStaticMarkup(
      <ApprovalContext
        de={false}
        operation={{ action: "cancel" }}
        item={{
          id: "request",
          version: 1,
          actionType: run,
          packageHash: "bound-payload",
          costCeilingMicros: 0,
          expiresAt: "2099-01-01T00:00:00Z",
          requestedBy: { kind: "mcp", userId: "user" },
          presentation: { module: "platform", effect: "paid", internal: true, mandatable: false },
        }}
      />,
    );
    expect(html).toContain("Inside Orbit");
    expect(html).toContain("Work already performed remains.");
    expect(html).not.toContain("Paid AI");
  });
});

describe("a failing request renderer", () => {
  it("shows a notice without decision buttons instead of breaking the page", () => {
    expect(RequestBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const boundary = new RequestBoundary({ de: true, actionType: "work.mcp.work_pm_propose_plan", children: null });
    boundary.state = { failed: true };
    const html = renderToStaticMarkup(<>{boundary.render()}</>);
    expect(html).toContain("work.mcp.work_pm_propose_plan");
    expect(html).toContain("kann hier nicht angezeigt werden");
    expect(html).not.toContain("<button");
    boundary.state = { failed: false };
    expect(renderToStaticMarkup(<>{new RequestBoundary({ de: false, actionType: "x", children: <p>ok</p> }).render()}</>)).toBe("<p>ok</p>");
  });
});

describe("keyword research approval", () => {
  it("explains how to replace a stale research selection", () => {
    const stale = new ApiError("SEO_KEYWORD_RESEARCH_SELECTION_STALE", 409);
    expect(decisionErrorText(stale, true)).toContain("verfügbaren Ergebnissen");
    expect(decisionErrorText(stale, false)).toContain("retained results");
  });

  it("explains an outdated quote in both languages", () => {
    const changed = new ApiError("SEO_APPROVAL_SOURCE_CHANGED", 409);
    expect(decisionErrorText(changed, true)).toContain("Erstelle eine neue Anfrage");
    expect(decisionErrorText(changed, false)).toContain("Create a new request");
  });

  it("shows a sub-cent cost ceiling and the external provider effect", () => {
    const actionType = "seo.mcp.seo_keyword_research_propose";
    const html = renderToStaticMarkup(
      <>
        <ApprovalContext
          de
          item={{
            id: "request",
            version: 1,
            actionType,
            packageHash: "bound-payload",
            costCeilingMicros: 2_500,
            expiresAt: "2099-01-01T00:00:00Z",
            requestedBy: { kind: "mcp", userId: "owner" },
            presentation: { module: "seo", effect: "external", internal: false, mandatable: false },
          }}
        />
        <OperationFields de actionType={actionType}
          operation={{ provider: "dataforseo", keywords: ["synthetic term"], country: "DE", pricingVersion: "current" }}
        />
      </>,
    );
    expect(html).toContain("Kostenpflichtige Anbieteranfrage");
    expect(html).toContain("0,0025");
    expect(html).toContain("Anbieter");
    expect(html).toContain("Preisstand");
    expect(html).toContain("synthetic term");
  });
});

describe("competitive SEO approval details", () => {
  it("explains standing rank tracking independently of a one-time request", () => {
    const actionType = "seo.mcp.seo_competitive_track_save_propose";
    const operation = {
      provider: "dataforseo",
      keyword: "example calendar",
      country: "DE",
      language: "de",
      engine: "google",
      device: "mobile",
      location: 1003854,
      depth: 20,
      intervalHours: 48,
      maxCostMicros: 3120,
      competitors: ["example.org"],
      trackingId: "tracking-1",
    };
    const html = renderToStaticMarkup(
      <>
        <ApprovalContext
          de
          operation={operation}
          item={{
            id: "request",
            version: 1,
            actionType,
            packageHash: "bound-payload",
            costCeilingMicros: 3120,
            expiresAt: "2099-01-01T00:00:00Z",
            requestedBy: { kind: "mcp", userId: "owner" },
            presentation: {
              module: "seo",
              effect: "external",
              internal: false,
              mandatable: false,
            },
          }}
        />
        <OperationFields de actionType={actionType} operation={operation} />
      </>,
    );
    expect(html).toContain("wiederkehrende Messungen");
    expect(html).toContain("0,00312");
    expect(html).toContain("je Messung");
    expect(html).toContain("Intervall in Stunden");
    expect(html).toContain("48");
    expect(html).toContain("1003854");
    expect(html).toContain("example.org");
  });
});
