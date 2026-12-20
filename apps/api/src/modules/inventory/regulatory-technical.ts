import { createHash } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  technicalData,
  type TechnicalData,
  type TechnicalProjection,
  type TechnicalRule,
} from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ProductOperationInput } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { releasedId, tenant } from "./product-safety-data.ts";
import {
  activeProofs,
  evidenceFrom,
  proofKey,
  technicalForArticle,
  weeeRegistrations,
} from "./regulatory-technical-data.ts";

type TechnicalIssue = {
  code: string;
  articleId: string;
  field: TechnicalRule;
  sourceId?: string;
};
type Proof = { assignmentId: string; fileVersionId: string };
type Declaration = TechnicalData["transport"]["declarations"][number];

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const normalized = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();
const same = (left: string, right: string) =>
  normalized(left) === normalized(right);
const localDate = (at?: Date | string) =>
  (at instanceof Date
    ? at.toISOString()
    : (at ?? new Date().toISOString())
  ).slice(0, 10);
const latestRevision = (value: { revision: string | null }) =>
  value.revision ?? undefined;

function readyTransport(
  row: Declaration,
  selectableProof: (proof: Proof | null) => boolean,
) {
  return (
    row.status === "ready" &&
    row.unNumber &&
    row.shippingName &&
    row.hazardClass &&
    row.packingGroup !== null &&
    row.basis &&
    Number(row.basis.value) > 0 &&
    selectableProof(row.evidence)
  );
}

function batteryLine(row: TechnicalData["battery"]["configurations"][number]) {
  const values = Object.values(row.facts).flatMap((fact) =>
    fact ? [`${fact.value} ${fact.unit}`] : [],
  );
  return [`${row.count} × ${row.chemistry} (${row.category})`, ...values].join(
    " · ",
  );
}

