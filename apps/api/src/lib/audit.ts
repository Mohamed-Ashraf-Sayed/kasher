import { prisma, type Tx } from '../db.js';
import type { AuthUser } from './auth.js';

/** Record a sensitive action. `summary` is a plain Arabic sentence the owner can read as-is. */
export const audit = (client: Tx | typeof prisma, user: AuthUser | undefined, action: string, summary: string) =>
  client.auditLog.create({ data: { userId: user?.id, userName: user?.name ?? 'النظام', action, summary } });
