-- CreateTable
CREATE TABLE "ScenarioPlannedItem" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "recurrence" "Recurrence" NOT NULL DEFAULT 'MONTHLY',
    "interval" INTEGER NOT NULL DEFAULT 1,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "categoryId" TEXT,
    "replacesId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScenarioPlannedItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScenarioPlannedItem_scenarioId_idx" ON "ScenarioPlannedItem"("scenarioId");

-- AddForeignKey
ALTER TABLE "ScenarioPlannedItem" ADD CONSTRAINT "ScenarioPlannedItem_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioPlannedItem" ADD CONSTRAINT "ScenarioPlannedItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScenarioPlannedItem" ADD CONSTRAINT "ScenarioPlannedItem_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "PlannedItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
