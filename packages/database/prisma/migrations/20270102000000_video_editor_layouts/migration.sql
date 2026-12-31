-- Layouts made in the video editor. A new table only.

-- CreateTable
CREATE TABLE "EditorLayout" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shape" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "main" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditorLayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EditorLayout_guildId_createdAt_idx" ON "EditorLayout"("guildId", "createdAt");

-- AddForeignKey
ALTER TABLE "EditorLayout" ADD CONSTRAINT "EditorLayout_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild"("id") ON DELETE CASCADE ON UPDATE CASCADE;
