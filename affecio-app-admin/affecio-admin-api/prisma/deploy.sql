-- Idempotent schema sync for admin-only tables.
-- Runs on every `npm start` (see package.json "prestart") via `prisma db execute`.
-- This DB is shared with the main Affecio API, so we never use `prisma migrate deploy`
-- or `migrate reset` here. Only touch admin-owned tables, and only with IF NOT EXISTS.

ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "disabledAt" TIMESTAMP(3);
ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "photoKey" TEXT;

-- Shared app table: add SNS endpoint cache if the mobile API has not already.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'PushToken'
  ) THEN
    ALTER TABLE "PushToken" ADD COLUMN IF NOT EXISTS "endpointArn" TEXT;
  END IF;
END $$;

ALTER TABLE "PushCampaign" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;

CREATE TABLE IF NOT EXISTS "UserInboxNotification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "imageUrl" TEXT,
  "category" TEXT NOT NULL,
  "data" JSONB,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserInboxNotification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "UserInboxNotification_userId_idx" ON "UserInboxNotification"("userId");
CREATE INDEX IF NOT EXISTS "UserInboxNotification_createdAt_idx" ON "UserInboxNotification"("createdAt");
