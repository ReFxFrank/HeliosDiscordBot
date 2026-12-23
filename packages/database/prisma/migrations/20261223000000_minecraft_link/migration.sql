-- Watch rewards: which Twitch viewer is which Minecraft player. A new table only.

-- CreateTable
CREATE TABLE "MinecraftLink" (
    "guildId" TEXT NOT NULL,
    "twitchUserId" TEXT NOT NULL,
    "twitchLogin" TEXT NOT NULL,
    "minecraftUuid" TEXT NOT NULL,
    "minecraftName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MinecraftLink_pkey" PRIMARY KEY ("guildId","twitchUserId")
);

-- CreateIndex
CREATE UNIQUE INDEX "MinecraftLink_guildId_minecraftUuid_key" ON "MinecraftLink"("guildId", "minecraftUuid");

-- AddForeignKey
ALTER TABLE "MinecraftLink" ADD CONSTRAINT "MinecraftLink_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
