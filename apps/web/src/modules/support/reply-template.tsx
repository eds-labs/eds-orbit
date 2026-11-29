"use client";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { supportPath } from "./api";

type Preview = {
  subject: string;
  body: string;
  recipient: string | null;
  missing: string[];
};

export function ReplyTemplate({
  ticketId,
  onInsert,
}: {
  ticketId: string;
  onInsert: (value: Preview) => void;
}) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const [language, setLanguage] = useState<string>(locale);
  const [open, setOpen] = useState(false);
  const path = open
    ? supportPath(
        project.id,
        `/tickets/${ticketId}/reply-template?language=${language}`,
      )
    : null;
  const preview = useResource<Preview>(path);
  const data = path && preview.path === path ? preview.data : null;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{de ? "Antwortvorlage" : "Reply template"}</summary>
      <label>
        {de ? "Sprache" : "Language"}
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="de">Deutsch</option>
          <option value="en">English</option>
        </select>
      </label>
      {preview.error && <Alert kind="error">{preview.error.message}</Alert>}
      {data && (
        <>
          <p>{data.recipient}</p>
          <strong>{data.subject}</strong>
          <p style={{ whiteSpace: "pre-wrap" }}>{data.body}</p>
          {!!data.missing.length && (
            <p>
              {de ? "Fehlende Angaben" : "Missing values"} ·{" "}
              {data.missing.join(", ")}
            </p>
          )}
          <Button
            type="button"
            disabled={!!data.missing.length}
            onClick={() => {
              onInsert(data);
              setOpen(false);
            }}
          >
            {de ? "In Entwurf einfügen" : "Insert into draft"}
          </Button>
        </>
      )}
    </details>
  );
}
