-- The video editor's Videos tab. New tables and new empty columns only.

-- AlterTable
ALTER TABLE "EditorAsset" ADD COLUMN     "vodAt" TIMESTAMP(3),
ADD COLUMN     "vodFrom" DOUBLE PRECISION,
ADD COLUMN     "vodId" TEXT,
ADD COLUMN     "vodTitle" TEXT;

-- CreateTable
CREATE TABLE "EditorProjectCard" (
    "projectId" TEXT NOT NULL,
    "picture" BYTEA,
    "pictureAt" TIMESTAMP(3),
    "exportedAt" TIMESTAMP(3),

    CONSTRAINT "EditorProjectCard_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "EditorImport" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "vodId" TEXT NOT NULL,
    "vodTitle" TEXT NOT NULL,
    "vodAt" TIMESTAMP(3) NOT NULL,
    "from" INTEGER NOT NULL,
    "length" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "clipId" TEXT,
    "message" TEXT,
    "assetId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditorImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorSettings" (
    "guildId" TEXT NOT NULL,
    "twitchOff" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "EditorSettings_pkey" PRIMARY KEY ("guildId")
);

-- CreateIndex
CREATE INDEX "EditorImport_guildId_createdAt_idx" ON "EditorImport"("guildId", "createdAt");

-- CreateIndex
CREATE INDEX "EditorAsset_guildId_vodId_idx" ON "EditorAsset"("guildId", "vodId");

-- AddForeignKey
ALTER TABLE "EditorProjectCard" ADD CONSTRAINT "EditorProjectCard_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "EditorProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorImport" ADD CONSTRAINT "EditorImport_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorSettings" ADD CONSTRAINT "EditorSettings_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
