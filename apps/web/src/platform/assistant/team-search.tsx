"use client";
import { useEffect, useState } from "react";
import { Input, Button } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "../ui/collection";
type Hit = {
  id: string;
  source: string;
  title: string;
  preview: string;
  updatedAt: string | null;
  href: string;
};
export function TeamSearch({
  projectId,
  de,
}: {
  projectId: string;
  de: boolean;
}) {
  const [q, setQ] = useState(""),
    [query, search] = useState(""),
    [source, setSource] = useState("");
  const path =
    query && projectId
      ? "/projects/" +
        projectId +
        "/team-search?" +
        new URLSearchParams({ q: query, ...(source ? { source } : {}) })
      : null;
  const results = useResource<{ items: Hit[]; count: number }>(path);
  const { refresh } = results;
  useEffect(() => {
    if (!path) return;
    window.addEventListener("focus", refresh);
    const timer = setInterval(refresh, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, path]);
  const data = results.path === path ? results.data : null;
  return (
    <section className="work-stack">
      <form
        className="support-controls"
        onSubmit={(e) => {
          e.preventDefault();
          search(q.trim());
          refresh();
        }}
      >
        <label>
          {de ? "Projektsuche" : "Project search"}
          <Input
            type="search"
            required
            value={q}
            maxLength={200}
            onChange={(e) => {
              setQ(e.target.value);
              search("");
            }}
          />
        </label>
        <label>
          {de ? "Quelle" : "Source"}
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">{de ? "Alle Quellen" : "All sources"}</option>
            <option value="work">Work</option>
            <option value="knowledge">Knowledge</option>
          </select>
        </label>
        <Button type="submit">{de ? "Suchen" : "Search"}</Button>
      </form>
      <ResourceError error={results.error} retry={refresh} />
      {data && (
        <>
          <p aria-live="polite">
            {data.count} {de ? "Treffer" : "results"}
          </p>
          <ul className="support-rows">
            {data.items.map((h) => (
              <li key={h.source + h.id}>
                <a className="text-link" href={h.href}>
                  {h.title}
                </a>{" "}
                · {h.source}
                {h.updatedAt && (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={h.updatedAt}>
                      {new Date(h.updatedAt).toLocaleString(de ? "de" : "en")}
                    </time>
                  </>
                )}
                <p>{h.preview}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