export async function assessTechnicalSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  context: {
    market?: string | null;
    channel: string;
    rules: readonly string[];
    at?: Date | string;
  },
) {
  const rules = new Set(context.rules);
  const requested = (
    ["weee", "battery", "transport", "energy"] as const
  ).filter((rule) => rules.has(rule));
  if (!requested.length)
    return {
      issues: [] as TechnicalIssue[],
      projection: {} as TechnicalProjection,
      revision: null,
    };
  const record = await technicalForArticle(tx, scope, articleId);
  const { data } = record;
  const registrations = rules.has("weee")
    ? await weeeRegistrations(tx, scope, {
        selected: data.weee.links.map((row) => row.registrationId),
        idsOnly: true,
      })
    : [];
  const evidence = [
    ...evidenceFrom(data),
    ...registrations.flatMap((row) =>
      row.data.evidence ? [row.data.evidence] : [],
    ),
  ];
  const active = await activeProofs(tx, scope, evidence);
  const released = new Map<string, string | null>();
  if (context.channel === "external") {
    for (const proof of evidence) {
      const key = proofKey(proof);
      if (active.has(key) && !released.has(key))
        released.set(
          key,
          await releasedId(tx, scope, proof.assignmentId, proof.fileVersionId),
        );
    }
  }
  const visible = (proof: Proof | null) =>
    Boolean(
      proof &&
      active.has(proofKey(proof)) &&
      (context.channel !== "external" || released.get(proofKey(proof))),
    );
  const issues: TechnicalIssue[] = [];
  const projection: TechnicalProjection = {};
  const issue = (
    field: TechnicalRule,
    code: string,
    sourceId = latestRevision(record),
  ) =>
    issues.push({ articleId, field, code, ...(sourceId ? { sourceId } : {}) });
  const date = localDate(context.at);

  for (const rule of requested) {
    if (data[rule].state === "not_applicable") continue;
    if (rule === "battery" && data.battery.state === "not_present") {
      if (data.battery.configurations.length)
        issue(rule, "BATTERY_PRESENCE_CONFLICT");
      continue;
    }
    if (data[rule].state === "unknown") {
      issue(rule, "REGULATORY_APPLICABILITY_UNKNOWN");
      continue;
    }
    switch (rule) {
      case "weee": {
        const links = data.weee.links.filter(
          (link) => link.market === context.market,
        );
        const byId = new Map(registrations.map((row) => [row.id, row]));
        if (!links.length) issue(rule, "WEEE_MARKET_COVERAGE_REQUIRED");
        for (const link of links) {
          const record = byId.get(link.registrationId);
          const reg = record?.data;
          if (
            !reg ||
            reg.market !== link.market ||
            reg.holderId !== link.holderId ||
            reg.role !== link.role ||
            !reg.scopes.some(
              (item) =>
                same(item.brand, link.brand) &&
                same(item.equipment, link.equipment),
            )
          ) {
            issue(rule, "WEEE_DESIGNATION_MISMATCH", link.registrationId);
          } else if (
            (reg.validFrom && reg.validFrom > date) ||
            (reg.validUntil && reg.validUntil < date)
          ) {
            issue(rule, "WEEE_OUTSIDE_VALIDITY", link.registrationId);
          } else if (reg.evidence && !visible(reg.evidence)) {
            issue(rule, "WEEE_EVIDENCE_UNAVAILABLE", link.registrationId);
          } else {
            (projection.weee ??= []).push(
              [
                reg.market,
                reg.authority,
                reg.number,
                record!.holderName,
                link.brand,
                link.equipment,
              ].join(" · "),
            );
          }
        }
        break;
      }
      case "battery": {
        const usable = data.battery.configurations.filter(
          (row) =>
            row.category !== "undetermined" &&
            row.status === "ready" &&
            visible(row.evidence),
        );
        if (
          !usable.length ||
          usable.length !== data.battery.configurations.length
        )
          issue(rule, "BATTERY_CONFIGURATION_REQUIRED");
        if (usable.length) projection.battery = usable.map(batteryLine);
        break;
      }
      case "transport": {
        const usable = data.transport.declarations.filter((row) =>
          readyTransport(row, visible),
        );
        if (
          !usable.length ||
          usable.length !== data.transport.declarations.length
        )
          issue(rule, "TRANSPORT_DECLARATION_REQUIRED");
        if (usable.length)
          projection.transport = usable.map((row) =>
            [
              row.rulebook,
              row.ruleVersion,
              row.unNumber,
              row.shippingName,
              row.hazardClass,
              row.packingGroup === "not_applicable" ? null : row.packingGroup,
            ]
              .filter(Boolean)
              .join(" · "),
          );
        break;
      }
      case "energy": {
        const classification = data.energy.classification;
        if (
          !classification ||
          classification.status !== "ready" ||
          !visible(classification.label) ||
          !visible(classification.productSheet)
        ) {
          issue(rule, "ENERGY_SCHEME_OR_PROOF_REQUIRED");
        } else {
          const reading = classification.consumption;
          projection.energy = [
            [
              classification.scheme.productGroup,
              classification.scheme.scale,
              classification.scheme.ruleVersion,
              classification.rating,
            ].join(" · "),
            ...(reading
              ? [
                  `${reading.metric}: ${reading.value} ${reading.unit} / ${reading.basis}`,
                ]
              : []),
          ];
        }
        break;
      }
    }
  }
  const revision = hash({
    articleRevision: record.revision,
    registrationRevisions: registrations.map((row) => [
      row.id,
      row.revision,
      row.holderVersion,
    ]),
    available: [...active.keys()].sort(),
    released: [...released.entries()].sort(),
    projection,
    issues,
  });
  return { issues, projection, revision };
}

type DispatchContext = Pick<
  ProductOperationInput,
  "action" | "items" | "destinationCountry" | "shipment"
> & { at?: Date | string };

function needsTransportReview(transport: TechnicalData["transport"]) {
  return (
    transport.state === "applicable" ||
    (transport.state === "unknown" &&
      (transport.requireForDispatch || transport.declarations.length > 0))
  );
}

