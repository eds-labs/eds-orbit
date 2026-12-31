"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
  Checkbox,
  Select,
} from "@/components/ui/primitives";
import { patch, post, useResource } from "@/lib/api";
import type {
  SalesTerritory,
  SalesTerritoryList,
} from "../../../../../packages/schemas/src/sales-territory";

type Label = (german: string, english: string) => string;

export function TerritoryChoice({
  path,
  value,
  currentName,
  currentArchived,
  onChange,
  L,
  label,
}: {
  path: string;
  value: string;
  currentName: string | null;
  currentArchived: boolean;
  onChange: (value: string) => void;
  L: Label;
  label?: string;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<SalesTerritory | null>(null);
  const { data, error } = useResource<SalesTerritoryList>(
    path + "?" + new URLSearchParams({ active: "true", q: query }),
  );
  const items = data?.items ?? [];
  const fallback = picked?.id === value ? picked.name : currentName;
  return (
    <div className="grid min-w-0 gap-ods-4">
      <label className="grid gap-ods-4">
        {L("Vertriebsgebiet suchen", "Find sales territory")}
        <Input
          type="search"
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <label className="grid gap-ods-4">
        {label ?? L("Vertriebsgebiet", "Sales territory")}
        <Select
          density="compact"
          className="w-full min-w-0"
          value={value}
          name="territoryId"
          onChange={(event) => {
            const id = event.target.value;
            setPicked(items.find((item) => item.id === id) ?? null);
            onChange(id);
          }}
        >
          <option value="">{L("Keine Zuordnung", "Unassigned")}</option>
          {value && !items.some(({ id }) => id === value) && (
            <option value={value}>
              {fallback ?? L("Aktuelle Zuordnung", "Current assignment")}
              {picked?.id !== value && currentArchived
                ? L(" (archiviert)", " (archived)")
                : ""}
            </option>
          )}
          {items.map(({ id, code, name }) => (
            <option key={id} value={id}>
              {name} ({code})
            </option>
          ))}
        </Select>
      </label>
      {error && (
        <span>
          {L(
            "Gebiete konnten nicht geladen werden.",
            "Could not load territories.",
          )}
        </span>
      )}
    </div>
  );
}

export function TerritoriesDialog({
  path,
  close,
  changed,
  L,
}: {
  path: string;
  close: () => void;
  changed: () => void;
  L: Label;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<SalesTerritoryList["next"]>(null);
  const [editing, setEditing] = useState<SalesTerritory | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const params = new URLSearchParams({ q: query });
  if (cursor) {
    params.set("afterId", cursor.id);
    params.set("afterName", cursor.name);
  }
  const resource = useResource<SalesTerritoryList>(path + "?" + params);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = data.get("name");
    setSaving(true);
    setError(false);
    try {
      if (editing) {
        await patch(`${path}/${editing.id}`, {
          name,
          version: editing.version,
          active: data.has("active"),
        });
      } else {
        await post(path, { name, code: data.get("code") });
      }
      form.reset();
      setEditing(null);
      setCursor(null);
      resource.refresh();
      changed();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={L("Vertriebsgebiete verwalten", "Manage sales territories")}
      onClose={close}
    >
      <div className="grid min-w-0 gap-ods-12">
        <label className="grid gap-ods-4">
          {L("Vertriebsgebiete filtern", "Filter sales territories")}
          <Input
            type="search"
            value={query}
            maxLength={100}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(null);
            }}
          />
        </label>
        {resource.loading && <Loading />}
        {resource.error && (
          <Alert kind="error">
            {L(
              "Gebiete konnten nicht geladen werden.",
              "Could not load territories.",
            )}
          </Alert>
        )}
        {!!resource.data?.items.length && (
          <ul className="grid max-h-48 gap-ods-4 overflow-y-auto">
            {resource.data.items.map((row) => (
              <li key={row.id}>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={editing?.id === row.id}
                  onClick={() => {
                    setEditing(row);
                    setError(false);
                  }}
                >
                  {row.name} ({row.code})
                  {!row.active && L(" · Archiviert", " · Archived")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-ods-8">
          {cursor && (
            <Button
              variant="outline"
              type="button"
              onClick={() => setCursor(null)}
            >
              {L("Erste Seite", "First page")}
            </Button>
          )}
          {resource.data?.next && (
            <Button
              variant="outline"
              type="button"
              onClick={() => setCursor(resource.data?.next ?? null)}
            >
              {L("Nächste Seite", "Next page")}
            </Button>
          )}
        </div>
        <form
          key={editing?.id ?? "new"}
          className="grid gap-ods-12"
          onSubmit={(event) => void save(event)}
        >
          {!editing && (
            <label className="grid gap-ods-4">
              {L("Gebietscode", "Territory code")}
              <Input required name="code" maxLength={32} />
            </label>
          )}
          <label className="grid gap-ods-4">
            {L("Gebietsname", "Territory name")}
            <Input
              required
              name="name"
              maxLength={100}
              defaultValue={editing?.name}
            />
          </label>
          {editing && (
            <label className="flex items-center gap-ods-8">
              <input
                name="active"
                type="checkbox"
                defaultChecked={editing.active}
              />
              {L("Vertriebsgebiet aktiv", "Sales territory active")}
            </label>
          )}
          {error && (
            <Alert kind="error">
              {L(
                "Gebiet konnte nicht gespeichert werden. Prüfe den Code und lade bei einem Versionskonflikt das Gebiet erneut.",
                "Could not save the territory. Check the code and reopen the territory if its version changed.",
              )}
            </Alert>
          )}
          <div className="flex flex-wrap gap-ods-8">
            <Button type="submit" disabled={saving}>
              {editing
                ? L("Gebiet speichern", "Save territory")
                : L("Gebiet anlegen", "Create territory")}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditing(null);
                  setError(false);
                }}
              >
                {L("Neues Gebiet", "New territory")}
              </Button>
            )}
          </div>
        </form>
      </div>
    </Modal>
  );
}
