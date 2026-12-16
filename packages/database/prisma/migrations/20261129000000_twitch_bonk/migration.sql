-- CreateTable
CREATE TABLE "TwitchBonkCalibration" (
    "guildId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "modelName" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TwitchBonkCalibration_pkey" PRIMARY KEY ("guildId","modelId")
);

-- AddForeignKey
ALTER TABLE "TwitchBonkCalibration" ADD CONSTRAINT "TwitchBonkCalibration_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
