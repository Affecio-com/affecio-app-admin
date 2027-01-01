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

ALTER TABLE "UserInboxNotification" ADD COLUMN IF NOT EXISTS "campaignId" TEXT;
CREATE INDEX IF NOT EXISTS "UserInboxNotification_campaignId_idx" ON "UserInboxNotification"("campaignId");

CREATE TABLE IF NOT EXISTS "PushCampaignRecipient" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "inboxId" TEXT,
  "deliveryStatus" TEXT NOT NULL,
  "error" TEXT,
  "openedAt" TIMESTAMP(3),
  "readAt" TIMESTAMP(3),
  "lastAction" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PushCampaignRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PushCampaignRecipient_campaignId_userId_key"
  ON "PushCampaignRecipient"("campaignId", "userId");
CREATE INDEX IF NOT EXISTS "PushCampaignRecipient_campaignId_idx" ON "PushCampaignRecipient"("campaignId");
CREATE INDEX IF NOT EXISTS "PushCampaignRecipient_userId_idx" ON "PushCampaignRecipient"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'PushCampaignRecipient'
      AND constraint_name = 'PushCampaignRecipient_campaignId_fkey'
  ) THEN
    ALTER TABLE "PushCampaignRecipient"
      ADD CONSTRAINT "PushCampaignRecipient_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "PushCampaign"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
