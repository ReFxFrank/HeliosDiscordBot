-- CreateTable
CREATE TABLE "TwitchCheckIn" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "streamKey" TEXT NOT NULL,
    "streak" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TwitchCheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TwitchCheckIn_guildId_userId_createdAt_idx" ON "TwitchCheckIn"("guildId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "TwitchCheckIn_guildId_createdAt_idx" ON "TwitchCheckIn"("guildId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TwitchCheckIn_guildId_streamKey_userId_key" ON "TwitchCheckIn"("guildId", "streamKey", "userId");

-- AddForeignKey
ALTER TABLE "TwitchCheckIn" ADD CONSTRAINT "TwitchCheckIn_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
