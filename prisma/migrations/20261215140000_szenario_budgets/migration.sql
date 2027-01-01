-- CreateTable
CREATE TABLE "ScenarioBudget" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "CategoryKind" NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "period" "BudgetPeriod" NOT NULL DEFAULT 'MONTHLY',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "categoryId" TEXT,
    "replacesId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScenarioBudget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScenarioBudget_scenarioId_idx" ON "ScenarioBudget"("scenarioId");

-- AddForeignKey
ALTER TABLE "ScenarioBudget" ADD CONSTRAINT "ScenarioBudget_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioBudget" ADD CONSTRAINT "ScenarioBudget_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioBudget" ADD CONSTRAINT "ScenarioBudget_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
