import { Router, type Request } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../lib/http.js';
import { can, capabilitiesOf, requireAuth, requireCan, signToken } from '../lib/auth.js';
import { rawImage, removeUploadedImage, saveUploadedImage } from './products.js';

export const authRouter = Router();

authRouter.post('/auth/login', async (req, res) => {
  const { email, password } = z
    .object({ email: z.string().email(), password: z.string().min(1) })
    .parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحة');
  }
  const authUser = { id: user.id, name: user.name, role: user.role };
  res.json({ token: signToken(authUser), user: { ...authUser, avatarUrl: user.avatarUrl, capabilities: capabilitiesOf(user.role) } });
});

/**
 * Quick sign-in for a demo or a local copy: one click per account, no password.
 * Off unless the server is started with QUICK_LOGIN=1 — never set it where real data lives.
 */
const quickLogin = () => process.env.QUICK_LOGIN === '1';

authRouter.get('/auth/quick', async (_req, res) => {
  if (!quickLogin()) return void res.json([]);
  res.json(await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { createdAt: 'asc' } }));
});

authRouter.post('/auth/quick', async (req, res) => {
  if (!quickLogin()) throw new HttpError(404, 'الدخول السريع مقفول');
  const { userId } = z.object({ userId: z.string().min(1) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.active) throw new HttpError(404, 'الحساب ده مش موجود');
  const authUser = { id: user.id, name: user.name, role: user.role };
  res.json({ token: signToken(authUser), user: { ...authUser, avatarUrl: user.avatarUrl, capabilities: capabilitiesOf(user.role) } });
});

authRouter.get('/auth/me', requireAuth, async (req, res) => {
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { avatarUrl: true } });
  res.json({ user: { ...req.user, avatarUrl: me.avatarUrl, capabilities: capabilitiesOf(req.user!.role) } });
});

const publicUser = { id: true, name: true, email: true, role: true, active: true, avatarUrl: true, commissionPercent: true, createdAt: true } as const;

/** Everyone can change their own photo; changing someone else's needs the settings permission. */
function mayEditPhoto(req: Request) {
  if (req.params.id !== req.user!.id && !can(req.user, 'settings')) throw new HttpError(403, 'تغيير صورة موظف تاني محتاج صاحب المحل');
}

authRouter.post('/users/:id/avatar', requireAuth, rawImage, async (req, res) => {
  mayEditPhoto(req);
  const before = await prisma.user.findUnique({ where: { id: String(req.params.id) }, select: { avatarUrl: true } });
  if (!before) throw new HttpError(404, 'الحساب ده مش موجود');
  const avatarUrl = await saveUploadedImage(req);
  const user = await prisma.user.update({ where: { id: String(req.params.id) }, data: { avatarUrl }, select: publicUser });
  await removeUploadedImage(before.avatarUrl);
  res.json(user);
});

authRouter.delete('/users/:id/avatar', requireAuth, async (req, res) => {
  mayEditPhoto(req);
  const before = await prisma.user.findUnique({ where: { id: String(req.params.id) }, select: { avatarUrl: true } });
  if (!before) throw new HttpError(404, 'الحساب ده مش موجود');
  const user = await prisma.user.update({ where: { id: String(req.params.id) }, data: { avatarUrl: null }, select: publicUser });
  await removeUploadedImage(before.avatarUrl);
  res.json(user);
});

authRouter.get('/users', requireAuth, requireCan('settings'), async (_req, res) => {
  res.json(await prisma.user.findMany({ select: publicUser, orderBy: { createdAt: 'asc' } }));
});

authRouter.post('/users', requireAuth, requireCan('settings'), async (req, res) => {
  const body = z
    .object({
      name: z.string().min(2),
      email: z.string().email(),
      password: z.string().min(8),
      role: z.enum(['ADMIN', 'MANAGER', 'CASHIER', 'STOCK']),
      commissionPercent: z.number().min(0).max(100).optional(),
    })
    .parse(req.body);
  const user = await prisma.user.create({
    data: {
      name: body.name,
      email: body.email.toLowerCase(),
      role: body.role,
      commissionPercent: body.commissionPercent ?? 0,
      passwordHash: await bcrypt.hash(body.password, 10),
    },
    select: publicUser,
  });
  res.status(201).json(user);
});

authRouter.patch('/users/:id', requireAuth, requireCan('settings'), async (req, res) => {
  const body = z
    .object({ active: z.boolean().optional(), password: z.string().min(8).optional(), commissionPercent: z.number().min(0).max(100).optional() })
    .parse(req.body);
  if (req.params.id === req.user!.id && body.active === false) {
    throw new HttpError(400, 'مينفعش توقف حسابك');
  }
  const user = await prisma.user.update({
    where: { id: String(req.params.id) },
    data: {
      active: body.active,
      commissionPercent: body.commissionPercent,
      passwordHash: body.password ? await bcrypt.hash(body.password, 10) : undefined,
    },
    select: publicUser,
  });
  res.json(user);
});
