"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Pilcrow,
  Redo2,
  Undo2,
} from "lucide-react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { Button, Input, Loading } from "@/components/ui/primitives";
import { orbitRichTextStarterKit } from "@/platform/ui/orbit-rich-text-schema";
import { RichTextTool } from "@/platform/ui/rich-text-tool";
import {
  canonicalJson,
  fromTiptap,
  linkAllowed,
  LIMITS,
  toTiptap,
  type OrbitDoc,
} from "../../../../../packages/content-doc/src/index.ts";
import styles from "./localized-content.module.css";

type Localize = (de: string, en: string) => string;

function Toolbar({ editor, L }: { editor: Editor; L: Localize }) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [href, setHref] = useState("");
  const ok = linkAllowed(href.trim());
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      paragraph: editor.isActive("paragraph"),
      heading: editor.isActive("heading", { level: 2 }),
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      link: editor.isActive("link"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });
  const commands = () => editor.chain().focus();
  function saveLink() {
    if (!ok) return;
    commands().extendMarkRange("link").setLink({ href: href.trim() }).run();
    setLinkOpen(false);
  }
  return (
    <div className={styles.toolbar}>
      <div
        role="group"
        aria-label={L("Textformatierung", "Text formatting")}
        className={styles.actions}
      >
        <RichTextTool
          className={styles.tool}
          label={L("Absatz", "Paragraph")}
          active={state.paragraph}
          onClick={() => commands().setParagraph().run()}
        >
          <Pilcrow size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Überschrift", "Heading")}
          active={state.heading}
          onClick={() => commands().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Fett", "Bold")}
          active={state.bold}
          onClick={() => commands().toggleBold().run()}
        >
          <Bold size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Kursiv", "Italic")}
          active={state.italic}
          onClick={() => commands().toggleItalic().run()}
        >
          <Italic size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Aufzählung", "Bulleted list")}
          active={state.bulletList}
          onClick={() => commands().toggleBulletList().run()}
        >
          <List size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Nummerierte Liste", "Numbered list")}
          active={state.orderedList}
          onClick={() => commands().toggleOrderedList().run()}
        >
          <ListOrdered size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Link bearbeiten", "Edit link")}
          active={state.link}
          onClick={() => {
            const value = editor.getAttributes("link").href;
            setHref(typeof value === "string" ? value : "");
            setLinkOpen((open) => !open);
          }}
        >
          <Link2 size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Rückgängig", "Undo")}
          disabled={!state.canUndo}
          onClick={() => commands().undo().run()}
        >
          <Undo2 size={16} aria-hidden="true" />
        </RichTextTool>
        <RichTextTool
          className={styles.tool}
          label={L("Wiederholen", "Redo")}
          disabled={!state.canRedo}
          onClick={() => commands().redo().run()}
        >
          <Redo2 size={16} aria-hidden="true" />
        </RichTextTool>
      </div>
      {linkOpen && (
        <div className={styles.actions}>
          <Input
            autoFocus
            aria-label={L("Link-Adresse", "Link address")}
            placeholder="https://…"
            value={href}
            maxLength={LIMITS.href}
            aria-invalid={Boolean(href.trim()) && !ok}
            onChange={(event) => setHref(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                saveLink();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setLinkOpen(false);
                editor.commands.focus();
              }
            }}
          />
          <Button type="button" size="sm" disabled={!ok} onClick={saveLink}>
            {L("Link übernehmen", "Apply link")}
          </Button>
          {state.link && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                commands().extendMarkRange("link").unsetLink().run();
                setLinkOpen(false);
              }}
            >
              {L("Link entfernen", "Remove link")}
            </Button>
          )}
          {href.trim() && !ok && (
            <p className="field-hint">
              {L(
                "Verwende einen gültigen HTTPS-Link, eine relative Adresse oder eine E-Mail-Adresse mit mailto:.",
                "Use a valid HTTPS link, relative address or mailto: address.",
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function ContentRichText({
  value,
  id,
  label,
  editable,
  onChange,
  L,
}: {
  value: OrbitDoc;
  id: string;
  label: string;
  editable: boolean;
  onChange: (value: OrbitDoc) => void;
  L: Localize;
}) {
  const latest = useRef(onChange);
  latest.current = onChange;
  const editor = useEditor({
    extensions: [orbitRichTextStarterKit({ basicBlocks: true })],
    content: toTiptap(value),
    editable,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        id,
        class: styles.prose,
        "aria-label": label,
        "aria-multiline": "true",
        role: "textbox",
      },
    },
    onUpdate: ({ editor }) => latest.current(fromTiptap(editor.getJSON()).doc),
  });
  useEffect(() => {
    editor?.setEditable(editable, false);
  }, [editor, editable]);
  useEffect(() => {
    if (!editor) return;
    const displayed = fromTiptap(editor.getJSON()).doc;
    if (canonicalJson(displayed) !== canonicalJson(value))
      editor.commands.setContent(toTiptap(value), { emitUpdate: false });
  }, [editor, value]);
  if (!editor) return <Loading />;
  return (
    <div className={styles.editor}>
      {editable && <Toolbar editor={editor} L={L} />}
      <EditorContent editor={editor} />
    </div>
  );
}
