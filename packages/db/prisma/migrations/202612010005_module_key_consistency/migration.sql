-- Align shared storage/ingress module identifiers with the authoritative registry.
-- Existing rows, policies, grants and foreign keys remain untouched.
ALTER TABLE "File" DROP CONSTRAINT "File_moduleId_check";
ALTER TABLE "File" ADD CONSTRAINT "File_moduleId_check"
  CHECK ("moduleId" ~ '^[a-z][a-z0-9_-]{1,30}$');
ALTER TABLE "PublicClientKey" DROP CONSTRAINT "PublicClientKey_moduleId_check";
ALTER TABLE "PublicClientKey" ADD CONSTRAINT "PublicClientKey_moduleId_check"
  CHECK ("moduleId" ~ '^[a-z][a-z0-9_-]{1,30}$');
