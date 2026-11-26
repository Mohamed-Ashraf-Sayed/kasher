import type { APIRequestContext, Page } from '@playwright/test';
import { API } from '../playwright.config';

// Demo accounts created by apps/api/prisma/seed.ts.
export const ADMIN = { email: 'admin@vero.test', password: 'vero-admin-2026' };
export const CASHIER = { email: 'cashier@vero.test', password: 'vero-cashier-2026' };

export async function token(request: APIRequestContext, account = ADMIN) {
  const response = await request.post(`${API}/api/auth/login`, { data: account });
  return (await response.json()) as { token: string; user: unknown };
}

/** Call the API directly, to set a scene up or to check what a screen saved. */
export async function api<T = any>(request: APIRequestContext, auth: string, path: string, data?: unknown, method?: string): Promise<T> {
  const response = await request.fetch(`${API}/api${path}`, {
    method: method ?? (data === undefined ? 'GET' : 'POST'),
    headers: { authorization: `Bearer ${auth}` },
    data,
  });
  return response.json().catch(() => null);
}

/** Sign in without the form: put the session where the app keeps it. */
export async function signIn(page: Page, request: APIRequestContext, account = ADMIN) {
  const session = await token(request, account);
  await page.addInitScript(([saved]) => {
    if (window.localStorage.getItem('vero.token')) return;
    window.localStorage.setItem('vero.token', saved.token);
    window.localStorage.setItem('vero.user', JSON.stringify(saved.user));
  }, [session] as const);
  return session.token;
}

/** A piece with at least `min` in stock, straight from the catalogue. */
export async function pieceInStock(request: APIRequestContext, auth: string, min = 3, skip: string[] = []) {
  const products = await api<any[]>(request, auth, '/products');
  for (const product of products) {
    const variant = product.variants.find((candidate: any) => candidate.quantity >= min && !skip.includes(candidate.sku));
    if (variant) return { product, variant };
  }
  throw new Error('No piece with enough stock in the seeded shop');
}

export const stockOf = async (request: APIRequestContext, auth: string, sku: string) =>
  (await api(request, auth, `/variants/lookup?code=${sku}`)).quantity as number;

/** Make sure this account has an open shift, so selling is possible. */
export async function ensureShift(request: APIRequestContext, auth: string) {
  if (!(await api(request, auth, '/shifts/current'))) await api(request, auth, '/shifts/open', { openingCash: 200 });
}
