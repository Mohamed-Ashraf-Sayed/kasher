import { prisma } from '../db.js';
import { getSetting } from '../lib/settings.js';
import { pushCoupon, pushOrderStatus, pushRefund, pushExchange, pushReturnRequests, pushProduct, pushStock } from './woo.js';
import { closeExpiredOrders } from './orders.js';
import { backupIfDue } from './backup.js';

const MAX_ATTEMPTS = 5;
let running = false;

/** Push queued changes to the website. Failed jobs retry with a growing delay. */
export async function runSyncQueue() {
  if (running) return;
  running = true;
  try {
    const { enabled } = await getSetting('woo');
    if (!enabled) return;
    const jobs = await prisma.syncJob.findMany({
      where: { status: 'PENDING', runAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: 10,
    });
    for (const job of jobs) {
      // Mark done first so a change made while we are pushing queues a fresh job.
      const done = () => prisma.syncJob.update({ where: { id: job.id }, data: { status: 'DONE', doneAt: new Date(), lastError: null } });
      // Refunds are immutable. Keep pending until Woo acknowledges the actual record.
      if (job.type !== 'PUSH_REFUND' && job.type !== 'PUSH_EXCHANGE') await done();
      try {
        if (job.type === 'PUSH_REFUND' || job.type === 'PUSH_EXCHANGE') {
          if (job.type === 'PUSH_EXCHANGE') await pushExchange(job.targetId);
          else await pushRefund(job.targetId);
          await done();
        }
        else if (job.type === 'PUSH_PRODUCT') await pushProduct(job.targetId);
        else if (job.type === 'PUSH_IMAGES') await pushProduct(job.targetId, { withImages: true });
        else if (job.type === 'PUSH_ORDER') await pushOrderStatus(job.targetId);
        else if (job.type === 'PUSH_RETURNS') await pushReturnRequests(job.targetId);
        else if (job.type === 'PUSH_COUPON') await pushCoupon(job.targetId);
        else await pushStock(job.targetId);
      } catch (error) {
        const attempts = job.attempts + 1;
        await prisma.syncJob.update({
          where: { id: job.id },
          data: {
            attempts,
            doneAt: null,
            status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
            lastError: error instanceof Error ? error.message : String(error),
            runAt: new Date(Date.now() + 2 ** attempts * 60_000),
          },
        });
      }
    }
  } finally {
    running = false;
  }
}

export function startBackgroundJobs() {
  setInterval(() => runSyncQueue().catch(console.error), 15_000);
  setInterval(() => closeExpiredOrders().catch(console.error), 10 * 60_000);
  closeExpiredOrders().catch(console.error);
  // Daily backups are opt-in: they need pg_dump on the server and a place to keep the files.
  if (process.env.BACKUP_DIR) {
    setInterval(() => backupIfDue().catch(console.error), 60 * 60_000);
    backupIfDue().catch(console.error);
  }
}
