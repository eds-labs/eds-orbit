"use client";

import { useId, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { ResourceError } from "@/platform/ui/collection";
import { analyticsPath, reportText, type AnalyticsSites } from "./presentation";
import { attributionText, channelLabel } from "./attribution-labels";
import {
  campaignChannels,
  campaignUtmFields,
  hasCampaignTags,
} from "../../../../../packages/module-contracts/src/analytics-campaigns";
import styles from "./website-analytics.module.css";

const { id: _campaignCode, ...utmFields } = campaignUtmFields;
const utmEntries = Object.entries(utmFields);

export type CampaignSummary = {
  id: string;
  label: string;
  destination: string;
};
type CampaignCatalog = { campaigns: CampaignSummary[]; canManage: boolean };

export const campaignCatalogPath = (projectId: string, siteId: string) =>
  analyticsPath(
    projectId,
    `/sites/${encodeURIComponent(siteId)}/campaign-catalog`,
  );

export function CampaignLinks() {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const [open, setOpen] = useState(false);
  if (
    !shell.modules.some(
      (module) =>
        module.id === "analytics" && module.enabled && module.access !== "none",
    )
  ) {
    return null;
  }
  return (
    <details
      className={styles.campaignTools}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{attributionText(locale)("campaignLinks")}</summary>
      {open && <CampaignLinkPicker key={project.id} />}
    </details>
  );
}

function CampaignLinkPicker() {
  const { project, locale } = useWorkspace();
  const t = attributionText(locale);
  const id = useId();
  const [siteId, setSiteId] = useState("");
  const sites = useResource<AnalyticsSites>(
    analyticsPath(project.id, "/sites?trafficClass=all"),
  );
  return (
    <div className={styles.body}>
      <Field>
        <FieldLabel htmlFor={id}>{reportText(locale).site}</FieldLabel>
        <select
          id={id}
          value={siteId}
          onChange={(event) => setSiteId(event.target.value)}
        >
          <option value="">{t("chooseSite")}</option>
          {sites.data?.sites.map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
              {site.trafficClass === "test" && ` · ${t("testTraffic")}`}
            </option>
          ))}
        </select>
      </Field>
      {sites.loading && <Loading />}
      <ResourceError error={sites.error} retry={sites.refresh} />
      {siteId && <CampaignLinkEditor key={siteId} siteId={siteId} />}
    </div>
  );
}

