-- CreateTable
CREATE TABLE "PortalPaymentHistory" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "financialYear" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "cin" TEXT,
  "bankReferenceNumber" TEXT,
  "assessmentYear" TEXT,
  "paymentType" TEXT,
  "amount" DECIMAL(15,2),
  "paymentDateTime" TIMESTAMP(3),
  "paymentDateTimeText" TEXT,
  "actionAvailable" BOOLEAN NOT NULL DEFAULT true,
  "rawRow" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PortalPaymentHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalPaymentHistory_companyId_financialYear_sourceKey_key"
ON "PortalPaymentHistory"("companyId", "financialYear", "sourceKey");

-- CreateIndex
CREATE INDEX "PortalPaymentHistory_companyId_financialYear_paymentDateTime_idx"
ON "PortalPaymentHistory"("companyId", "financialYear", "paymentDateTime");

-- AddForeignKey
ALTER TABLE "PortalPaymentHistory"
ADD CONSTRAINT "PortalPaymentHistory_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
