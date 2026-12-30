"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Checkbox, Input, Select, Textarea } from "@/components/ui/primitives";
export type ActionField = {
  name: string;
  label: string;
  type?: string;
  value?: string;
  options?: Array<{ value: string; label: string }>;
  onValueChange?: (value: string) => void;
  required?: boolean;
  min?: number;
  max?: number;
  step?: string;
};
/** Small native forms keep labels, keyboard handling and pending state consistent. */
export function ActionForm({
  title,
  fields,
  submit,
  onSubmit,
  children,
  renderSubmit,
  submitDisabled,
  submitKeyShortcuts,
}: {
  title: string;
  fields: ActionField[];
  submit: string;
  onSubmit: (
    data: FormData,
    requestKey: string,
    requestedAt: string,
    submitter: HTMLElement | null,
  ) => Promise<void>;
  children?: ReactNode;
  renderSubmit?: (submit: ReactNode) => ReactNode;
  submitDisabled?: boolean;
  submitKeyShortcuts?: string;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const submitButton = (
    <Button
      type="submit"
      disabled={submitDisabled}
      loading={pending}
      aria-keyshortcuts={submitKeyShortcuts}
    >
      {submit}
    </Button>
  );
  const errorSummary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorSummary.current?.focus();
  }, [error]);
  const requestKey = useRef<{ key: string; at: string } | null>(null);
  return (
    <form
      className="support-form work-stack"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const submitter = (e.nativeEvent as SubmitEvent).submitter;
        const data = new FormData(e.currentTarget);
        requestKey.current ??= {
          key: crypto.randomUUID(),
          at: new Date().toISOString(),
        };
        setPending(true);
        setError("");
        void Promise.resolve()
          .then(() =>
            onSubmit(
              data,
              requestKey.current!.key,
              requestKey.current!.at,
              submitter,
            ),
          )
          .then(() => {
            requestKey.current = null;
          })
          .catch((err) =>
            setError(err instanceof Error ? err.message : String(err)),
          )
          .finally(() => setPending(false));
      }}
    >
      {renderSubmit?.(submitButton)}
      {renderSubmit && error && (
        <div ref={errorSummary} tabIndex={-1}>
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {fields.map((f) => (
        <label
          key={f.name}
          className={f.type === "checkbox" ? "support-check" : undefined}
        >
          {f.type === "checkbox" ? (
            <>
              <Checkbox
                name={f.name}
                required={f.required !== false}
              />
              {f.label}
            </>
          ) : (
            <>
              {f.label}
              {f.options ? (
                <Select
                  name={f.name}
                  value={f.onValueChange ? f.value : undefined}
                  defaultValue={f.onValueChange ? undefined : f.value}
                  onChange={f.onValueChange
                    ? (event) => f.onValueChange?.(event.currentTarget.value)
                    : undefined}
                  required={f.required !== false}
                >
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              ) : f.type === "textarea" ? (
                <Textarea
                  name={f.name}
                  defaultValue={f.value}
                  required={f.required !== false}
                />
              ) : (
                <Input
                  name={f.name}
                  type={f.type ?? "text"}
                  defaultValue={f.value}
                  required={f.required !== false}
                  min={f.min}
                  max={f.max}
                  step={f.step}
                />
              )}
            </>
          )}
        </label>
      ))}
      {children}
      {!renderSubmit && error && <Alert kind="error">{error}</Alert>}
      {!renderSubmit && submitButton}
    </form>
  );
}
export const formText = (f: FormData, k: string) => String(f.get(k) ?? "");
export const formNumber = (f: FormData, k: string) => Number(formText(f, k));
