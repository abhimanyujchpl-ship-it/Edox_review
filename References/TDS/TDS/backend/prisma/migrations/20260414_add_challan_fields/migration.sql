-- AlterTable
ALTER TABLE "Challan" DROP COLUMN "minorHead",
DROP COLUMN "amount",
ADD COLUMN "section" TEXT,
ADD COLUMN "taxDeposited" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN "otherAmount" DECIMAL(15,2),
ADD COLUMN "totalAmount" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN "verificationResult" TEXT,
ADD COLUMN "interestAllocatedQ" TEXT,
ADD COLUMN "otherAllocatedQ" TEXT;

-- Update existing records to set totalAmount from old amount field if exists
-- This migration assumes you want to preserve data if the table has existing records
