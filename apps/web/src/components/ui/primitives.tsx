"use client";
import {
  useContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
  type ComponentProps,
} from "react";
import { AlertCircle, Check, LoaderCircle, X, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "./button";
import { focusReturn } from "./sheet";
import { keepTabFocus } from "./focus-trap";
import type { Locale } from "@/lib/i18n";
import { statusLabel } from "@/lib/status-text";
import { WorkspaceContext } from "@/components/workspace-context";
import { StandaloneContext } from "@/platform/shell/standalone-context";
import {
  forgetTabFocus,
  rememberTabFocus,
  tabBarId,
  takeTabFocus,
} from "./tab-focus";
export { Button, IconButton } from "./button";
export { DropdownMenu } from "./dropdown-menu";
export { Tooltip } from "./tooltip";

export type FieldDensity = "default" | "compact";

type WithDensity = { density?: FieldDensity };

export function Input({
  density = "default",
  className,
  ...props
}: ComponentProps<"input"> & WithDensity) {
  return (
    <input
      {...props}
      data-slot="input"
      data-density={density}
      className={cn("input", className)}
    />
  );
}

export function Textarea({
  density = "default",
  className,
  ...props
}: ComponentProps<"textarea"> & WithDensity) {
  return (
    <textarea
      {...props}
      data-slot="textarea"
      data-density={density}
      className={cn("input textarea", className)}
    />
  );
}

export function Select({
  density = "default",
  className,
  ...props
}: ComponentProps<"select"> & WithDensity) {
  return (
    <select
      {...props}
      data-slot="select"
      data-density={density}
      className={cn("input", className)}
    />
  );
}

type ChoiceProps = Omit<ComponentProps<"input">, "type"> & WithDensity;

export function Checkbox({
  density = "default",
  className,
  ...props
}: ChoiceProps) {
  return (
    <input
      {...props}
      type="checkbox"
      className={cn("choice", className)}
      data-slot="checkbox"
      data-density={density}
    />
  );
}

export function Radio({
  density = "default",
  className,
  ...props
}: ChoiceProps) {
  return (
    <input
      {...props}
      type="radio"
      className={cn("choice", className)}
      data-slot="radio"
      data-density={density}
    />
  );
}

export function Switch({
  density = "default",
  className,
  ...props
}: ChoiceProps) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      className={cn("switch", className)}
      data-slot="switch"
      data-density={density}
    />
  );
}

export function FieldGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      data-slot="field-group"
      className={cn("field-group", className)}
    />
  );
}

export function Field({ className, ...props }: ComponentProps<"div">) {
  return (
    <div {...props} data-slot="field" className={cn("field", className)} />
  );
}

export function FieldLabel({ className, ...props }: ComponentProps<"label">) {
  return <label {...props} className={cn("field-label", className)} />;
}

export function FieldHint({ className, ...props }: ComponentProps<"p">) {
  return <p {...props} className={cn("field-hint", className)} />;
}

export function FieldError({ className, ...props }: ComponentProps<"p">) {
  return <p {...props} className={cn("field-error", className)} />;
}

export function Alert({
  children,
  kind = "info",
  className,
  ...props
}: Omit<ComponentProps<"div">, "role"> & {
  children: ReactNode;
  kind?: "error" | "success" | "info" | "warning";
}) {
  return (
    <div
      {...props}
      className={cn("alert", `alert-${kind}`, className)}
      role={kind === "error" ? "alert" : "status"}
    >
      {kind === "success" ? (
        <Check aria-hidden="true" />
      ) : (
        <AlertCircle aria-hidden="true" />
      )}
      <div>{children}</div>
    </div>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "blue";
}) {
  return <span className={cn("badge", `badge-${tone}`)}>{children}</span>;
}
/**
 * The interface language around a primitive: the open project's, else a
 * standalone page's (pickers, account), else English.
 */
