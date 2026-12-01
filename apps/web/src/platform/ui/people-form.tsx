"use client";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { useMutation } from "@/lib/api";
import type { ReactNode, ComponentProps } from "react";
import type { ModuleMember as Member } from "./module-access";
export function useWords() {
  const { locale } = useWorkspace();
  return (de: string, en: string) => (locale === "de" ? de : en);
}
export function Form({
  label,
  children,
  submit,
  changed,
}: {
  label: string;
  children?: ReactNode;
  submit: (data: FormData) => Promise<unknown>;
  changed?: () => void;
}) {
  const m = useMutation(changed);
  return (
    <form
      className="support-form work-stack"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        void m.run(() => submit(values));
      }}
    >
      {children}
      <Button type="submit" variant="outline" disabled={m.pending}>
        {label}
      </Button>
      {m.error && <Alert kind="error">{m.error}</Alert>}
    </form>
  );
}
export function Field({
  label,
  ...props
}: ComponentProps<typeof Input> & { label: string }) {
  return (
    <label>
      {label}
      <Input required {...props} />
    </label>
  );
}
export function People({
  members,
  label,
  multiple = false,
  name = "members",
  selected,
}: {
  selected?: string[];
  members: Member[];
  label: string;
  multiple?: boolean;
  name?: string;
}) {
  return (
    <label>
      {label}
      <select
        name={name}
        defaultValue={selected}
        multiple={multiple}
        required={!multiple}
      >
        {members.map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}
