BEGIN;

CREATE TABLE "CommerceOrderPolicy" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL,
  version int NOT NULL DEFAULT 1, policy jsonb NOT NULL,
  CONSTRAINT commerce_order_policy_channel UNIQUE ("workspaceId", "projectId", "channelId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "CommerceOrderMapping" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('shipping', 'payment')),
  "externalRef" varchar(160) NOT NULL, "targetId" uuid NOT NULL,
  version int NOT NULL DEFAULT 1,
  CONSTRAINT commerce_order_mapping_identity UNIQUE ("workspaceId", "projectId", "channelId", kind, "externalRef"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "CommerceCustomerIdentity" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "accountId" uuid NOT NULL,
  "externalRef" varchar(160) NOT NULL, "customerId" uuid NOT NULL, version int NOT NULL DEFAULT 1,
  CONSTRAINT commerce_order_customer_identity UNIQUE ("workspaceId", "projectId", "accountId", "externalRef"),
  FOREIGN KEY ("workspaceId", "projectId", "accountId") REFERENCES "CommercePlatformAccount" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "customerId") REFERENCES "SalesCustomerProfile" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "CommerceOrderImport" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "channelId" uuid NOT NULL, "accountId" uuid NOT NULL,
  "externalOrderId" varchar(160) NOT NULL, "externalOrderNumber" varchar(160) NOT NULL,
  "currentReceiptId" uuid NOT NULL, "inventoryAuthority" text NOT NULL CHECK ("inventoryAuthority" IN ('orbit', 'channel_claim')),
  "orderId" uuid, "reviewId" uuid, "draftVersion" int, "customerId" uuid,
  "handoffAt" timestamptz(3),
  CONSTRAINT commerce_order_import_scope UNIQUE ("workspaceId", "projectId", id),
  CONSTRAINT commerce_order_import_identity UNIQUE ("workspaceId", "projectId", "accountId", "channelId", "externalOrderId"),
  CONSTRAINT commerce_order_native_identity UNIQUE ("projectId", "orderId"),
  FOREIGN KEY ("workspaceId", "projectId", "channelId") REFERENCES "CommerceChannel" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "accountId") REFERENCES "CommercePlatformAccount" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "currentReceiptId") REFERENCES "CommerceInboxReceipt" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId", "orderId") REFERENCES "FinanceSaleOrder" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("projectId", "reviewId") REFERENCES "SalesOrderReview" ("projectId", id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId", "projectId", "customerId") REFERENCES "SalesCustomerProfile" ("workspaceId", "projectId", id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX commerce_order_channel_queue ON "CommerceOrderImport" ("workspaceId", "projectId", "channelId", id);

CREATE TABLE "CommerceOrderImportRevision" (
  "receiptId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "importId" uuid NOT NULL,
  "sourceRevision" varchar(160) NOT NULL, sequence int NOT NULL CHECK (sequence > 0),
  CONSTRAINT commerce_order_source_revision UNIQUE ("workspaceId", "projectId", "importId", "sourceRevision"),
  CONSTRAINT commerce_order_source_sequence UNIQUE ("workspaceId", "projectId", "importId", sequence),
  FOREIGN KEY ("workspaceId", "projectId", "importId") REFERENCES "CommerceOrderImport" ("workspaceId", "projectId", id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId", "projectId", "receiptId") REFERENCES "CommerceInboxReceipt" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

CREATE TABLE "CommerceOrderLineLink" (
  "draftLineId" uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL, "importId" uuid NOT NULL,
  "externalLineId" varchar(160) NOT NULL,
  CONSTRAINT commerce_order_external_line UNIQUE ("workspaceId", "projectId", "importId", "externalLineId"),
  FOREIGN KEY ("workspaceId", "projectId", "importId") REFERENCES "CommerceOrderImport" ("workspaceId", "projectId", id) ON DELETE CASCADE
);

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['CommerceOrderPolicy', 'CommerceOrderMapping', 'CommerceCustomerIdentity',
    'CommerceOrderImport', 'CommerceOrderImportRevision', 'CommerceOrderLineLink'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I USING (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      ) WITH CHECK (
        "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
        AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
      )
    $policy$, target);
  END LOOP;
END $$;

COMMIT;
