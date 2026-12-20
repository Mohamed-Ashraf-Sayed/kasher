import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireCan } from '../lib/auth.js';
import { getSetting, setSetting } from '../lib/settings.js';
import { enqueueSync } from '../lib/stock.js';
import { importFromWoo, testConnection } from '../services/woo.js';
import { runSyncQueue } from '../services/sync.js';
import { HttpError } from '../lib/http.js';

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get('/settings/store', async (_req, res) => {
  res.json(await getSetting('store'));
});

settingsRouter.put('/settings/store', requireCan('settings'), async (req, res) => {
  const body = z
    .object({
      name: z.string().trim().min(1),
      phone: z.string().trim(),
      address: z.string().trim(),
      returnDays: z.number().int().min(0).max(90),
      lowStockThreshold: z.number().int().min(0).max(50),
      taxNumber: z.string().trim().max(40).default(''),
      vatPercent: z.number().min(0).max(50).default(0),
      monthlyTarget: z.number().min(0).default(100000),
      socialUrl: z.string().trim().max(300).default(''),
      socialLabel: z.string().trim().max(60).default(''),
      receiptNote: z.string().trim().max(160).default(''),
      receiptTitle: z.string().trim().max(24).default(''),
      fastSellPieces: z.number().int().min(1).max(500).default(5),
      lowModelPieces: z.number().int().min(0).max(500).default(5),
      staleDays: z.number().int().min(7).max(720).default(15),
    })
    .parse(req.body);
  const settings = { ...body, receiptRevision: 1 };
  await setSetting('store', settings);
  res.json(body);
});

settingsRouter.use(['/settings/woo', '/settings/tryon', '/woo', '/sync', '/api-keys'], requireCan('settings'));

async function wooView() {
  const { consumerSecret, ...rest } = await getSetting('woo');
  return { ...rest, hasConsumerSecret: Boolean(consumerSecret) };
}

settingsRouter.get('/settings/woo', async (_req, res) => {
  res.json(await wooView());
});

settingsRouter.put('/settings/woo', async (req, res) => {
  const body = z
    .object({
      enabled: z.boolean(),
      url: z.string().trim().refine((value) => value === '' || value.startsWith('https://') || (process.env.NODE_ENV !== 'production' && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(value)), 'الرابط لازم يبدأ بـ https://'),
      consumerKey: z.string().trim(),
      // Empty means "keep the saved secret".
      consumerSecret: z.string().trim().optional(),
    })
    .parse(req.body);
  const current = await getSetting('woo');
  await setSetting('woo', {
    enabled: body.enabled,
    url: body.url,
    consumerKey: body.consumerKey,
    consumerSecret: body.consumerSecret || current.consumerSecret,
    webhookSecret: current.webhookSecret || crypto.randomBytes(24).toString('hex'),
  });
  res.json(await wooView());
});

async function tryOnView() {
  const { apiKey, ...rest } = await getSetting('tryon');
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [today, saved] = await Promise.all([prisma.lookImage.count({ where: { createdAt: { gte: start } } }), prisma.lookImage.count()]);
  return { ...rest, hasApiKey: Boolean(apiKey), today, saved };
}

settingsRouter.get('/settings/tryon', async (_req, res) => {
  res.json(await tryOnView());
});

settingsRouter.put('/settings/tryon', async (req, res) => {
  const body = z
    .object({
      enabled: z.boolean(),
      // Empty means "keep the saved key".
      apiKey: z.string().trim().max(200).optional(),
      model: z.string().trim().regex(/^[a-z0-9.-]{3,60}$/, 'اسم النموذج غير صحيح'),
      figure: z.enum(['man', 'woman']),
      dailyLimit: z.number().int().min(1).max(2000),
    })
    .parse(req.body);
  const current = await getSetting('tryon');
  const apiKey = body.apiKey || current.apiKey;
  if (body.enabled && !apiKey) throw new HttpError(400, 'أدخل مفتاح خدمة الصور قبل التشغيل');
  await setSetting('tryon', { ...body, apiKey });
  res.json(await tryOnView());
});

const wooCall = async <T>(action: () => Promise<T>) => {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, error instanceof Error ? error.message : 'تعذّر الاتصال بالموقع');
  }
};

settingsRouter.post('/woo/test', async (_req, res) => {
  res.json(await wooCall(testConnection));
});

settingsRouter.post('/woo/import', async (_req, res) => {
  res.json(await wooCall(importFromWoo));
});

/** Queue every model for a full push (first-time setup, or after a long outage). */
settingsRouter.post('/woo/push-all', async (_req, res) => {
  const products = await prisma.product.findMany({ select: { id: true } });
  await prisma.$transaction(async (tx) => {
    for (const product of products) await enqueueSync(tx, 'PUSH_PRODUCT', product.id);
  });
  runSyncQueue().catch(console.error);
  res.json({ queued: products.length });
});

settingsRouter.get('/sync/jobs', async (_req, res) => {
  const [pending, failed, recent] = await Promise.all([
    prisma.syncJob.count({ where: { status: 'PENDING' } }),
    prisma.syncJob.count({ where: { status: 'FAILED' } }),
    prisma.syncJob.findMany({ orderBy: { createdAt: 'desc' }, take: 25 }),
  ]);
  res.json({ pending, failed, recent });
});

settingsRouter.post('/sync/retry', async (_req, res) => {
  const result = await prisma.syncJob.updateMany({
    where: { status: 'FAILED' },
    data: { status: 'PENDING', attempts: 0, runAt: new Date() },
  });
  runSyncQueue().catch(console.error);
  res.json({ retried: result.count });
});

const keyView = { id: true, name: true, prefix: true, active: true, lastUsedAt: true, createdAt: true } as const;

settingsRouter.get('/api-keys', async (_req, res) => {
  res.json(await prisma.apiKey.findMany({ select: keyView, orderBy: { createdAt: 'desc' } }));
});

settingsRouter.post('/api-keys', async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(2) }).parse(req.body);
  const key = `vero_${crypto.randomBytes(24).toString('hex')}`;
  const created = await prisma.apiKey.create({
    data: { name, prefix: key.slice(0, 10), keyHash: crypto.createHash('sha256').update(key).digest('hex') },
    select: keyView,
  });
  // The full key is shown once and never stored.
  res.status(201).json({ ...created, key });
});

settingsRouter.delete('/api-keys/:id', async (req, res) => {
  await prisma.apiKey.update({ where: { id: String(req.params.id) }, data: { active: false } });
  res.status(204).end();
});
