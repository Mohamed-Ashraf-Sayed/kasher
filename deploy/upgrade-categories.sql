-- Upgrade pre-tree installations before starting the new API. Preserve IDs and product links.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS path TEXT NOT NULL DEFAULT '',
                       ADD COLUMN IF NOT EXISTS sort INTEGER NOT NULL DEFAULT 0;
WITH RECURSIVE tree AS (
  SELECT id, name AS path FROM "Category" WHERE "parentId" IS NULL
  UNION ALL
  SELECT c.id, tree.path || ' / ' || c.name
  FROM "Category" c JOIN tree ON c."parentId" = tree.id
)
UPDATE "Category" c SET path = tree.path FROM tree WHERE c.id = tree.id AND c.path = '';
DO $$
BEGIN
  IF EXISTS (SELECT FROM "Category" WHERE path = '') THEN
    RAISE EXCEPTION 'Unresolved category hierarchy';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "Category_parentId_name_key" ON "Category" ("parentId", name);
CREATE INDEX IF NOT EXISTS "Category_path_idx" ON "Category" (path);
DROP INDEX IF EXISTS "Category_name_key";
COMMIT;
