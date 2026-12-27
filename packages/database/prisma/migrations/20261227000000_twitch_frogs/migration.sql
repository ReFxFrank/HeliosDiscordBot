-- Frog box: collections and their history. Two new tables only.

-- CreateTable
CREATE TABLE "TwitchFrog" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "frogId" INTEGER NOT NULL,
    "copies" INTEGER NOT NULL DEFAULT 0,
    "shinies" INTEGER NOT NULL DEFAULT 0,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TwitchFrog_pkey" PRIMARY KEY ("guildId","userId","frogId"),
    -- The fifth copy becomes a Shiny: a bug that skips that fails here.
    CONSTRAINT "TwitchFrog_copies_check" CHECK ("copies" BETWEEN 0 AND 4),
    CONSTRAINT "TwitchFrog_shinies_check" CHECK ("shinies" >= 0)
);

-- CreateTable
CREATE TABLE "TwitchFrogChange" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "frogId" INTEGER NOT NULL,
    "copiesDelta" INTEGER NOT NULL,
    "shiniesDelta" INTEGER NOT NULL,
    "copiesAfter" INTEGER NOT NULL,
    "shiniesAfter" INTEGER NOT NULL,
    "ownedAfter" INTEGER NOT NULL,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "streamId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'chat',
    "by" TEXT,
    "requestKey" TEXT,
    "refId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TwitchFrogChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TwitchFrogChange_guildId_requestKey_key" ON "TwitchFrogChange"("guildId", "requestKey");

-- CreateIndex
CREATE INDEX "TwitchFrogChange_guildId_userId_createdAt_idx" ON "TwitchFrogChange"("guildId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchFrogChange_guildId_createdAt_idx" ON "TwitchFrogChange"("guildId", "createdAt");

-- AddForeignKey
ALTER TABLE "TwitchFrog" ADD CONSTRAINT "TwitchFrog_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TwitchFrogChange" ADD CONSTRAINT "TwitchFrogChange_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
