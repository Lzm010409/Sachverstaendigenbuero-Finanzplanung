-- AlterTable
ALTER TABLE "TaxProfile" ADD COLUMN     "expectedClosing" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "settled" BOOLEAN NOT NULL DEFAULT false;
