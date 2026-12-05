-- CreateIndex
CREATE INDEX "analyze_jobs_reportHash_idx" ON "analyze_jobs"("reportHash");

-- CreateIndex
CREATE INDEX "analyze_jobs_anchorTxHash_idx" ON "analyze_jobs"("anchorTxHash");
