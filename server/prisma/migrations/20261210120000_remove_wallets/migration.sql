-- Wallet linking (Web3/SIWE) removed from the product.
-- The Telegram order source is renamed TELEGRAM_WEB3 → TELEGRAM; existing rows keep their value.

-- The CHECK constraint references the enum label, so recreate it around the rename.
ALTER TABLE "orders" DROP CONSTRAINT "orders_telegram_source_check";
ALTER TYPE "OrderSource" RENAME VALUE 'TELEGRAM_WEB3' TO 'TELEGRAM';
ALTER TABLE "orders" ADD CONSTRAINT "orders_telegram_source_check"
  CHECK (("source" = 'TELEGRAM') = ("telegramUserId" IS NOT NULL));

-- Wallets (and their indexes / constraints).
DROP TABLE "wallets";

-- Audit entries of wallet actions refer to a table that no longer exists.
DELETE FROM "audit_logs" WHERE "entityType" = 'wallet';
