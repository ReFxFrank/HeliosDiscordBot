-- The video editor's collections of stickers and sounds. A new table only.

-- CreateTable
CREATE TABLE "EditorCollection" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "tab" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "items" TEXT[],
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditorCollection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EditorCollection_guildId_createdAt_idx" ON "EditorCollection"("guildId", "createdAt");

-- AddForeignKey
ALTER TABLE "EditorCollection" ADD CONSTRAINT "EditorCollection_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
