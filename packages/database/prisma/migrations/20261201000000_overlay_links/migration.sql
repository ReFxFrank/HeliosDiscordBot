-- CreateTable
CREATE TABLE "OverlayLink" (
    "guildId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OverlayLink_pkey" PRIMARY KEY ("guildId","purpose")
);

-- AddForeignKey
ALTER TABLE "OverlayLink" ADD CONSTRAINT "OverlayLink_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
