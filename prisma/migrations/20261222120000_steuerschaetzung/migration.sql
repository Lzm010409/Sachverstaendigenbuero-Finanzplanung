-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "notInProfit" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TaxProfile" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "hebesatzPct" INTEGER NOT NULL DEFAULT 475,
    "otherIncome" INTEGER NOT NULL DEFAULT 0,
    "deductions" INTEGER NOT NULL DEFAULT 0,
    "childAllowance" INTEGER NOT NULL DEFAULT 0,
    "childBenefit" INTEGER NOT NULL DEFAULT 0,
    "withheldTax" INTEGER NOT NULL DEFAULT 0,
    "churchTaxPct" INTEGER NOT NULL DEFAULT 9,
    "splitting" BOOLEAN NOT NULL DEFAULT true,
    "incomeTaxAdjustment" INTEGER NOT NULL DEFAULT 0,
    "prepaymentIncomeTax" INTEGER NOT NULL DEFAULT 0,
    "prepaymentTradeTax" INTEGER NOT NULL DEFAULT 0,
    "profitAdjustment" INTEGER NOT NULL DEFAULT 0,
    "settlementPlannedItemId" TEXT,
    "settlementFloor" INTEGER,
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaxProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BwaReport" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "incomeYtd" INTEGER NOT NULL,
    "expensesYtd" INTEGER NOT NULL,
    "resultYtd" INTEGER NOT NULL,
    "afaYtd" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'manuell',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BwaReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxEstimate" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trigger" TEXT NOT NULL,
    "bwaMonth" INTEGER NOT NULL DEFAULT 0,
    "profitLow" INTEGER NOT NULL,
    "profitHigh" INTEGER NOT NULL,
    "incomeTaxHigh" INTEGER NOT NULL,
    "tradeTaxHigh" INTEGER NOT NULL,
    "settlementLow" INTEGER NOT NULL,
    "settlementHigh" INTEGER NOT NULL,
    "detail" JSONB NOT NULL,

    CONSTRAINT "TaxEstimate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaxProfile_year_key" ON "TaxProfile"("year");

-- CreateIndex
CREATE UNIQUE INDEX "BwaReport_year_month_key" ON "BwaReport"("year", "month");

-- CreateIndex
CREATE INDEX "TaxEstimate_year_createdAt_idx" ON "TaxEstimate"("year", "createdAt");

