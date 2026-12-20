import { rememberInvoice } from '@/lib/invoice-links';
// With no address configured, the API is the same machine the page was opened from, on port 4000,
// so the system works from localhost and from another device on the shop's network alike.
export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? (typeof window === 'undefined' ? 'http://localhost:4000' : `${window.location.protocol}//${window.location.hostname}:4000`);
export const appUrl = (path: string) => `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}${path.startsWith('/') ? path : `/${path}`}`;
const TOKEN_KEY = 'vero.token';
const USER_KEY = 'vero.user';

export const session = {
  token: () => (typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY)),
  user: () => {
    if (typeof window === 'undefined') return null;
    try {
      return JSON.parse(window.localStorage.getItem(USER_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  save(token: string, user: unknown) {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  /** Sign out, and drop the data saved for offline use so the next account starts clean. */
  clear() {
    for (const key of [TOKEN_KEY, USER_KEY, 'vero.cache', 'vero.products']) window.localStorage.removeItem(key);
  },
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = session.token();
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      method: options.method ?? (options.body ? 'POST' : 'GET'),
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'السيرفر مش بيرد — اتأكد إنه شغال وجرّب تاني');
  }
  if (response.status === 401 && !path.startsWith('/auth/login')) {
    session.clear();
    rememberInvoice();
    window.location.assign(appUrl('/login'));
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'حصل خطأ غير متوقع');
  return data as T;
}

/** SWR fetcher. */
export const fetcher = <T,>(path: string) => api<T>(path);

const MAX_IMAGE_SIDE = 1600;

/** Shrink a photo in the browser first: phone pictures are far larger than a product page needs. */
async function shrinkImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new ApiError(400, `الملف «${file.name}» مش صورة مقروءة`);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  if (!blob) throw new ApiError(400, 'تعذّر تجهيز الصورة');
  return blob;
}

/** Upload one product picture and return its URL. */
export async function uploadImage(file: File): Promise<string> {
  const blob = await shrinkImage(file);
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${session.token()}` },
      body: blob,
    });
  } catch {
    throw new ApiError(0, 'السيرفر مش بيرد — اتأكد إنه شغال وجرّب تاني');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'تعذّر رفع الصورة');
  return data.url as string;
}

const AVATAR_SIDE = 320;

/** Upload a staff photo: cropped to a centred square and shrunk in the browser first. Returns the updated account. */
export async function uploadAvatar<T>(userId: string, file: File): Promise<T> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new ApiError(400, `الملف «${file.name}» مش صورة مقروءة`);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: AVATAR_SIDE, height: AVATAR_SIDE });
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new ApiError(400, 'تعذّر تجهيز الصورة');
  const response = await fetch(`${API_URL}/api/users/${userId}/avatar`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${session.token()}` },
    body: blob,
  }).catch(() => null);
  if (!response) throw new ApiError(0, 'السيرفر مش بيرد — اتأكد إنه شغال وجرّب تاني');
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'تعذّر رفع الصورة');
  return data as T;
}

const authHeader = (): Record<string, string> => ({ Authorization: `Bearer ${session.token()}` });

/** Fetch a file that needs the session (an Excel export) and hand it to the browser to save. */
export async function download(path: string, filename: string) {
  const response = await fetch(`${API_URL}/api${path}`, { headers: authHeader() }).catch(() => null);
  if (!response) throw new ApiError(0, 'السيرفر مش بيرد — اتأكد إنه شغال وجرّب تاني');
  if (!response.ok) throw new ApiError(response.status, (await response.json().catch(() => ({}))).error ?? 'تعذّر تنزيل الملف');
  const url = URL.createObjectURL(await response.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  URL.revokeObjectURL(url);
}

/** Send a file as the request body (an Excel import). Errors carry the per-row details. */
export async function uploadFile<T>(path: string, file: File, contentType: string): Promise<T> {
  const response = await fetch(`${API_URL}/api${path}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': contentType }, body: file }).catch(() => null);
  if (!response) throw new ApiError(0, 'السيرفر مش بيرد — اتأكد إنه شغال وجرّب تاني');
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new ApiError(response.status, data.error ?? 'تعذّر رفع الملف'), { details: data.details as string[] | undefined });
  return data as T;
}
