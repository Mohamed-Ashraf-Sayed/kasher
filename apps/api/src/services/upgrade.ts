import { prisma } from '../db.js';
import { ensureDefaultAccounts } from '../lib/accounts.js';

/**
 * Bring data written by an older version up to date. Safe to run on every start.
 * Invoices from before split payments get the one payment row they imply.
 */
export async function upgradeData() {
  await prisma.$executeRaw`
    INSERT INTO "SalePayment" (id, "saleId", method, amount)
    SELECT 'sp_' || s.id, s.id, s."paymentMethod", s.total
    FROM "Sale" s
    WHERE s.total > 0 AND NOT EXISTS (SELECT 1 FROM "SalePayment" p WHERE p."saleId" = s.id)`;
  await prisma.$executeRaw`UPDATE "Sale" SET "sellerId" = "cashierId" WHERE "sellerId" IS NULL`;
  await ensureDefaultAccounts();
}
