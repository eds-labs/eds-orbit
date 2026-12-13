ALTER TABLE "SeoKeyword"
  ADD COLUMN "opportunityPoints" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "opportunityWeight" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SeoKeywordResearch"
  ADD COLUMN "reusedRequestKeys" UUID[] DEFAULT ARRAY[]::UUID[];

ALTER TABLE "SeoKeywordBudget"
  ADD CONSTRAINT "SeoKeywordBudget_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE,
  ADD CONSTRAINT "SeoKeywordBudget_project_fkey" FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "SeoKeywordBudget_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE;

ALTER TABLE "SeoKeywordBudgetMonth"
  ADD CONSTRAINT "SeoKeywordBudgetMonth_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE,
  ADD CONSTRAINT "SeoKeywordBudgetMonth_project_fkey" FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "SeoKeywordBudgetMonth_website_fkey" FOREIGN KEY ("workspaceId", "projectId", "websiteId") REFERENCES "SeoWebsite" ("workspaceId", "projectId", "id") ON DELETE CASCADE;
