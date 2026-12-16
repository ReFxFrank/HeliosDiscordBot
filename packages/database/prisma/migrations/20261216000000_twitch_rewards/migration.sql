-- CreateEnum
CREATE TYPE "TwitchRewardRedemptionStatus" AS ENUM ('PENDING', 'DONE', 'REFUNDED');

-- CreateTable
CREATE TABLE "TwitchRewardRedemption" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "rewardId" TEXT NOT NULL,
    "rewardTitle" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "cost" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "input" TEXT,
    "streamId" TEXT,
    "status" "TwitchRewardRedemptionStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,

    CONSTRAINT "TwitchRewardRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_guildId_status_createdAt_idx" ON "TwitchRewardRedemption"("guildId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_guildId_rewardId_streamId_userId_idx" ON "TwitchRewardRedemption"("guildId", "rewardId", "streamId", "userId");

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_guildId_rewardId_createdAt_idx" ON "TwitchRewardRedemption"("guildId", "rewardId", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchRewardRedemption_guildId_rewardId_userId_createdAt_idx" ON "TwitchRewardRedemption"("guildId", "rewardId", "userId", "createdAt");

-- AddForeignKey
ALTER TABLE "TwitchRewardRedemption" ADD CONSTRAINT "TwitchRewardRedemption_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
