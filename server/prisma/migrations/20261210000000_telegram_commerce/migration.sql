-- CreateEnum
CREATE TYPE "OrderSource" AS ENUM ('WEBSITE', 'TELEGRAM_WEB3');

-- CreateEnum
CREATE TYPE "TelegramFlowState" AS ENUM ('IDLE', 'ENTERING_NAME', 'ENTERING_EMAIL', 'ENTERING_PHONE', 'WAITING_FOR_MODEL', 'SELECTING_MATERIAL', 'SELECTING_COLOR', 'CONFIGURING_PRINT', 'ENTERING_QUANTITY', 'ENTERING_COMMENT', 'REVIEWING_ORDER', 'ORDER_COMPLETED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CLIENT_ORDER_STATUS';

-- AlterTable
ALTER TABLE "clients" ALTER COLUMN "email" DROP NOT NULL;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "recipientChatId" BIGINT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "source" "OrderSource" NOT NULL DEFAULT 'WEBSITE',
ADD COLUMN     "telegramUserId" BIGINT;

-- AlterTable
ALTER TABLE "uploaded_files" ADD COLUMN     "telegramUserId" BIGINT;

-- CreateTable
CREATE TABLE "telegram_users" (
    "telegramUserId" BIGINT NOT NULL,
    "clientId" UUID NOT NULL,
    "username" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "languageCode" TEXT,
    "profileConfirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telegram_users_pkey" PRIMARY KEY ("telegramUserId")
);

-- CreateTable
CREATE TABLE "telegram_sessions" (
    "id" UUID NOT NULL,
    "telegramUserId" BIGINT NOT NULL,
    "state" "TelegramFlowState" NOT NULL DEFAULT 'IDLE',
    "temporaryData" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telegram_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_users_clientId_key" ON "telegram_users"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_sessions_telegramUserId_key" ON "telegram_sessions"("telegramUserId");

-- CreateIndex
CREATE INDEX "telegram_sessions_expiresAt_idx" ON "telegram_sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_clientId_key" ON "wallets"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_address_key" ON "wallets"("address");

-- CreateIndex
CREATE INDEX "orders_source_idx" ON "orders"("source");

-- CreateIndex
CREATE INDEX "orders_telegramUserId_createdAt_idx" ON "orders"("telegramUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "telegram_users" ADD CONSTRAINT "telegram_users_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_sessions" ADD CONSTRAINT "telegram_sessions_telegramUserId_fkey" FOREIGN KEY ("telegramUserId") REFERENCES "telegram_users"("telegramUserId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Manual constraints
-- A Telegram order always records the Telegram account that placed it (and only those do).
ALTER TABLE "orders" ADD CONSTRAINT "orders_telegram_source_check"
  CHECK (("source" = 'TELEGRAM_WEB3') = ("telegramUserId" IS NOT NULL));
-- Addresses are stored EIP-55 checksummed; uniqueness must also hold case-insensitively.
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_address_format_check" CHECK ("address" ~ '^0x[0-9a-fA-F]{40}$');
CREATE UNIQUE INDEX "wallets_address_lower_key" ON "wallets" (lower("address"));
