-- CreateTable
CREATE TABLE "TwitchViewer" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "watchSeconds" INTEGER NOT NULL DEFAULT 0,
    "lastSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TwitchViewer_pkey" PRIMARY KEY ("guildId","userId")
);

-- CreateIndex
CREATE INDEX "TwitchViewer_guildId_points_idx" ON "TwitchViewer"("guildId", "points");

-- CreateIndex
CREATE INDEX "TwitchViewer_guildId_watchSeconds_idx" ON "TwitchViewer"("guildId", "watchSeconds");

-- CreateIndex
CREATE INDEX "TwitchViewer_guildId_login_idx" ON "TwitchViewer"("guildId", "login");

-- AddForeignKey
ALTER TABLE "TwitchViewer" ADD CONSTRAINT "TwitchViewer_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

