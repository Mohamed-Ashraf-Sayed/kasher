import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../db.js';
import { HttpError } from './http.js';

export interface AuthUser {
  id: string;
  name: string;
  role: 'ADMIN' | 'CASHIER';
}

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

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'ADMIN') throw new HttpError(403, 'الصلاحية دي للمدير فقط');
  next();
};
