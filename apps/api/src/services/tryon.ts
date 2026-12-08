import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../db.js';
import { HttpError } from '../lib/http.js';
import { getSetting, type TryOnSettings } from '../lib/settings.js';
import { UPLOADS_DIR } from '../routes/products.js';
import { lookSlot, type LookSlot } from '../routes/showroom.js';

/**
 * The outfit a customer put together, pictured on one model. The product photos go to an image
 * service with a description of who wears what; the picture that comes back is saved, so a set
 * that was pictured once is served from disk from then on.
 */

const LOOKS_DIR = path.join(UPLOADS_DIR, 'looks');
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const WEAR_ORDER: LookSlot[] = ['suit', 'layer', 'top', 'bottom', 'shoes', 'extra'];
const SLOT_NAMES: Record<LookSlot, string> = { suit: 'suit', layer: 'jacket worn open over the top', top: 'shirt or top', bottom: 'trousers or shorts', shoes: 'shoes', extra: 'accessory' };

const serviceUrl = () => process.env.TRYON_API_URL ?? 'https://generativelanguage.googleapis.com/v1beta/interactions';

interface Worn {
  id: string;
  slot: LookSlot;
  name: string;
  image: string;
}

const running = new Map<string, Promise<string>>();

function mimeOf(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

/** A product photo as bytes: straight from disk when this server holds it, over the network otherwise. */
async function photoBytes(url: string) {
  const local = url.match(/\/uploads\/([a-f0-9]{24}\.(?:jpg|png|webp))$/)?.[1];
  let bytes: Buffer | null = null;
  if (local) bytes = await fs.readFile(path.join(UPLOADS_DIR, local)).catch(() => null);
  if (!bytes) {
    if (!/^https?:\/\//.test(url)) throw new HttpError(422, 'صورة إحدى القطع غير متاحة');
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!response?.ok) throw new HttpError(422, 'صورة إحدى القطع غير متاحة');
    bytes = Buffer.from(await response.arrayBuffer());
  }
  const mime = mimeOf(bytes);
  if (!mime || bytes.length > MAX_PHOTO_BYTES) throw new HttpError(422, 'صورة إحدى القطع غير صالحة للعرض على الموديل');
  return { mime, data: bytes.toString('base64') };
}

function prompt(pieces: Worn[], figure: TryOnSettings['figure']) {
  const list = pieces.map((piece, index) => `Image ${index + 1}: the ${SLOT_NAMES[piece.slot]}.`).join(' ');
  return [
    `A full-length studio fashion photograph of one adult ${figure === 'woman' ? 'female' : 'male'} model, standing, facing the camera, head to feet in frame, on a plain light grey seamless background with soft even light.`,
    `The model wears exactly the garments in the reference images, all together as one outfit. ${list}`,
    'Reproduce each garment faithfully: the same colour, fabric, pattern, cut, collar, buttons and pockets as in its reference image. Do not restyle or replace any of them.',
    pieces.some((piece) => piece.slot === 'shoes') ? '' : 'Add plain neutral shoes that suit the outfit.',
    pieces.some((piece) => piece.slot === 'bottom' || piece.slot === 'suit') ? '' : 'Add plain neutral trousers that suit the outfit.',
    pieces.some((piece) => piece.slot === 'top' || piece.slot === 'suit') ? '' : 'Add a plain white t-shirt.',
    'No text, no logos added, no watermark, no other people, no props.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The picture in the service's answer, wherever it put it. */
function pictureIn(answer: any): string | null {
  if (typeof answer?.output_image?.data === 'string') return answer.output_image.data;
  for (const step of answer?.steps ?? []) {
    for (const block of step?.content ?? []) {
      if (block?.type === 'image' && typeof block.data === 'string') return block.data;
    }
  }
  return null;
}

async function generate(pieces: Worn[], settings: TryOnSettings) {
  const photos = await Promise.all(pieces.map((piece) => photoBytes(piece.image)));
  let response: Response;
  try {
    response = await fetch(serviceUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.apiKey, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model: settings.model,
        input: [{ type: 'text', text: prompt(pieces, settings.figure) }, ...photos.map((photo) => ({ type: 'image', mime_type: photo.mime, data: photo.data }))],
        response_format: { type: 'image', aspect_ratio: '3:4', image_size: '1K' },
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new HttpError(502, 'خدمة الصور لا ترد الآن');
  }
  const answer: any = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('try-on service refused', response.status, answer?.error?.message ?? '');
    throw new HttpError(502, response.status === 401 || response.status === 403 ? 'مفتاح خدمة الصور غير مقبول' : 'تعذر تجهيز صورة الطقم الآن');
  }
  const data = pictureIn(answer);
  const bytes = data ? Buffer.from(data, 'base64') : null;
  const mime = bytes && mimeOf(bytes);
  if (!bytes || !mime) throw new HttpError(502, 'خدمة الصور لم ترجع صورة');
  return { bytes, extension: mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg' };
}

/**
 * The picture of these pieces worn together, as a path under the server's own address.
 * One piece per place in the outfit; a piece without a photo cannot be pictured.
 */
export async function lookImage(ids: string[]): Promise<string> {
  const settings = await getSetting('tryon');
  if (!settings.enabled || !settings.apiKey) throw new HttpError(404, 'عرض الطقم على موديل غير مفعّل');

  const products = await prisma.product.findMany({ where: { id: { in: ids }, active: true }, include: { category: { include: { parent: true } } } });
  if (products.length !== new Set(ids).size) throw new HttpError(404, 'إحدى القطع غير موجودة');
  const pieces: Worn[] = products
    .map((product) => {
      const section = product.category?.parent?.name ?? product.category?.name;
      return { id: product.id, name: product.name, image: product.images[0] ?? '', slot: lookSlot(product.category?.parent ? product.category.name : null, section) };
    })
    .sort((a, b) => WEAR_ORDER.indexOf(a.slot) - WEAR_ORDER.indexOf(b.slot) || a.id.localeCompare(b.id));
  if (new Set(pieces.map((piece) => piece.slot)).size !== pieces.length) throw new HttpError(400, 'قطعة واحدة من كل نوع في الطقم');
  if (pieces.some((piece) => !piece.image)) throw new HttpError(422, 'إحدى القطع ليست لها صورة');

  const key = crypto
    .createHash('sha256')
    .update(JSON.stringify([settings.model, settings.figure, pieces.map((piece) => [piece.id, piece.image])]))
    .digest('hex')
    .slice(0, 32);
  const saved = await prisma.lookImage.findUnique({ where: { key } });
  if (saved) return saved.image;

  const already = running.get(key);
  if (already) return already;
  if (running.size >= 3) throw new HttpError(429, 'يجري تجهيز صور أخرى، حاول بعد لحظات');
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if ((await prisma.lookImage.count({ where: { createdAt: { gte: start } } })) + running.size >= settings.dailyLimit) {
    throw new HttpError(429, 'اكتمل عدد صور اليوم، الطقم معروض بصور القطع');
  }

  const work = (async () => {
    const { bytes, extension } = await generate(pieces, settings);
    const image = `/uploads/looks/${key}.${extension}`;
    await fs.mkdir(LOOKS_DIR, { recursive: true });
    await fs.writeFile(path.join(LOOKS_DIR, `${key}.${extension}`), bytes);
    await prisma.lookImage.upsert({ where: { key }, create: { key, productIds: pieces.map((piece) => piece.id), image }, update: { image } });
    return image;
  })();
  running.set(key, work);
  try {
    return await work;
  } finally {
    running.delete(key);
  }
}
