-- Viewer rewards site: web redemptions next to chat ones, and a way to sign
-- every viewer out of one server's site. Columns only: existing rows are chat
-- redemptions, checked before they were saved, so they count as screened.

-- CreateEnum
CREATE TYPE "TwitchRewardRedemptionSource" AS ENUM ('CHAT', 'WEB');

-- AlterTable
ALTER TABLE "TwitchRewardRedemption" ADD COLUMN     "announcedAt" TIMESTAMP(3),
ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "leaseUntil" TIMESTAMP(3),
ADD COLUMN     "refundReason" TEXT,
ADD COLUMN     "screenedAt" TIMESTAMP(3),
ADD COLUMN     "source" "TwitchRewardRedemptionSource" NOT NULL DEFAULT 'CHAT';

-- Chat redemptions were checked for blocked terms before they were saved.
UPDATE "TwitchRewardRedemption" SET "screenedAt" = "createdAt" WHERE "screenedAt" IS NULL;

-- CreateTable
CREATE TABLE "TwitchViewerSessionEpoch" (
    "guildId" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TwitchViewerSessionEpoch_pkey" PRIMARY KEY ("guildId")
);

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_guildId_userId_createdAt_idx" ON "TwitchRewardRedemption"("guildId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_source_status_screenedAt_idx" ON "TwitchRewardRedemption"("source", "status", "screenedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TwitchRewardRedemption_guildId_idempotencyKey_key" ON "TwitchRewardRedemption"("guildId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "TwitchViewerSessionEpoch" ADD CONSTRAINT "TwitchViewerSessionEpoch_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
