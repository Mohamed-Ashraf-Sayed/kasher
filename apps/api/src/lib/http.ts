import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} غير موجود`);

/** Round to 2 decimals to keep money arithmetic stable. */
export const money = (value: number) => Math.round(value * 100) / 100;

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    res.status(400).json({ error: `بيانات غير صحيحة: ${first.path.join('.')} — ${first.message}` });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    const duplicate = err.meta?.modelName === 'OnlinePosting';
    res.status(409).json({ error: duplicate ? 'العملية أو مرجع التحويل اتسجل قبل كده. راجع سجل الخزنة.' : 'القيمة دي مستخدمة قبل كده (كود أو باركود مكرر)' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'حصل خطأ غير متوقع في السيرفر' });
};
