-- CreateTable
CREATE TABLE "TwitchStream" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "broadcasterId" TEXT NOT NULL,
    "streamId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "title" TEXT NOT NULL DEFAULT '',
    "categories" JSONB NOT NULL DEFAULT '[]',
    "samples" JSONB NOT NULL DEFAULT '[]',
    "peakViewers" INTEGER NOT NULL DEFAULT 0,
    "avgViewers" INTEGER NOT NULL DEFAULT 0,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "chatters" INTEGER NOT NULL DEFAULT 0,
    "follows" INTEGER NOT NULL DEFAULT 0,
    "subs" INTEGER NOT NULL DEFAULT 0,
    "giftedSubs" INTEGER NOT NULL DEFAULT 0,
    "bits" INTEGER NOT NULL DEFAULT 0,
    "raids" INTEGER NOT NULL DEFAULT 0,
    "raidViewers" INTEGER NOT NULL DEFAULT 0,
    "modActions" INTEGER NOT NULL DEFAULT 0,
    "followersAtEnd" INTEGER,
    "recapPosted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "TwitchStream_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TwitchDailyStat" (
    "guildId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "chatters" INTEGER NOT NULL DEFAULT 0,
    "newChatters" INTEGER NOT NULL DEFAULT 0,
    "follows" INTEGER NOT NULL DEFAULT 0,
    "subs" INTEGER NOT NULL DEFAULT 0,
    "giftedSubs" INTEGER NOT NULL DEFAULT 0,
    "bits" INTEGER NOT NULL DEFAULT 0,
    "raids" INTEGER NOT NULL DEFAULT 0,
    "raidViewers" INTEGER NOT NULL DEFAULT 0,
    "followers" INTEGER,
    "subscribers" INTEGER,

    CONSTRAINT "TwitchDailyStat_pkey" PRIMARY KEY ("guildId","day")
);

-- CreateTable
CREATE TABLE "TwitchChatHour" (
    "guildId" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TwitchChatHour_pkey" PRIMARY KEY ("guildId","hour")
);

-- CreateTable
CREATE TABLE "TwitchChatter" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "firstSeen" TIMESTAMP(3) NOT NULL,
    "lastSeen" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TwitchChatter_pkey" PRIMARY KEY ("guildId","userId")
);

-- CreateTable
CREATE TABLE "TwitchChatterDay" (
    "guildId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TwitchChatterDay_pkey" PRIMARY KEY ("guildId","day","userId")
);

-- CreateTable
CREATE TABLE "TwitchModDaily" (
    "guildId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TwitchModDaily_pkey" PRIMARY KEY ("guildId","day","source","action")
);

-- CreateIndex
CREATE INDEX "TwitchStream_guildId_startedAt_idx" ON "TwitchStream"("guildId", "startedAt");

-- CreateIndex
CREATE INDEX "TwitchStream_guildId_endedAt_idx" ON "TwitchStream"("guildId", "endedAt");

-- CreateIndex
CREATE INDEX "TwitchChatter_guildId_firstSeen_idx" ON "TwitchChatter"("guildId", "firstSeen");

-- CreateIndex
CREATE INDEX "TwitchChatterDay_guildId_day_idx" ON "TwitchChatterDay"("guildId", "day");

-- AddForeignKey
ALTER TABLE "TwitchStream" ADD CONSTRAINT "TwitchStream_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

