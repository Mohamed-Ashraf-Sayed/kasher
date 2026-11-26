import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../lib/auth.js';

export const carriersRouter = Router();
carriersRouter.use(requireAuth);

const carrierSchema = z.object({
  name: z.string().trim().min(2),
  code: z.string().trim().min(2).regex(/^[a-z0-9-]+$/, 'حروف إنجليزية صغيرة وأرقام فقط'),
  adapter: z.enum(['MANUAL', 'URGENT', 'JNT']).default('MANUAL'),
  active: z.boolean().default(true),
  defaultFee: z.number().min(0).default(0),
  phone: z.string().trim().nullish(),
  trackingUrlTemplate: z.string().trim().nullish(),
  apiBaseUrl: z.string().trim().nullish(),
  credentials: z.record(z.string(), z.string()).nullish(),
  notes: z.string().trim().nullish(),
});

carriersRouter.get('/carriers', async (req, res) => {
  const carriers = await prisma.carrier.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { shipments: true } } },
  });
  // API credentials are only ever sent to admins.
  const isAdmin = req.user!.role === 'ADMIN';
  res.json(carriers.map((carrier) => (isAdmin ? carrier : { ...carrier, credentials: null, apiBaseUrl: null })));
});

const toData = (body: Partial<z.infer<typeof carrierSchema>>) => ({
  ...body,
  phone: body.phone || null,
  trackingUrlTemplate: body.trackingUrlTemplate || null,
  apiBaseUrl: body.apiBaseUrl || null,
  notes: body.notes || null,
  credentials: body.credentials ?? undefined,
});

carriersRouter.post('/carriers', requireAdmin, async (req, res) => {
  const body = carrierSchema.parse(req.body);
  res.status(201).json(await prisma.carrier.create({ data: { ...toData(body), name: body.name, code: body.code } }));
});

carriersRouter.patch('/carriers/:id', requireAdmin, async (req, res) => {
  const body = carrierSchema.partial().parse(req.body);
  res.json(await prisma.carrier.update({ where: { id: String(req.params.id) }, data: toData(body) }));
});
