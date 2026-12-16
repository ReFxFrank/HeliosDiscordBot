-- AlterTable
ALTER TABLE "TwitchAccount" ADD COLUMN "guildId" TEXT;

-- CreateIndex
CREATE INDEX "TwitchAccount_guildId_idx" ON "TwitchAccount"("guildId");

-- Bind each existing broadcaster connection to the server whose Twitch
-- settings name that channel, so it keeps working without reconnecting. A
-- channel named by more than one server is left unbound: the bot then only
-- uses it while a single server claims the channel, and reconnecting binds it.
UPDATE "TwitchAccount" AS account
SET "guildId" = claim."guildId"
FROM (
    SELECT lower(trim("config"->>'channel')) AS login, min("guildId") AS "guildId", count(*) AS claims
    FROM "GuildModuleConfig"
    WHERE "module" = 'TWITCH_CHAT' AND coalesce(trim("config"->>'channel'), '') <> ''
    GROUP BY 1
) AS claim
WHERE account."id" LIKE 'broadcaster:%'
  AND account."guildId" IS NULL
  AND claim.claims = 1
  AND claim.login = lower(account."login");
