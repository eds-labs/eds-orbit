"use client";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type CSSProperties,
} from "react";
import dynamic from "next/dynamic";
import type { UseChatKitReturn } from "@openai/chatkit-react";
type ChatKitElement = NonNullable<UseChatKitReturn["ref"]["current"]>;
import { useResource } from "@/lib/api";
import { useAssistantPanel } from "./assistant-context";
import type { ConversationViewProps } from "./conversation-view";

const ChatKitConversation = dynamic(
  () => import("./chatkit-view").then((m) => m.ChatKitConversation),
  { ssr: false },
);
export type ChatKitConfig = { enabled: boolean; domainKey?: string };
export type ChatKitViewProps = ConversationViewProps & {
  domainKey: string;
  onFallback?: () => void;
};
export function useChatKitConfig(projectId: string) {
  return useResource<ChatKitConfig>(
    projectId
      ? `/projects/${encodeURIComponent(projectId)}/chatkit/config`
      : null,
  ).data;
}

type Placement = {
  owner: string;
  node: HTMLElement | null;
  props: ChatKitViewProps;
};
function makeHost() {
  let current: Placement | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => current,
    show(value: Placement) {
      current = value;
      notify();
    },
    hide(owner: string) {
      if (current?.owner === owner) {
        current = { ...current, node: null };
        notify();
      }
    },
  };
}
const HostContext = createContext<ReturnType<typeof makeHost> | null>(null);

/** The iframe never changes DOM parent, including when its sheet unmounts. */
export function ChatKitHostProvider({ children }: { children: ReactNode }) {
  const [host] = useState(makeHost);
  return (
    <HostContext.Provider value={host}>
      {children}
      <PersistentHost />
    </HostContext.Provider>
  );
}
function PersistentHost() {
  const host = useContext(HostContext)!;
  const assistant = useAssistantPanel();
  const placement = useSyncExternalStore(
    host.subscribe,
    host.snapshot,
    () => null,
  );
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const node = placement?.node;
  useLayoutEffect(() => {
    if (!node) {
      setStyle({ visibility: "hidden", pointerEvents: "none" });
      return;
    }
    const update = () => {
      const rect = node.getBoundingClientRect();
      setStyle({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        visibility: rect.width && rect.height ? "visible" : "hidden",
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [node]);
  if (
    !placement ||
    (assistant &&
      assistant.conversation.projectId !==
        placement.props.conversation.projectId)
  )
    return null;
  return (
    <div
      id="orbit-personal-chatkit"
      className="orbit-chatkit-floating"
      style={style}
      inert={!node}
    >
      <span
        className="sr-only"
        tabIndex={node?.closest(".sheet") ? 0 : -1}
        onFocus={() => {
          node
            ?.closest(".sheet")
            ?.querySelector<HTMLSelectElement>("select")
            ?.focus();
        }}
      />
      <ChatKitConversation
        key={placement.props.conversation.projectId}
        {...placement.props}
        {...(assistant
          ? {
              conversation: assistant.conversation,
              input: assistant.input,
              setInput: assistant.setInput,
            }
          : {})}
      />
      <span
        className="sr-only"
        tabIndex={node?.closest(".sheet") ? 0 : -1}
        onFocus={() => {
          node
            ?.closest(".sheet")
            ?.querySelector<HTMLElement>(".sheet-foot a, .sheet-foot button")
            ?.focus();
        }}
      />
    </div>
  );
}

export function ChatKitSlot(props: ChatKitViewProps) {
  const host = useContext(HostContext);
  const owner = useId();
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (host) host.show({ owner, node: node.current, props });
  }, [host, owner, props]);
  useEffect(() => () => host?.hide(owner), [host, owner]);
  if (!host) return <ChatKitConversation {...props} />;
  return (
    <div
      ref={node}
      className="orbit-chatkit-slot"
      aria-owns="orbit-personal-chatkit"
    >
      <button
        type="button"
        id={props.inputId}
        className="sr-only"
        onFocus={() => {
          void document
            .getElementById("orbit-personal-chatkit")
            ?.querySelector<ChatKitElement>("openai-chatkit")
            ?.focusComposer?.();
        }}
      >
        {props.inputLabel}
      </button>
    </div>
  );
}
export function ProjectChatKit(props: ChatKitViewProps) {
  return <ChatKitConversation {...props} />;
}
