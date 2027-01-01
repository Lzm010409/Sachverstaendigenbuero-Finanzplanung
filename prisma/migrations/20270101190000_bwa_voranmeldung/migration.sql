-- AlterTable
ALTER TABLE "BwaReport" ADD COLUMN     "rows" JSONB,
ADD COLUMN     "vatInput" INTEGER,
ADD COLUMN     "vatNextPrepayment" INTEGER,
ADD COLUMN     "vatOutput" INTEGER,
ADD COLUMN     "vatPayable" INTEGER,
ADD COLUMN     "vatPrepaymentDeducted" INTEGER NOT NULL DEFAULT 0;
