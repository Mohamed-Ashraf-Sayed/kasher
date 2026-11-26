import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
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

export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'سجّل الدخول أولاً');
  try {
    const { id, name, role } = jwt.verify(header.slice(7), secret) as AuthUser;
    req.user = { id, name, role };
  } catch {
    throw new HttpError(401, 'انتهت الجلسة، سجّل الدخول من جديد');
  }
  next();
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'ADMIN') throw new HttpError(403, 'الصلاحية دي للمدير فقط');
  next();
};
