"use client";
import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, patch, post, useResource } from "@/lib/api";
import type { ShippingClass } from "../../../../../packages/schemas/src/logistics-shipping-classes.ts";

type Localize = (de: string, en: string) => string;

const shippingKinds = {
  standard: ["Standard", "Standard"],
  bulky: ["Sperrgut", "Bulky goods"],
  dangerous: ["Gefahrgut", "Dangerous goods"],
} as const;

export function ShippingClasses({ path, owner, L }: { path: string; owner: boolean; L: Localize }) {
  const [open, setOpen] = useState(false);
  const items = useResource<{ items: ShippingClass[] }>(open ? path : null);
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <details className="panel work-stack" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{L("Versandklassen", "Shipping classes")}</summary>
      {items.loading && <Loading />}
      {items.error && <Alert kind="error">{L("Versandklassen konnten nicht geladen werden.", "Could not load shipping classes.")}</Alert>}
      {items.data?.items.length === 0 && <p>{L("Keine Versandklassen angelegt.", "No shipping classes have been created.")}</p>}
      {items.data && (
        <ul className="work-stack">
          {items.data.items.map((row) => (
            <li key={row.id}>
              <span>{row.code} · {row.name} · {L(shippingKinds[row.kind][0], shippingKinds[row.kind][1])}{row.active ? "" : L(" · Inaktiv", " · Inactive")}</span>{" "}
              {owner && editing !== row.id && (
                <Button type="button" variant="outline" aria-label={L(`${row.name} bearbeiten`, `Edit ${row.name}`)}
                  onClick={() => setEditing(row.id)}>{L("Bearbeiten", "Edit")}</Button>
              )}
              {owner && editing === row.id && (
                <ShippingClassForm key={row.version} path={path} row={row} L={L}
                  cancel={() => setEditing(null)} saved={() => { setEditing(null); items.refresh(); }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {owner && items.data && (creating ? (
        <ShippingClassForm path={path} L={L} cancel={() => setCreating(false)}
          saved={() => { setCreating(false); items.refresh(); }} />
      ) : <Button type="button" variant="outline" onClick={() => setCreating(true)}>{L("Versandklasse anlegen", "Create shipping class")}</Button>)}
    </details>
  );
}

function ShippingClassForm({ path, row, L, cancel, saved }: {
  path: string; row?: ShippingClass; L: Localize; cancel: () => void; saved: () => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const fields = { name: data.get("name"), kind: data.get("kind") };
    setPending(true);
    setError("");
    try {
      if (row) {
        await patch(`${path}/${row.id}`, { ...fields, active: data.has("active"), version: row.version });
      } else {
        await post(path, { ...fields, code: data.get("code") });
      }
      saved();
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409
        ? L("Der Code ist bereits vergeben oder die Klasse wurde geändert. Prüfe den Code und lade bei Bedarf neu.", "This code is already in use or the class changed. Check the code and reload if needed.")
        : L("Versandklasse konnte nicht gespeichert werden.", "Could not save the shipping class."));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="work-stack" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={pending} className="work-stack">
        {!row && <label>{L("Code", "Code")} <Input name="code" required maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_\\-]*" /></label>}
        <label>{L("Name", "Name")} <Input name="name" required maxLength={120} defaultValue={row?.name} /></label>
        <label>{L("Art", "Kind")}{" "}
          <select className="input" name="kind" defaultValue={row?.kind ?? "standard"}>
            {Object.entries(shippingKinds).map(([kind, [de, en]]) => <option key={kind} value={kind}>{L(de, en)}</option>)}
          </select>
        </label>
        {row && <label><input type="checkbox" name="active" defaultChecked={row.active} /> {L("Aktiv", "Active")}</label>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{L("Versandklasse speichern", "Save shipping class")}</Button>
          <Button type="button" variant="outline" onClick={cancel}>{L("Abbrechen", "Cancel")}</Button>
        </div>
      </fieldset>
      {error && <Alert kind="error">{error}</Alert>}
    </form>
  );
}