/** Expose the controlled transport declaration state needed by Logistics rules. */
export async function shipmentTariffHazard(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
) {
  if (!articleIds.length) return null;
  const rows = await latestTransportRevisions(tx, scope, articleIds);
  const states = rows.map(({ data }) => technicalData.parse(data).transport);
  if (states.some(needsTransportReview)) return true;
  return rows.length === articleIds.length &&
    states.every(({ state }) => state === "not_applicable")
    ? false
    : null;
}

function latestTransportRevisions(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
) {
  return tx.inventoryRegulatoryArticleRevision.findMany({
    where: { ...tenant(scope), articleId: { in: [...articleIds] } },
    orderBy: [{ articleId: "asc" }, { articleVersion: "desc" }],
    distinct: ["articleId"],
    select: { articleId: true, id: true, data: true },
  });
}

/** Article declarations establish data requirements. A real, mode-specific shipment
 * release needs an authorized transport workflow, including the condition of these goods. */
export async function assessDispatchTransport(
  tx: DbTx,
  scope: Scope,
  context: DispatchContext,
) {
  const ids = [...new Set(context.items.map((row) => row.articleId))];
  const rows = ids.length ? await latestTransportRevisions(tx, scope, ids) : [];
  const declarations = rows
    .map(({ articleId, id, data }) => {
      const { transport, battery } = technicalData.parse(data);
      return { articleId, id, transport, battery };
    })
    .filter(
      ({ transport, battery }) =>
        needsTransportReview(transport) ||
        (context.action === "return_transport" &&
          battery.state === "applicable" &&
          context.shipment?.condition !== "normal"),
    );
  const proofAvailability = await activeProofs(
    tx,
    scope,
    declarations.flatMap((row) =>
      row.transport.declarations.flatMap((declaration) =>
        declaration.evidence ? [declaration.evidence] : [],
      ),
    ),
  );
  const issues: TechnicalIssue[] = [];
  const shipment = context.shipment;
  for (const row of declarations) {
    const { articleId, id, transport, battery } = row;
    const issue = (code: string) =>
      issues.push({ code, articleId, field: "transport", sourceId: id });
    if (
      context.action === "return_transport" &&
      battery.state === "applicable" &&
      shipment?.condition !== "normal"
    ) {
      issue(
        shipment
          ? "TRANSPORT_CONDITION_REVIEW_REQUIRED"
          : "TRANSPORT_CONTEXT_REQUIRED",
      );
      continue;
    }
    if (transport.state !== "applicable") {
      issue("REGULATORY_APPLICABILITY_UNKNOWN");
      continue;
    }
    const items = context.items.filter((item) => item.articleId === articleId);
    if (
      !shipment?.mode ||
      !shipment.carrier ||
      !shipment.service ||
      !shipment.packaging ||
      !shipment.condition ||
      !shipment.weightGrams ||
      !context.destinationCountry ||
      items.some(
        (item) =>
          !item.unit ||
          !item.quantity ||
          !/^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(item.quantity) ||
          Number(item.quantity) <= 0,
      )
    ) {
      issue("TRANSPORT_CONTEXT_REQUIRED");
      continue;
    }
    const current = transport.declarations.find(
      (declaration) => declaration.mode === shipment.mode,
    );
    if (
      !current ||
      !readyTransport(current, (proof) =>
        Boolean(proof && proofAvailability.has(proofKey(proof))),
      )
    ) {
      issue("TRANSPORT_MODE_DECLARATION_REQUIRED");
      continue;
    }
    issue(
      shipment.condition === "normal"
        ? "TRANSPORT_AUTHORIZATION_REQUIRED"
        : "TRANSPORT_CONDITION_REVIEW_REQUIRED",
    );
  }
  return {
    issues: issues.map(({ articleId, code, sourceId }) => ({
      articleId,
      code,
      sourceId,
    })),
    revisions: declarations.map(({ id, transport }) => ({
      domain: "transport" as const,
      id,
      revision: hash({
        id,
        available: transport.declarations.flatMap((entry) =>
          entry.evidence && proofAvailability.has(proofKey(entry.evidence))
            ? [proofKey(entry.evidence)]
            : [],
        ),
      }),
    })),
  };
}