export function useUiLocale(): Locale {
  const workspace = useContext(WorkspaceContext);
  const standalone = useContext(StandaloneContext);
  return workspace?.locale ?? standalone?.locale ?? "en";
}
export function Status({
  value,
  label,
}: {
  value: unknown;
  /** Printed instead of the value, which only picks the tone. */
  label?: string;
}) {
  const locale = useUiLocale();
  const s = String(value ?? "unknown");
  return (
    <Badge
      tone={
        /failed|revoked|conflict|expired|blocked|insufficient/.test(s)
          ? "danger"
          : /not_ready|not_configured|unknown|paused/.test(s)
            ? "neutral"
            : /complete|ready|verified|approved|active|success/.test(s)
              ? "success"
              : /pending|candidate|draft|review|observe/.test(s)
                ? "warning"
                : "neutral"
      }
    >
      {label ?? statusLabel(locale, s)}
    </Badge>
  );
}
export function Skeleton() {
  return <div className="skeleton" aria-hidden="true" />;
}
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle aria-hidden="true" className="spin" />
      <p>{label}</p>
      <Skeleton />
      <Skeleton />
    </div>
  );
}
export function Empty({
  title,
  description,
  children,
  icon: Icon = Inbox,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  icon?: typeof Inbox;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon aria-hidden="true" />
      </span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}
export function ErrorState({
  title,
  description,
  retry,
  retryLabel,
  children,
}: {
  title: string;
  description?: string;
  retry?: () => void;
  retryLabel?: string;
  children?: ReactNode;
}) {
  const locale = useUiLocale();
  return (
    <Alert kind="error">
      <p>{title}</p>
      {description && <p>{description}</p>}
      {children}
      {retry && (
        <Button type="button" variant="secondary" size="sm" onClick={() => retry()}>
          {retryLabel ?? (locale === "de" ? "Erneut versuchen" : "Try again")}
        </Button>
      )}
    </Alert>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
  closeLabel = "Close dialog",
  wide = false,
  initialFocus,
  returnFocus,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  wide?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    const restore = focusReturn(
      previous instanceof HTMLElement && previous !== document.body
        ? previous
        : null,
      () => returnFocus?.current,
    );
    dialog.showModal();
    const requested = initialFocus?.current;
    if (
      requested &&
      dialog.contains(requested) &&
      !requested.matches(":disabled")
    )
      requested.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      dialog.close();
      if (!active || active === document.body || dialog.contains(active))
        restore();
    };
  }, [initialFocus, returnFocus]);
  return (
    <dialog
      ref={ref}
      className={cn("modal", wide && "modal-wide")}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onKeyDown={keepTabFocus}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {description && <p id={descriptionId}>{description}</p>}
        </div>
        <IconButton variant="ghost" aria-label={closeLabel} onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
export function Tabs({
  tabs,
  value,
  onChange,
  label,
  idPrefix,
}: {
  tabs: Array<{ key: string; label: string; icon?: ReactNode }>;
  value: string;
  onChange: (value: string) => void;
  label?: string;
  idPrefix?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const bar = tabBarId(tabs.map((tab) => tab.key));
  const index = tabs.findIndex((tab) => tab.key === value);
  // A tab change that navigates remounts the page, which drops the focus to
  // <body>: the remounted bar focuses the tab the user moved to.
  useEffect(() => {
    const active = document.activeElement;
    if (takeTabFocus(bar, value) && (!active || active === document.body))
      refs.current[index]?.focus();
    // On mount only; a later change happens in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const mounted = useRef(false);
  useEffect(() => {
    // The tab changed in place, so the focus stayed on the bar.
    if (mounted.current) forgetTabFocus(bar);
    mounted.current = true;
  }, [bar, value]);
  function change(key: string) {
    rememberTabFocus(bar, key);
    onChange(key);
  }
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, i) => (
        <button
          key={tab.key}
          ref={(node) => {
            refs.current[i] = node;
          }}
          type="button"
          role="tab"
          id={idPrefix ? `${idPrefix}-${tab.key}` : undefined}
          aria-controls={idPrefix ? `${idPrefix}-panel` : undefined}
          aria-selected={value === tab.key}
          tabIndex={value === tab.key ? 0 : -1}
          className={cn("tab", value === tab.key && "tab-active")}
          onClick={() => change(tab.key)}
          onKeyDown={(e) => {
            let j: number | undefined;
            const step =
              getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
            if (e.key === "ArrowRight")
              j = (i + step + tabs.length) % tabs.length;
            if (e.key === "ArrowLeft")
              j = (i - step + tabs.length) % tabs.length;
            if (e.key === "Home") j = 0;
            if (e.key === "End") j = tabs.length - 1;
            if (j !== undefined) {
              e.preventDefault();
              change(tabs[j].key);
              refs.current[j]?.focus();
            }
          }}
        >
          {tab.icon}
          {tab.label}
        </button>
      ))}
    </div>
  );
}
