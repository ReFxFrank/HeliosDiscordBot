-- The video editor: projects, and the files they use. New tables only.

-- CreateTable
CREATE TABLE "EditorProject" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rev" INTEGER NOT NULL DEFAULT 1,
    "doc" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditorProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorAsset" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "meta" JSONB NOT NULL,
    "stored" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditorAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorFile" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "cell" INTEGER NOT NULL DEFAULT -1,
    "from" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "size" BIGINT NOT NULL,
    "received" BIGINT NOT NULL DEFAULT 0,
    "contentType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditorFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorProjectAsset" (
    "projectId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,

    CONSTRAINT "EditorProjectAsset_pkey" PRIMARY KEY ("projectId","assetId")
);

-- CreateIndex
CREATE INDEX "EditorProject_guildId_updatedAt_idx" ON "EditorProject"("guildId", "updatedAt");

-- CreateIndex
CREATE INDEX "EditorAsset_guildId_createdAt_idx" ON "EditorAsset"("guildId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EditorFile_assetId_cell_key" ON "EditorFile"("assetId", "cell");

-- CreateIndex
CREATE INDEX "EditorProjectAsset_assetId_idx" ON "EditorProjectAsset"("assetId");

-- AddForeignKey
ALTER TABLE "EditorProject" ADD CONSTRAINT "EditorProject_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorAsset" ADD CONSTRAINT "EditorAsset_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorFile" ADD CONSTRAINT "EditorFile_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "EditorAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorProjectAsset" ADD CONSTRAINT "EditorProjectAsset_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "EditorProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorProjectAsset" ADD CONSTRAINT "EditorProjectAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "EditorAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

