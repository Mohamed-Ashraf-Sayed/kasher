import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../db.js';
import { HttpError } from './http.js';

export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'STOCK';

export interface AuthUser {
  id: string;
  name: string;
  role: Role;
}

/**
 * What each part of the system needs. Routes ask for a capability, never for a role,
 * so adding a role is one line in the table below.
 */
export type Capability =
  | 'sell' // cashier screen, shifts, online orders, customers
  | 'catalog' // create and edit models, stock counts, Excel, tag printing
  | 'purchasing' // suppliers and purchase invoices
  | 'reports' // profit, expenses, audit log, everyone's shifts
  | 'shipping' // carriers, price table, cash settlements
  | 'treasury' // the safe, bank accounts and transfers between them
  | 'settings' // store settings, staff accounts, integrations, coupons, backups
  | 'unlimited' // no discount cap, may always refund and cancel, sees the expected till cash
  | 'cost'; // sees cost prices

const capabilities: Record<Role, Capability[]> = {
  ADMIN: ['sell', 'catalog', 'purchasing', 'reports', 'shipping', 'treasury', 'settings', 'unlimited', 'cost'],
  // Runs the shop day to day, but cannot touch accounts, integrations or backups.
  MANAGER: ['sell', 'catalog', 'purchasing', 'reports', 'shipping', 'treasury', 'unlimited', 'cost'],
  CASHIER: ['sell'],
  // Stock keeper: counts goods and keeps the catalogue, never sells and never sees what a piece cost.
  STOCK: ['catalog'],
};

export const capabilitiesOf = (role: Role) => capabilities[role];
export const can = (user: AuthUser | undefined, capability: Capability) => Boolean(user && capabilities[user.role].includes(capability));

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      rawBody?: Buffer;
    }
  }
}

const secret = process.env.JWT_SECRET;
if (!secret) throw new Error('JWT_SECRET is not set');

export const signToken = (user: AuthUser) => jwt.sign(user, secret, { expiresIn: '12h' });

/** Checks the token, then the account itself: a stopped or deleted user is out at once, not when the token expires. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'سجّل الدخول أولاً');
  let userId: string;
  try {
    userId = (jwt.verify(header.slice(7), secret) as AuthUser).id;
  } catch {
    throw new HttpError(401, 'انتهت الجلسة، سجّل الدخول من جديد');
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, active: true } });
  if (!user?.active) throw new HttpError(401, 'الحساب ده موقوف أو اتمسح — سجّل الدخول من جديد');
  req.user = { id: user.id, name: user.name, role: user.role };
  next();
};

const refusals: Record<Capability, string> = {
  sell: 'حسابك مش مسموح له بالبيع',
  catalog: 'تعديل الموديلات والمخزون محتاج مسؤول الجرد أو مدير',
  purchasing: 'المشتريات محتاجة مدير',
  reports: 'التقارير محتاجة مدير',
  shipping: 'إدارة شركات الشحن محتاجة مدير',
  treasury: 'الخزنة والبنك محتاجين مدير',
  settings: 'الصلاحية دي لصاحب المحل فقط',
  unlimited: 'محتاجة مدير',
  cost: 'محتاجة مدير',
};

/** Guard a route (or a path prefix) by capability. Must run after requireAuth. */
export const requireCan =
  (capability: Capability): RequestHandler =>
  (req, _res, next) => {
    if (!can(req.user, capability)) throw new HttpError(403, refusals[capability]);
    next();
  };
