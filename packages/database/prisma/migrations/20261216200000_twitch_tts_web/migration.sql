-- Text to speech from the viewer site: one row per message a viewer sends
-- (and pays for) on /c/<channel>/tts, until the bot has checked it and put it
-- in the TTS queue, or refunded it. A new table only.

-- CreateEnum
CREATE TYPE "TwitchTtsWebStatus" AS ENUM ('CHECKING', 'QUEUED', 'REFUNDED');

-- CreateTable
CREATE TABLE "TwitchTtsWebRequest" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "cost" INTEGER NOT NULL,
    "staff" BOOLEAN NOT NULL DEFAULT false,
    "streamId" TEXT,
    "status" "TwitchTtsWebStatus" NOT NULL DEFAULT 'CHECKING',
    "refundReason" TEXT,
    "refundDetail" TEXT,
    "ttsMessageId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "announcedAt" TIMESTAMP(3),

    CONSTRAINT "TwitchTtsWebRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TwitchTtsWebRequest_guildId_userId_createdAt_idx" ON "TwitchTtsWebRequest"("guildId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchTtsWebRequest_status_createdAt_idx" ON "TwitchTtsWebRequest"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TwitchTtsWebRequest_guildId_idempotencyKey_key" ON "TwitchTtsWebRequest"("guildId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "TwitchTtsWebRequest" ADD CONSTRAINT "TwitchTtsWebRequest_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
