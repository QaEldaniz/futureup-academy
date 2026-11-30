-- FutureMart: SRS modules needed by the bug catalog (pay step, reservations, roles, refunds, cart promos, log levels).
-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('buyer', 'seller_admin', 'support');

-- AlterEnum (keep existing rows: paid -> succeeded)
ALTER TYPE "PaymentStatus" RENAME VALUE 'paid' TO 'succeeded';

-- DropForeignKey
ALTER TABLE "carts" DROP CONSTRAINT "carts_promoCodeId_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_districtId_fkey";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "firstName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lastName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'buyer';

-- AlterTable
ALTER TABLE "slot_loads" ADD COLUMN     "district" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "priceChangedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "stock" ADD COLUMN     "reserved" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "carts" DROP COLUMN "promoCodeId";

-- AlterTable
ALTER TABLE "cart_items" ADD COLUMN     "seenPrice" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "promo_redemptions" ALTER COLUMN "userId" DROP NOT NULL,
ALTER COLUMN "orderId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliveryMethod" TEXT NOT NULL DEFAULT 'courier',
ADD COLUMN     "recipientName" TEXT,
ADD COLUMN     "recipientPhone" TEXT,
ALTER COLUMN "number" SET DATA TYPE TEXT,
ALTER COLUMN "districtId" DROP NOT NULL,
ALTER COLUMN "zone" DROP NOT NULL,
ALTER COLUMN "street" DROP NOT NULL,
ALTER COLUMN "slotDate" DROP NOT NULL,
ALTER COLUMN "slotWindow" DROP NOT NULL;

-- AlterTable
ALTER TABLE "order_status_history" ADD COLUMN     "actorId" TEXT,
ADD COLUMN     "actorRole" TEXT;

-- AlterTable
ALTER TABLE "request_logs" ADD COLUMN     "level" TEXT NOT NULL DEFAULT 'INFO',
ADD COLUMN     "message" TEXT;

-- CreateTable
CREATE TABLE "cart_promos" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "promoCodeId" TEXT NOT NULL,
    "discount" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cart_promos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" TEXT,
    "actorRole" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cart_promos_tenantId_cartId_idx" ON "cart_promos"("tenantId", "cartId");

-- CreateIndex
CREATE INDEX "refunds_tenantId_orderId_idx" ON "refunds"("tenantId", "orderId");

-- AddForeignKey
ALTER TABLE "cart_promos" ADD CONSTRAINT "cart_promos_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_promos" ADD CONSTRAINT "cart_promos_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_promos" ADD CONSTRAINT "cart_promos_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "promo_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


