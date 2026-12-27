"use client";
import { Sparkles } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { useAssistantPanel } from "./assistant-context";
import { badgeLabel, useNotificationSummary } from "./notification-summary";

// The shell header launcher shows a dot for current or unseen replies.

/** The shortcut as shown to the user on this platform. */
export function shortcutLabel(platform: string) {
  return /mac|iphone|ipad/i.test(platform) ? "⌘K" : "Ctrl+K";
}

export function AssistantLauncher() {
  const assistant = useAssistantPanel();
  // Unread notices across projects (ADR 0023); nothing while that is off.
  const summary = useNotificationSummary(
    assistant?.status?.workspaceId,
    Boolean(assistant?.launcherRef && assistant.enabled),
  );
  if (!assistant?.launcherRef) return null;
  const unread = summary.off ? 0 : (summary.data?.unread ?? 0);
  const de = assistant.locale === "de";
  const working = Boolean(assistant.conversation.activeRunId);
  const dot = assistant.unseen || working;
  const shortcut = shortcutLabel(
    typeof navigator === "undefined" ? "" : navigator.platform,
  );
  const name = de ? "Orbit Assistant öffnen" : "Open Orbit Assistant";
  return (
    <IconButton
      ref={assistant.launcherRef}
      variant="primary"
      className="assistant-bubble"
      aria-controls={assistant.isOpen ? "assistant-panel" : undefined}
      aria-label={`${
        assistant.unseen
          ? `${name} (${de ? "neue Antwort" : "new reply"})`
          : working
            ? `${name} (${de ? "antwortet" : "answering"})`
            : name
      }${unread ? `, ${unread} ${de ? "ungelesene Benachrichtigungen" : "unread notifications"}` : ""}`}
      aria-expanded={assistant.isOpen}
      aria-keyshortcuts="Control+K Meta+K"
      title={`${name} (${shortcut})`}
      onClick={() =>
        assistant.isOpen ? assistant.closePanel() : assistant.openPanel()
      }
    >
      <Sparkles aria-hidden="true" />
      {badgeLabel(unread) && (
        <span className="assistant-bubble-count" aria-hidden="true">
          {badgeLabel(unread)}
        </span>
      )}
      {dot && (
        <span
          className="assistant-bubble-dot"
          data-working={working ? "true" : undefined}
          aria-hidden="true"
        />
      )}
    </IconButton>
  );
}
