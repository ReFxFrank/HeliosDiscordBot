-- CreateTable
CREATE TABLE "TwitchTtsMessage" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "userId" TEXT NOT NULL,
    "userLogin" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "redemptionId" TEXT,
    "rewardId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "settled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "playedAt" TIMESTAMP(3),

    CONSTRAINT "TwitchTtsMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TwitchTtsMessage_guildId_status_createdAt_idx" ON "TwitchTtsMessage"("guildId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchTtsMessage_settled_status_idx" ON "TwitchTtsMessage"("settled", "status");

-- AddForeignKey
ALTER TABLE "TwitchTtsMessage" ADD CONSTRAINT "TwitchTtsMessage_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
