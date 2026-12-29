import { attributionResponseSchema } from "./platform/analytics/attribution-http-schema.ts";
import type { SwaggerTransformObject } from "@fastify/swagger";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HOME_LAYOUT_PATH, homeLayoutSchema } from "./platform/home/routes.ts";
import * as schemas from "../../../packages/schemas/src/index.ts";
import {
  webmailInboxSummary,
  webmailUnreadSummary,
} from "../../../packages/schemas/src/webmail-inbox.ts";
import {
  draftCleanupInput,
  draftCleanupRestoreInput,
} from "./modules/draft-cleanup.ts";
declare module "fastify" {
  interface FastifySchema {
    "x-orbit-optional-request-body"?: true;
  }
  interface FastifyContextConfig {
    openApiResponse?: "declared";
    openApiDeferredRequest?: true;
  }
}

const entity = {
  type: "object",
  required: ["id", "kind", "version", "data"],
  properties: {
    id: { type: "string", format: "uuid" },
    workspaceId: { type: "string", format: "uuid" },
    projectId: { type: "string", format: "uuid" },
    kind: { type: "string" },
    version: { type: "integer", minimum: 1 },
    data: { type: "object", additionalProperties: true },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
};
export function installOpenApiSchemas(app: FastifyInstance) {
  app.addSchema(attributionResponseSchema);
  app.addHook("onRoute", (route) => {
    if (!route.url.startsWith("/api/")) return;
    if (route.url.startsWith("/api/auth/")) {
      route.schema = { ...route.schema, hide: true };
      return;
    }
    const names = [...route.url.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]!);
    const params = names.length
      ? {
          type: "object",
          required: names,
          properties: Object.fromEntries(
            names.map((n) => [
              n,
              {
                type: "string",
                ...(n === "projectId" || n === "id" ? { format: "uuid" } : {}),
              },
            ]),
          ),
        }
      : undefined;
    const error = {
      type: "object",
      properties: {
        error: {
          type: "object",
          properties: { code: { type: "string" }, message: { type: "string" } },
          required: ["code", "message"],
        },
      },
      required: ["error"],
    };
    const method = Array.isArray(route.method) ? route.method[0] : route.method;
    let response: any = { type: "object", additionalProperties: true };
    if (route.url.endsWith("/:collection") && method === "GET")
      response = {
        type: "object",
        required: ["items"],
        properties: { items: { type: "array", items: entity } },
      };
    if (route.url === HOME_LAYOUT_PATH) response = homeLayoutSchema;
    const isInboxSummary = route.url.endsWith(
      "/webmail/mailboxes/:mailboxId/inbox-summary",
    );
    if (isInboxSummary)
      response = z.toJSONSchema(webmailInboxSummary, { target: "draft-7" });
    if (route.url.endsWith("/webmail/unread"))
      response = z.toJSONSchema(webmailUnreadSummary, { target: "draft-7" });
    const declaredResponse =
      route.config?.openApiResponse === "declared"
        ? (route.schema?.response as Record<number, object> | undefined)
        : undefined;
    route.schema = {
      ...route.schema,
      operationId: method + "_" + route.url.replace(/[^a-z0-9]/gi, "_"),
      summary: route.url,
      ...(params ? {
        params: route.config?.openApiDeferredRequest && route.schema?.params
          ? route.schema.params
          : params,
      } : {}),
      response: {
        200: declaredResponse?.[200] ?? response,
        201: declaredResponse?.[201] ?? declaredResponse?.[200] ?? response,
        400: error,
        401: error,
        403: error,
        404: error,
        409: error,
        429: error,
        ...(isInboxSummary ? { 503: error } : {}),
      },
    };
    if (route.config?.openApiDeferredRequest) {
      // These routes parse the same Zod inputs inside the authorized scope.
      // Keep the advertised request schemas without applying them before that boundary.
      const { params, body, querystring, ...runtimeSchema } = route.schema;
      route.schema = runtimeSchema;
      route.config = {
        ...route.config,
        swaggerTransform: ({ schema, url }) => ({
          schema: { ...schema, params, body, querystring },
          url,
        }),
      };
    }
    // Fastify response serializers keep generic entity data as validated JSON instead of exposing ORM internals.
  });
}
// These routes parse an absent body as an empty object, including legacy callers.
export const preserveOptionalRequestBodies: SwaggerTransformObject = (document) => {
  if ("swaggerObject" in document) return document.swaggerObject;
  const { openapiObject } = document;
  for (const path of Object.values(openapiObject.paths ?? {})) {
    for (const operation of Object.values(path ?? {})) {
      if (typeof operation !== "object" || operation === null) continue;
      const tagged = operation as {
        "x-orbit-optional-request-body"?: true;
        requestBody?: { required?: boolean; $ref?: string };
      };
      if (tagged["x-orbit-optional-request-body"] !== true) continue;
      if (tagged.requestBody && !("$ref" in tagged.requestBody))
        tagged.requestBody.required = false;
      delete tagged["x-orbit-optional-request-body"];
    }
  }
  return openapiObject;
};

export const contractSchemas = {
  source: z.toJSONSchema(schemas.source),
  mission: z.toJSONSchema(schemas.mission),
  content: z.toJSONSchema(schemas.content),
  policy: z.toJSONSchema(schemas.policy),
  metric: z.toJSONSchema(schemas.metric),
  // Inputs of the owner actions archive-old-drafts and restore-draft-cleanup.
  draftCleanupInput: z.toJSONSchema(draftCleanupInput, { io: "input" }),
  draftCleanupRestoreInput: z.toJSONSchema(draftCleanupRestoreInput),
};
