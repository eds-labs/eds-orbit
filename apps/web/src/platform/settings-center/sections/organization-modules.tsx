"use client";
import { useState } from "react";
import { api, useMutation, useResource } from "@/lib/api";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { ResourceError } from "@/platform/ui/collection";
import type { SectionProps } from "../types";

type State = {
  license: { mode?: string; source?: string; state?: string; offlineUntil?: string; revision?: number } | null;
  modules: Array<{ id: string; displayName: { en: string; de: string }; enabled: boolean; entitled: boolean; dependsOn: string[] }>;
};

/** Organization authority is separate from project activation and member permissions. */
export function OrganizationModules({ scope, locale }: SectionProps) {
  const id = scope.kind === "organization" ? scope.organizationId : "";
  const base = `/organizations/${encodeURIComponent(id)}/modules`;
  const resource = useResource<State>(base);
  const mutation = useMutation(resource.refresh);
  const de = locale === "de";
  const [proof, setProof] = useState("");
  const licenseBase = `/organizations/${encodeURIComponent(id)}/license`;
  return <section className="panel">
    <p>{de ? "Die Organisationsfreigabe ersetzt weder die Projektaktivierung noch persönliche Berechtigungen. Vorhandene Daten bleiben beim Ausschalten erhalten." : "Organization activation does not replace project activation or personal permissions. Disabling preserves existing data."}</p>
    <ResourceError error={resource.error} retry={resource.refresh} />
    {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
    {resource.loading ? <Loading /> : resource.data && <>
      <p>{de ? "Lizenzmodus" : "License mode"}: {resource.data.license?.mode === "internal" ? (de ? "Interne Nutzung" : "Internal use") : (de ? "Lizenznachweis" : "Licensed evidence")}</p>
      {resource.data.license?.revision != null && <p>{de ? "Nachweisversion" : "Evidence revision"}: {resource.data.license.revision} · {resource.data.license.state}</p>}
      {resource.data.license?.offlineUntil && <p>{de ? "Offline gültig bis" : "Offline valid until"}: {new Date(resource.data.license.offlineUntil).toLocaleString(locale)}</p>}
      <details><summary>{de ? "Lizenznachweis verwalten" : "Manage license evidence"}</summary>
        <p>{de ? "Ein signierter Nachweis aktiviert keine Module. Verlängerungen benötigen eine neuere Nachweisversion." : "Signed evidence does not activate modules. Renewals require a newer evidence revision."}</p>
        <form className="form-grid" onSubmit={event => {
          event.preventDefault();
          void mutation.run(async () => {
            let value: unknown;
            try { value = JSON.parse(proof); } catch { throw new Error(de ? "Der Lizenznachweis ist kein gültiges JSON." : "License evidence must be valid JSON."); }
            await api(licenseBase, { method: "PUT", body: JSON.stringify(value) });
            setProof("");
          });
        }}>
          <label>{de ? "Signierter Lizenznachweis" : "Signed license evidence"}<textarea rows={5} value={proof} onChange={event => setProof(event.target.value)} required /></label>
          <Button type="submit" disabled={mutation.pending || !proof.trim()}>{de ? "Nachweis prüfen und speichern" : "Verify and save evidence"}</Button>
        </form>
      </details>
      <div className="data-list">{resource.data.modules.map(module => <div className="data-row" key={module.id}>
        <div><strong>{module.displayName[locale]}</strong>{module.dependsOn.length > 0 && <p>{de ? "Benötigt" : "Requires"}: {module.dependsOn.join(", ")}</p>}</div>
        <Badge tone={module.entitled ? "success" : "neutral"}>{module.entitled ? (de ? "Lizenz vorhanden" : "Entitled") : (de ? "Lizenz fehlt" : "Not entitled")}</Badge>
        <Button variant="outline" disabled={mutation.pending || (!module.enabled && !module.entitled)} aria-label={`${module.enabled ? (de ? "Ausschalten" : "Disable") : (de ? "Einschalten" : "Enable")}: ${module.displayName[locale]}`} onClick={() => void mutation.run(() => api(`${base}/${encodeURIComponent(module.id)}`, { method: "PUT", body: JSON.stringify({ enabled: !module.enabled }) }))}>{module.enabled ? (de ? "Ausschalten" : "Disable") : (de ? "Einschalten" : "Enable")}</Button>
      </div>)}</div>
    </>}
  </section>;
}