function CampaignLinkEditor({ siteId }: { siteId: string }) {
  const { project, locale } = useWorkspace();
  const t = attributionText(locale);
  const id = useId();
  const path = campaignCatalogPath(project.id, siteId);
  const catalog = useResource<CampaignCatalog>(path);
  const create = useMutation(catalog.refresh);
  const preview = useMutation();
  const [selected, setSelected] = useState<CampaignSummary | null>(null);
  const [destination, setDestination] = useState("");
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [url, setUrl] = useState("");
  const [copyState, setCopyState] = useState<"copied" | "copyFailed" | null>(
    null,
  );
  const [creating, setCreating] = useState(false);
  const [withCosts, setWithCosts] = useState(false);

  function select(campaign: CampaignSummary | null) {
    setSelected(campaign);
    changeDestination(campaign?.destination ?? "");
  }

  function changeDestination(value: string) {
    setDestination(value);
    setReplaceExisting(false);
    setUrl("");
    setCopyState(null);
    preview.clear();
  }

  async function createCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const costFields = [
      "source",
      "accountId",
      "externalCampaignId",
      "currency",
      "timezone",
    ] as const;
    const payload = {
      label: String(data.get("label") ?? "").trim(),
      destination: String(data.get("destination") ?? "").trim(),
      channel: data.get("channel"),
      ...Object.fromEntries(
        utmEntries.flatMap(([field]) => {
          const value = String(data.get(field) ?? "").trim();
          return value ? [[field, value]] : [];
        }),
      ),
      legacyAliases: String(data.get("legacyAliases") ?? "")
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter(Boolean),
      ...(withCosts && {
        costBinding: Object.fromEntries(
          costFields.map((field) => [
            field,
            String(data.get(`cost-${field}`) ?? "").trim(),
          ]),
        ),
      }),
    };
    const saved = await create.run(() => post<CampaignSummary>(path, payload));
    if (saved) {
      select(saved);
      setCreating(false);
      setWithCosts(false);
    }
  }

  async function previewLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setCopyState(null);
    setUrl("");
    const link = await preview.run(() =>
      post<{ url: string; campaignId: string }>(
        `${path}/${encodeURIComponent(selected.id)}/link`,
        {
          destination: destination.trim(),
          replaceExisting: hasUtmQuery(destination) && replaceExisting,
        },
      ),
    );
    if (link?.campaignId === selected.id) setUrl(link.url);
  }

  const campaigns = catalog.data?.campaigns ?? [];
  const existingUtm = hasUtmQuery(destination);
  return (
    <div className={styles.body}>
      {catalog.loading && <Loading />}
      <ResourceError error={catalog.error} retry={catalog.refresh} />
      <Field>
        <FieldLabel htmlFor={`${id}-campaign`}>
          {t("registeredCampaign")}
        </FieldLabel>
        <select
          id={`${id}-campaign`}
          disabled={preview.pending || create.pending}
          value={selected?.id ?? ""}
          onChange={(event) =>
            select(
              campaigns.find(
                (campaign) => campaign.id === event.target.value,
              ) ?? null,
            )
          }
        >
          <option value="">
            {t(
              catalog.data && campaigns.length === 0 && !selected
                ? "noCampaigns"
                : "chooseCampaign",
            )}
          </option>
          {selected &&
            !campaigns.some((campaign) => campaign.id === selected.id) && (
              <option value={selected.id}>
                {selected.label} · {selected.id}
              </option>
            )}
          {campaigns.map((campaign) => (
            <option key={campaign.id} value={campaign.id}>
              {campaign.label} · {campaign.id}
            </option>
          ))}
        </select>
      </Field>
      {selected && (
        <form className={styles.body} onSubmit={previewLink}>
          <div className={styles.filters}>
            <Field>
              <FieldLabel htmlFor={`${id}-destination`}>
                {t("destination")}
              </FieldLabel>
              <Input
                id={`${id}-destination`}
                type="url"
                required
                disabled={preview.pending}
                value={destination}
                onChange={(event) => changeDestination(event.target.value)}
              />
            </Field>
            <Button
              type="submit"
              variant="outline"
              disabled={preview.pending || (existingUtm && !replaceExisting)}
            >
              {t("preview")}
            </Button>
          </div>
          {existingUtm && (
            <Field>
              <FieldLabel htmlFor={`${id}-replace`}>
                <input
                  id={`${id}-replace`}
                  type="checkbox"
                  checked={replaceExisting}
                  disabled={preview.pending}
                  onChange={(event) => {
                    setReplaceExisting(event.target.checked);
                    setUrl("");
                    setCopyState(null);
                  }}
                />{" "}
                {t("replaceExisting")}
              </FieldLabel>
            </Field>
          )}
          {preview.error && <Alert kind="error">{preview.error}</Alert>}
          {url && (
            <div className={styles.filters}>
              <Field>
                <FieldLabel htmlFor={`${id}-url`}>
                  {t("generatedLink")}
                </FieldLabel>
                <Input
                  id={`${id}-url`}
                  value={url}
                  readOnly
                  onFocus={(event) => event.target.select()}
                />
              </Field>
              <Button
                variant="outline"
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopyState("copied");
                  } catch {
                    setCopyState("copyFailed");
                  }
                }}
              >
                {t("copyLink")}
              </Button>
            </div>
          )}
          {copyState && <p role="status">{t(copyState)}</p>}
        </form>
      )}
      {catalog.data?.canManage && (
        <>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              aria-expanded={creating}
              aria-controls={`${id}-create`}
              disabled={create.pending}
              onClick={() => {
                create.clear();
                setCreating((value) => !value);
                setWithCosts(false);
              }}
            >
              {t(creating ? "cancel" : "newCampaign")}
            </Button>
          </div>
          <div id={`${id}-create`} hidden={!creating}>
            {creating && (
              <form className={styles.body} onSubmit={createCampaign}>
                <p className="field-hint">{t("registeredCodes")}</p>
                <div className={styles.filters}>
                  <Field>
                    <FieldLabel htmlFor={`${id}-create-label`}>
                      {t("campaignLabel")}
                    </FieldLabel>
                    <Input
                      id={`${id}-create-label`}
                      name="label"
                      required
                      maxLength={100}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-create-destination`}>
                      {t("destination")}
                    </FieldLabel>
                    <Input
                      id={`${id}-create-destination`}
                      name="destination"
                      type="url"
                      required
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-channel`}>
                      {t("channel")}
                    </FieldLabel>
                    <select
                      id={`${id}-channel`}
                      name="channel"
                      defaultValue=""
                      required
                    >
                      <option value="" disabled>
                        {t("chooseChannel")}
                      </option>
                      {campaignChannels.map((channel) => (
                        <option key={channel} value={channel}>
                          {channelLabel(channel, locale)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className={styles.filters}>
                  {utmEntries.map(([field, key], index) => (
                    <Field key={field}>
                      <FieldLabel htmlFor={`${id}-${field}`}>{key}</FieldLabel>
                      <Input
                        id={`${id}-${field}`}
                        name={field}
                        required={index < 3}
                        maxLength={100}
                      />
                    </Field>
                  ))}
                </div>
                <Field>
                  <FieldLabel htmlFor={`${id}-aliases`}>
                    {t("aliases")}
                  </FieldLabel>
                  <textarea
                    className="input textarea"
                    id={`${id}-aliases`}
                    name="legacyAliases"
                    rows={2}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-cost-binding`}>
                    <input
                      id={`${id}-cost-binding`}
                      type="checkbox"
                      checked={withCosts}
                      onChange={(event) => setWithCosts(event.target.checked)}
                    />{" "}
                    {t("costBinding")}
                  </FieldLabel>
                </Field>
                {withCosts && (
                  <div className={styles.filters}>
                    {(
                      [
                        [
                          "source",
                          "costSource",
                          "[A-Za-z0-9][A-Za-z0-9._\\-]{0,99}",
                        ],
                        [
                          "accountId",
                          "costAccount",
                          "[A-Za-z0-9][A-Za-z0-9._\\-]{0,99}",
                        ],
                        [
                          "externalCampaignId",
                          "externalCampaign",
                          "[A-Za-z0-9][A-Za-z0-9._\\-]{0,99}",
                        ],
                        ["currency", "currency", "[A-Z]{3}"],
                        ["timezone", "timezone", undefined],
                      ] as const
                    ).map(([field, label, pattern]) => (
                      <Field key={field}>
                        <FieldLabel htmlFor={`${id}-cost-${field}`}>
                          {t(label)}
                        </FieldLabel>
                        <Input
                          id={`${id}-cost-${field}`}
                          name={`cost-${field}`}
                          pattern={pattern}
                          required
                          maxLength={100}
                        />
                      </Field>
                    ))}
                  </div>
                )}
                {create.error && <Alert kind="error">{create.error}</Alert>}
                <div className={styles.actions}>
                  <Button
                    type="submit"
                    disabled={create.pending || preview.pending}
                  >
                    {t("saveCampaign")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function hasUtmQuery(value: string) {
  try {
    return hasCampaignTags(new URL(value).searchParams);
  } catch {
    return false;
  }
}
