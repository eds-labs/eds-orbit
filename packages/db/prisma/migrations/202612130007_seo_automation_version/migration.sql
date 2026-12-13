ALTER TABLE "SeoStrategyAutomation"
  ADD COLUMN "configVersion" INTEGER NOT NULL DEFAULT 1
  CHECK ("configVersion" > 0);
