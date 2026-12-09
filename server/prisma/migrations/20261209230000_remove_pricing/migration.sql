-- Prices and payments are no longer handled by the platform.
-- Orders in removed statuses (QUOTED, AWAITING_PAYMENT, PAID) go back to REVIEWING so an
-- admin decides the next step; history rows are mapped the same way.
UPDATE "orders" SET "status" = 'REVIEWING' WHERE "status" IN ('QUOTED', 'AWAITING_PAYMENT', 'PAID');
UPDATE "order_status_history" SET "oldStatus" = 'REVIEWING' WHERE "oldStatus" IN ('QUOTED', 'AWAITING_PAYMENT', 'PAID');
UPDATE "order_status_history" SET "newStatus" = 'REVIEWING' WHERE "newStatus" IN ('QUOTED', 'AWAITING_PAYMENT', 'PAID');

-- AlterEnum
BEGIN;
CREATE TYPE "OrderStatus_new" AS ENUM ('NEW', 'REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED', 'CANCELLED');
ALTER TABLE "public"."orders" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "orders" ALTER COLUMN "status" TYPE "OrderStatus_new" USING ("status"::text::"OrderStatus_new");
ALTER TABLE "order_status_history" ALTER COLUMN "oldStatus" TYPE "OrderStatus_new" USING ("oldStatus"::text::"OrderStatus_new");
ALTER TABLE "order_status_history" ALTER COLUMN "newStatus" TYPE "OrderStatus_new" USING ("newStatus"::text::"OrderStatus_new");
ALTER TYPE "OrderStatus" RENAME TO "OrderStatus_old";
ALTER TYPE "OrderStatus_new" RENAME TO "OrderStatus";
DROP TYPE "public"."OrderStatus_old";
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'NEW';
COMMIT;

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_pricingRuleId_fkey";

-- DropIndex
DROP INDEX "orders_paymentStatus_idx";

-- AlterTable
ALTER TABLE "materials" DROP COLUMN "pricePerGram";

-- AlterTable
ALTER TABLE "order_items" DROP COLUMN "estimatedPrice",
DROP COLUMN "estimatedWeightGrams",
DROP COLUMN "finalPrice",
DROP COLUMN "pricePerGramSnapshot",
DROP COLUMN "pricingBreakdown";

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "currency",
DROP COLUMN "estimatedPrice",
DROP COLUMN "finalPrice",
DROP COLUMN "paymentStatus",
DROP COLUMN "priceConfirmedAt",
DROP COLUMN "pricingRuleId";

-- DropTable
DROP TABLE "pricing_rules";

-- DropEnum
DROP TYPE "PaymentStatus";


-- Colors no longer carry a price surcharge.
UPDATE "materials" SET "colors" = COALESCE((SELECT jsonb_agg(c - 'surchargePercent') FROM jsonb_array_elements("colors") c), '[]'::jsonb);
