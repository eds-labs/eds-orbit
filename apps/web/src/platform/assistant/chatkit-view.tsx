"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Script from "next/script";
import { ChatKit, useChatKit } from "@openai/chatkit-react";
import { Button, Alert, Modal } from "@/components/ui/primitives";
import { Square, VolumeX } from "lucide-react";
import type { ChatKitViewProps } from "./chatkit-host";
import { chatKitRequestLedger } from "./chatkit-transport";
import {
  ConversationViewLegacy,
  MessageView,
  statusLabel,
} from "./conversation-view";
import { useAssistantPanel } from "./assistant-context";
import { useAssistantVoice, useAutoRead, speechPlayer } from "./voice";
import { chatErrorOf, chatErrorText } from "@/components/chat-errors";

function useChatKitAppearance() {
  const [scheme, setScheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const value = document.documentElement.dataset.appearance;
      setScheme(
        value === "dark" || (value !== "light" && media.matches)
          ? "dark"
          : "light",
      );
    };
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance"],
    });
    media.addEventListener("change", update);
    update();
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, []);
  return scheme;
}
type Review = {
  messageId?: string;
  proposalId?: string;
  section?: string;
  resourceId?: string;
  index?: number;
};
export function ChatKitConversation(props: ChatKitViewProps) {
  const { conversation, de } = props;
  const assistant = useAssistantPanel();
  const voice = useAssistantVoice(props.personal ? assistant : null);
  useAutoRead(
    conversation,
    Boolean(voice?.textToSpeech.ready && voice.settings.autoRead),
    voice?.workspaceId,
  );
  const current = useRef(props);
  current.current = props;
  const [error, setError] = useState("");
  const messageLengthError = chatErrorText("CHAT_MESSAGE_TOO_LONG", de);
  const connectionError =
    conversation.error === messageLengthError ? "" : error;
  const [connectionRevision, reconnect] = useState(0);
  useEffect(() => {
    const online = () => reconnect((value) => value + 1);
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);
  const [ready, setReady] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const resuming = useRef(false);
  const [requests] = useState(chatKitRequestLedger);
  const [activeResponse, setActiveResponse] = useState(false);
  const scheme = useChatKitAppearance();
  const endpoint = `/api/projects/${encodeURIComponent(conversation.projectId)}/chatkit`;
  const fetchApi = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const p = current.current;
      // ChatKit runs in an external frame, but API requests execute here with
      // the existing same-origin cookie and Origin/CSRF checks.
      const request = new Request(input, init);
      const raw = await request.text();
      const operation = JSON.parse(raw) as {
        type: string;
        params?: { input?: { content?: Array<{ text?: string }> } };
      };
      const sendingMessage =
        operation.type === "threads.create" ||
        operation.type === "threads.add_user_message";
      if (
        p.blocked &&
        (sendingMessage || operation.type === "input.transcribe")
      )
        throw new Error("BUDGET_NOT_APPROVED");
      if (
        sendingMessage &&
        p.conversation.error === chatErrorText("CHAT_MESSAGE_TOO_LONG", p.de)
      ) {
        setError("");
        p.conversation.setError("");
      }
      const extras = p.conversation.sendExtras();
      const body = requests.prepare(raw, {
        locale: p.de ? "de" : "en",
        requestId: crypto.randomUUID(),
        ...extras,
      });
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body,
        signal: request.signal,
      });
      // Only a definitive HTTP response acknowledges this attempt. A network
      // failure retains the request ID if the SDK retries the same envelope.
      if (response.ok || response.status < 500) requests.acknowledge(raw);
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        const code = failure?.error?.code || "REQUEST_FAILED";
        p.conversation.setError(chatErrorText(code, p.de, p.personal));
        throw new Error(code);
      }
      if (sendingMessage) p.conversation.refresh();
      return response;
    },
    [endpoint, requests],
  );
  const [initialThread] = useState(conversation.conversationId || null);
  const kit = useChatKit({
    api: { url: endpoint, domainKey: props.domainKey, fetch: fetchApi },
    initialThread,
    frameTitle: props.label,
    locale: de ? "de-DE" : "en",
    theme: {
      colorScheme: scheme,
      color: {
        accent: {
          primary: scheme === "dark" ? "#89bdff" : "#0969ff",
          level: 2,
        },
        grayscale: { hue: 218, tint: 3 },
      },
      typography: { fontFamily: "Inter, system-ui, sans-serif", baseSize: 16 },
      radius: "soft",
      density: "normal",
    },
    header: { enabled: false },
    history: { enabled: false },
    threadItemActions: { feedback: false, retry: false },
    thread: { autoScroll: true },
    startScreen: { greeting: props.emptyTitle },
    composer: {
      placeholder: props.placeholder,
      attachments: { enabled: false },
      dictation: {
        enabled: Boolean(
          props.personal && voice?.speechToText.ready && !props.blocked,
        ),
      },
    },
    widgets: {
      onAction: async (action) => {
        const p = current.current;
        if (action.type === "orbit.review") {
          setReview(action.payload || {});
          return;
        }
        if (
          action.type === "orbit.speak" &&
          voice?.textToSpeech.ready &&
          typeof action.payload?.messageId === "string"
        ) {
          const message = p.conversation.detail.data?.messages.find(
            (m) => m.id === action.payload?.messageId && m.role === "assistant",
          );
          if (message) await speechPlayer.play(message.id, voice.workspaceId);
        }
      },
    },
    onReady: () => {
      setReady(true);
      if (
        props.personal &&
        assistant?.isOpen &&
        (document.activeElement === document.body ||
          document
            .getElementById("assistant-panel")
            ?.contains(document.activeElement))
      )
        void methods.current.focusComposer();
    },
    onError: ({ error: cause }) => {
      setError(chatErrorOf(cause, de, props.personal));
    },
    onThreadChange: ({ threadId }) => {
      thread.current = threadId || "";
      if (threadId !== (current.current.conversation.conversationId || null))
        current.current.conversation.open(threadId || "");
      current.current.conversation.refresh();
    },
    onResponseStart: () => {
      setActiveResponse(true);
      setError("");
    },
    onResponseEnd: () => {
      setActiveResponse(false);
      current.current.conversation.refresh();
    },
  });
  const methods = useRef(kit);
  methods.current = kit;
  const thread = useRef(conversation.conversationId);
  useEffect(() => {
    if (!ready || thread.current === conversation.conversationId) return;
    thread.current = conversation.conversationId;
    void methods.current.setThreadId(conversation.conversationId || null);
    setReview(null);
  }, [ready, conversation.conversationId]);
  // External drafts (home/templates) are one-shot updates, never overwritten by
  // normal rerenders. The mounted iframe owns edits made inside its composer.
  useEffect(() => {
    if (!ready || !props.input) return;
    void methods.current.setComposerValue({ text: props.input });
    props.setInput("");
  }, [ready, props.input, props.setInput]);
  useEffect(() => {
    if (
      !ready ||
      activeResponse ||
      resuming.current ||
      !conversation.activeRunId
    )
      return;
    const timer = setTimeout(() => {
      resuming.current = true;
      void methods.current
        .fetchUpdates()
        .then(() =>
          methods.current.sendCustomAction({
            type: "orbit.resume",
            payload: {},
          }),
        )
        .catch(() =>
          setError(
            de
              ? "Verbindung unterbrochen. Verlauf erneut laden."
              : "Connection interrupted. Reload the conversation.",
          ),
        )
        .finally(() => {
          resuming.current = false;
        });
    }, 500);
    return () => clearTimeout(timer);
  }, [ready, activeResponse, conversation.activeRunId, connectionRevision, de]);
  // A review can decide an action without a model turn. Do not start an
  // initial background refresh: its old response can race a new SDK send.
  useEffect(() => {
    if (ready && review && !activeResponse && conversation.conversationId)
      void methods.current.fetchUpdates();
  }, [ready, activeResponse, review, conversation.detail.data]);
  const latestRun = conversation.stream ?? conversation.detail.data?.runs[0];
  const failedRun =
    latestRun && ["failed", "blocked", "canceled"].includes(latestRun.status)
      ? latestRun
      : null;
  const message = review?.messageId
    ? conversation.detail.data?.messages.find((m) => m.id === review.messageId)
    : undefined;
  const proposal = review?.proposalId
    ? conversation.detail.data?.proposals.find(
        (p) => p.id === review.proposalId,
      )
    : undefined;
  const Section = review?.section
    ? props.widgetSections?.[review.section]
    : undefined;
  return (
    <section className="orbit-chatkit-view" aria-label={props.label}>
      <Script
        src="https://cdn.platform.openai.com/deployments/chatkit/chatkit.js"
        strategy="afterInteractive"
        onError={() =>
          setError(
            de
              ? "Chat konnte nicht geladen werden."
              : "Chat could not be loaded.",
          )
        }
      />
      <ChatKit control={kit.control} className="orbit-chatkit-frame" />
      {props.notice}
      {connectionError && <Alert kind="error">{connectionError}</Alert>}
      {!activeResponse && failedRun && (
        <Alert kind="warning">
          {statusLabel(failedRun.status, de)}:{" "}
          {chatErrorText(
            failedRun.errorCode ??
              (failedRun.status === "canceled"
                ? "CHAT_CANCELED"
                : "CHAT_FAILED"),
            de,
            props.personal,
          )}
        </Alert>
      )}
      {conversation.error && <Alert kind="error">{conversation.error}</Alert>}
      <div className="orbit-chatkit-tools">
        {connectionError && (
          <Button
            variant="outline"
            disabled={!ready}
            onClick={() => {
              setError("");
              conversation.refresh();
              void kit.fetchUpdates();
              reconnect((value) => value + 1);
            }}
          >
            {de ? "Verbindung wiederherstellen" : "Reconnect"}
          </Button>
        )}
        {connectionError && props.onFallback && (
          <Button variant="outline" onClick={props.onFallback}>
            {de ? "Bisherige Chatansicht" : "Previous chat view"}
          </Button>
        )}
        {props.templates?.map((template) => (
          <Button
            key={template.label}
            size="sm"
            variant="outline"
            disabled={activeResponse || props.blocked}
            onClick={() => void kit.setComposerValue({ text: template.prompt })}
          >
            {template.label}
          </Button>
        ))}
        {conversation.activeRunId && (
          <Button variant="outline" onClick={() => void conversation.cancel()}>
            <Square aria-hidden="true" />
            {de ? "Abbrechen" : "Cancel"}
          </Button>
        )}
        {voice?.textToSpeech.ready && (
          <Button variant="ghost" onClick={() => speechPlayer.stop()}>
            <VolumeX aria-hidden="true" />
            {de ? "Vorlesen beenden" : "Stop reading"}
          </Button>
        )}
      </div>
      {review && (
        <Modal
          title={de ? "Details und Aktionen" : "Details and actions"}
          onClose={() => setReview(null)}
          wide
        >
          {message ? (
            <MessageView
              message={
                review.index === undefined
                  ? message
                  : {
                      ...message,
                      text: "",
                      cards: message.cards[review.index]
                        ? [message.cards[review.index]!]
                        : [],
                    }
              }
              de={de}
              host={props.host}
              moduleCards={props.moduleCards}
              onChanged={conversation.refresh}
            />
          ) : proposal ? (
            <ConversationViewLegacy
              {...props}
              reviewOnly
              proposalId={proposal.id}
            />
          ) : Section && props.host && review.resourceId ? (
            <Section host={props.host} resourceId={review.resourceId} />
          ) : (
            <Alert kind="warning">
              {de
                ? "Dieser Eintrag ist nicht mehr verfügbar."
                : "This item is no longer available."}
            </Alert>
          )}
        </Modal>
      )}
    </section>
  );
}
