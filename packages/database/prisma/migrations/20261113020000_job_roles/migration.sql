-- AlterEnum
ALTER TYPE "Module" ADD VALUE 'JOB_ROLES';

-- CreateTable
CREATE TABLE "GameJobSnapshot" (
    "discordId" TEXT NOT NULL,
    "linked" BOOLEAN NOT NULL,
    "jobs" JSONB NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameJobSnapshot_pkey" PRIMARY KEY ("discordId")
);

-- CreateTable
CREATE TABLE "GameJobCatalog" (
    "id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameJobCatalog_pkey" PRIMARY KEY ("id")
);
