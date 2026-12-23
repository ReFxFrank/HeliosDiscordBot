-- Minecraft server control: one row per action sent from the dashboard to the
-- agent on the game server. A new table only.

-- CreateTable
CREATE TABLE "MinecraftCommand" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "args" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "lastNewsAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "MinecraftCommand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MinecraftCommand_guildId_createdAt_idx" ON "MinecraftCommand"("guildId", "createdAt");

-- CreateIndex
CREATE INDEX "MinecraftCommand_guildId_status_idx" ON "MinecraftCommand"("guildId", "status");

-- AddForeignKey
ALTER TABLE "MinecraftCommand" ADD CONSTRAINT "MinecraftCommand_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
