-- /vote: game votes are polls of kind "vote". A new column with a default only.

-- AlterTable
ALTER TABLE "Poll" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'poll';
