"use client";

import { useState } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { patch, post } from "@/lib/api";
import {
  keywordStages,
  type Keyword,
  type KeywordCluster,
  type KeywordInput,
  type KeywordStage,
} from "./keyword-api";
import { keywordCsv, parseKeywordCsv } from "./keyword-csv";
import { clusterOptions } from "./keyword-editor";
import { keywordText } from "./keyword-labels";
import { KeywordFeedback, useKeywordMutation } from "./keyword-ui";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

export function downloadKeywordCsv(items: KeywordInput[], fileName: string) {
  const blob = new Blob([keywordCsv(items)], {
    type: "text/csv;charset=utf-8",
  });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

export function BulkDialog({
  path,
  rows,
  clusters,
  onClose,
  onSaved,
}: {
  path: string;
  rows: Keyword[];
  clusters: KeywordCluster[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [selected, setSelected] = useState(new Set<string>());
  const [change, setChange] = useState({
    stage: "",
    status: "",
    clusterId: "",
    priority: "",
  });
  const save = useKeywordMutation();
  const hasChanges = Object.values(change).some(Boolean);

  function toggle(id: string) {
    setSelected((before) => {
      const after = new Set(before);
      if (after.has(id)) after.delete(id);
      else after.add(id);
      return after;
    });
  }

  return (
    <Modal
      title={t("bulkEdit")}
      wide
      onClose={() => !save.pending && onClose()}
    >
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!selected.size || !hasChanges) return;
          const next: Partial<KeywordInput> = {};
          if (change.stage) next.stage = change.stage as KeywordStage;
          if (change.status)
            next.status = change.status as KeywordInput["status"];
          if (change.clusterId)
            next.clusterId =
              change.clusterId === "none" ? null : change.clusterId;
          if (change.priority)
            next.priority =
              change.priority === "none" ? null : Number(change.priority);
          const response = await save.run(() =>
            patch(path, { ids: [...selected], patch: next }),
          );
          if (response) onSaved();
        }}
      >
        <label className={intel.inlineCheck}>
          <input
            type="checkbox"
            checked={selected.size === rows.length}
            disabled={save.pending}
            onChange={(event) =>
              setSelected(
                event.currentTarget.checked
                  ? new Set(rows.map(({ id }) => id))
                  : new Set(),
              )
            }
          />
          {t("selectPage")}
        </label>
        <ul className={intel.selected}>
          {rows.map((row) => (
            <li key={row.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.has(row.id)}
                  disabled={save.pending}
                  onChange={() => toggle(row.id)}
                />
                {row.keyword} · {row.country} · {row.language}
              </label>
            </li>
          ))}
        </ul>
        <div className={styles.fields}>
          <label>
            <span className="field-label">{t("stage")}</span>
            <select
              className="input"
              value={change.stage}
              disabled={save.pending}
              onChange={(event) =>
                setChange({ ...change, stage: event.currentTarget.value })
              }
            >
              <option value="">{t("keep")}</option>
              {keywordStages.map((stage) => (
                <option key={stage} value={stage}>
                  {t(stage)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">{t("status")}</span>
            <select
              className="input"
              value={change.status}
              disabled={save.pending}
              onChange={(event) =>
                setChange({ ...change, status: event.currentTarget.value })
              }
            >
              <option value="">{t("keep")}</option>
              <option value="active">{t("active")}</option>
              <option value="archived">{t("archived")}</option>
            </select>
          </label>
          <label>
            <span className="field-label">{t("cluster")}</span>
            <select
              className="input"
              value={change.clusterId}
              disabled={save.pending}
              onChange={(event) =>
                setChange({ ...change, clusterId: event.currentTarget.value })
              }
            >
              <option value="">{t("keep")}</option>
              <option value="none">{t("noCluster")}</option>
              {clusterOptions(clusters).map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">{t("priority")}</span>
            <select
              className="input"
              value={change.priority}
              disabled={save.pending}
              onChange={(event) =>
                setChange({ ...change, priority: event.currentTarget.value })
              }
            >
              <option value="">{t("keep")}</option>
              <option value="none">—</option>
              {[1, 2, 3, 4, 5].map((number) => (
                <option key={number} value={number}>
                  {number}
                </option>
              ))}
            </select>
          </label>
        </div>
        <KeywordFeedback error={save.error} />
        <div className={styles.actions}>
          <Button
            type="submit"
            disabled={save.pending || !selected.size || !hasChanges}
          >
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClusterDialog({
  path,
  cluster,
  clusters,
  parentId,
  onSaved,
  onClose,
}: {
  path: string;
  cluster: KeywordCluster | null;
  clusters: KeywordCluster[];
  parentId: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [name, setName] = useState(cluster?.name ?? "");
  const [parent, setParent] = useState(
    cluster ? (cluster.parentId ?? "") : parentId,
  );
  const save = useKeywordMutation();
  const forbidden = new Set(cluster ? [cluster.id] : []);
  const options = clusterOptions(clusters).filter((option) => {
    if (option.parentId && forbidden.has(option.parentId))
      forbidden.add(option.id);
    return !forbidden.has(option.id);
  });
  return (
    <Modal
      title={t(cluster ? "editCluster" : "addCluster")}
      onClose={() => !save.pending && onClose()}
    >
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          const response = await save.run(() =>
            post(path, {
              ...(cluster ? { id: cluster.id } : {}),
              name: name.trim(),
              parentId: parent || null,
            }),
          );
          if (response) onSaved();
        }}
      >
        <label>
          <span className="field-label">{t("clusterName")}</span>
          <Input
            value={name}
            required
            maxLength={100}
            disabled={save.pending}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <label>
          <span className="field-label">{t("parentCluster")}</span>
          <select
            className="input"
            value={parent}
            disabled={save.pending}
            onChange={(event) => setParent(event.currentTarget.value)}
          >
            <option value="">{t("rootCluster")}</option>
            {options.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <KeywordFeedback error={save.error} />
        <div className={styles.actions}>
          <Button type="submit" disabled={save.pending || !name.trim()}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ImportDialog({
  path,
  onClose,
  onSaved,
}: {
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [file, setFile] = useState<File | null>(null);
  const [invalid, setInvalid] = useState(false);
  const save = useKeywordMutation();
  return (
    <Modal
      title={t("importCsv")}
      description={t("csvHint")}
      onClose={() => !save.pending && onClose()}
    >
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          setInvalid(false);
          if (!file) return;
          let items: KeywordInput[];
          try {
            if (file.size > 1_000_000) throw new Error("File too large");
            items = parseKeywordCsv(await file.text());
          } catch {
            setInvalid(true);
            return;
          }
          const response = await save.run(() => post(path, { items }));
          if (response) onSaved();
        }}
      >
        <Button
          type="button"
          variant="outline"
          onClick={() => downloadKeywordCsv([], "seo-keywords-template.csv")}
        >
          {t("csvTemplate")}
        </Button>
        <label>
          <span className="field-label">{t("csvFile")}</span>
          <Input
            type="file"
            accept=".csv,text/csv"
            required
            disabled={save.pending}
            onChange={(event) => {
              setInvalid(false);
              setFile(event.currentTarget.files?.[0] ?? null);
            }}
          />
        </label>
        {invalid && <Alert kind="error">{t("csvInvalid")}</Alert>}
        <KeywordFeedback error={save.error} />
        <div className={styles.actions}>
          <Button type="submit" disabled={save.pending || !file}>
            {t("importCsv")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
