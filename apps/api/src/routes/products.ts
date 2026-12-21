import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '../db.js';
import { HttpError, notFound } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { createVariant, enqueueSync, moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';
import type { AuthUser } from '../lib/auth.js';
import { PATH_SEP, resolveCategory, withCategory } from '../lib/categories.js';

/** Cost prices are the owner's business: cashiers never receive them. */
const forRole = <T extends { costPrice: unknown }>(product: T, user: AuthUser) =>
  can(user, 'cost') ? product : { ...product, costPrice: null };

export const productsRouter = Router();
productsRouter.use(requireAuth);

const cellSchema = z.object({
  color: z.string().trim().min(1),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(),
  size: z.string().trim().min(1),
  quantity: z.number().int().min(0),
});

const productFields = {
  name: z.string().trim().min(2),
  description: z.string().trim().nullish(),
  /** The classification («قمصان كتان»). */
  category: z.string().trim().nullish(),
  categoryId: z.string().trim().nullish(),
  /** The section the classification sits under («قمصان»). */
  section: z.string().trim().nullish(),
  price: z.number().positive(),
  salePrice: z.number().positive().nullish(),
  costPrice: z.number().min(0).nullish(),
  /** Website price when it differs from the shop; empty follows the shop. */
  webPrice: z.number().positive().nullish(),
  colorImages: z.record(z.string().trim().min(1), z.string().url()).optional(),
  images: z.array(z.string().url()).max(12).optional(),
  brand: z.string().trim().max(40).nullish(),
  season: z.string().trim().max(40).nullish(),
  /** Reorder when a piece of this model drops to this many; empty uses the shop-wide level. */
  reorderLevel: z.number().int().min(0).max(999).nullish(),
};

function checkedPhotos(photos: Record<string, string>, colors: string[], images: string[]) {
  for (const [color, url] of Object.entries(photos)) {
    if (!colors.includes(color) || !images.includes(url)) throw new HttpError(400, 'اختار صورة من صور الموديل لكل لون موجود');
  }
  return photos;
}

const variantOrder: Prisma.VariantOrderByWithRelationInput[] = [{ color: 'asc' }, { createdAt: 'asc' }];

const categoryId = (tx: Prisma.TransactionClient, body: { categoryId?: string | null; category?: string | null; section?: string | null }) => resolveCategory(tx, body);

/** SKU = model code + colour number + size, e.g. VR-1042-02-XL. Stays ASCII for barcode printers. */
export function buildSku(modelCode: string, colorIndex: number, size: string) {
  const sizePart = size.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'OS';
  return `${modelCode}-${String(colorIndex).padStart(2, '0')}-${sizePart}`;
}

export const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR ?? 'uploads');

// File type is decided by the bytes themselves, never by the name or header the browser sent.
const imageSignatures: [string, (bytes: Buffer) => boolean][] = [
  ['jpg', (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff],
  ['png', (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['webp', (bytes) => bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'],
];

/** Save an uploaded picture (raw image bytes as the request body) and return its public URL. */
export async function saveUploadedImage(req: Request) {
  const bytes = req.body;
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) throw new HttpError(400, 'ارفع صورة JPG أو PNG أو WebP');
  const extension = imageSignatures.find(([, matches]) => matches(bytes))?.[0];
  if (!extension) throw new HttpError(400, 'الملف ده مش صورة JPG أو PNG أو WebP');
  const name = `${crypto.randomBytes(12).toString('hex')}.${extension}`;
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  await fs.writeFile(path.join(UPLOADS_DIR, name), bytes);
  const base = process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/+$/, '')}/uploads/${name}`;
}

/** Delete a picture this server saved earlier; anything else (an outside URL) is left alone. */
export async function removeUploadedImage(url: string | null | undefined) {
  const name = url?.match(/\/uploads\/([a-f0-9]{24}\.(?:jpg|png|webp))$/)?.[1];
  if (name) await fs.rm(path.join(UPLOADS_DIR, name), { force: true });
}

export const rawImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '6mb' });

/** Upload one product picture. Returns its public URL. */
productsRouter.post('/uploads', requireCan('catalog'), rawImage, async (req, res) => {
  res.status(201).json({ url: await saveUploadedImage(req) });
});

productsRouter.get('/categories', async (_req, res) => {
  res.json(await prisma.category.findMany({ select: { id: true, name: true, parentId: true, path: true, sort: true }, orderBy: [{ sort: 'asc' }, { name: 'asc' }] }));
});

/** The brands and seasons in use, for the filters and for suggestions while typing. */
productsRouter.get('/products/facets', async (_req, res) => {
  const [brands, seasons] = await Promise.all([
    prisma.product.findMany({ where: { active: true, brand: { not: null } }, distinct: ['brand'], select: { brand: true }, orderBy: { brand: 'asc' } }),
    prisma.product.findMany({ where: { active: true, season: { not: null } }, distinct: ['season'], select: { season: true }, orderBy: { season: 'asc' } }),
  ]);
  res.json({ brands: brands.map((row) => row.brand), seasons: seasons.map((row) => row.season) });
});

const categoryBody = z.object({ name: z.string().trim().min(1).max(60).refine((name) => !name.includes('/'), 'الاسم لا يحتوي على /'), parentId: z.string().nullish() });

/** A new classification under the one named, or a new section. */
productsRouter.post('/categories', requireCan('catalog'), async (req, res) => {
  const { name, parentId } = categoryBody.parse(req.body);
  const parent = parentId ? await prisma.category.findUnique({ where: { id: parentId } }) : null;
  if (parentId && !parent) throw notFound('التصنيف الأب غير موجود');
  if (await prisma.category.findFirst({ where: { parentId: parent?.id ?? null, name } })) throw new HttpError(409, 'التصنيف موجود بالفعل في هذا المكان');
  const created = await prisma.category.create({
    data: { name, parentId: parent?.id, path: parent ? `${parent.path}${PATH_SEP}${name}` : name, sort: await prisma.category.count({ where: { parentId: parent?.id ?? null } }) },
    include: { parent: true },
  });
  await audit(prisma, req.user, 'category.create', `تصنيف جديد: ${created.path}`);
  res.status(201).json(created);
});

/** Rename a classification; every path under it follows. */
productsRouter.patch('/categories/:id', requireCan('catalog'), async (req, res) => {
  const { name } = categoryBody.pick({ name: true }).parse(req.body);
  const category = await prisma.category.findUnique({ where: { id: String(req.params.id) } });
  if (!category) throw notFound('التصنيف غير موجود');
  if (await prisma.category.findFirst({ where: { parentId: category.parentId, name, NOT: { id: category.id } } })) throw new HttpError(409, 'التصنيف موجود بالفعل في هذا المكان');
  const path = category.path.includes(PATH_SEP) ? `${category.path.slice(0, category.path.lastIndexOf(PATH_SEP))}${PATH_SEP}${name}` : name;
  await prisma.$transaction(async (tx) => {
    const below = await tx.category.findMany({ where: { path: { startsWith: `${category.path}${PATH_SEP}` } }, select: { id: true, path: true } });
    await tx.category.update({ where: { id: category.id }, data: { name, path } });
    for (const row of below) await tx.category.update({ where: { id: row.id }, data: { path: path + row.path.slice(category.path.length) } });
  });
  await audit(prisma, req.user, 'category.rename', `تعديل تصنيف: ${category.path} ← ${path}`);
  res.json(await prisma.category.findUnique({ where: { id: category.id }, include: { parent: true } }));
});

/** Only an empty classification goes: nothing under it and no model in it. */
productsRouter.delete('/categories/:id', requireCan('catalog'), async (req, res) => {
  const category = await prisma.category.findUnique({ where: { id: String(req.params.id) }, include: { _count: { select: { children: true, products: true } } } });
  if (!category) throw notFound('التصنيف غير موجود');
  if (category._count.children > 0) throw new HttpError(409, 'تحته تصنيفات أخرى، احذفها أولًا');
  if (category._count.products > 0) throw new HttpError(409, 'عليه موديلات، انقلها لتصنيف آخر أولًا');
  await prisma.category.delete({ where: { id: category.id } });
  await audit(prisma, req.user, 'category.delete', `حذف تصنيف: ${category.path}`);
  res.status(204).end();
});

productsRouter.get('/products', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const category = String(req.query.category ?? '').trim();
  const branchId = String(req.query.categoryId ?? '').trim();
  const branch = branchId ? await prisma.category.findUnique({ where: { id: branchId }, select: { path: true } }) : null;
  const brand = String(req.query.brand ?? '').trim();
  const season = String(req.query.season ?? '').trim();
  const products = await prisma.product.findMany({
    where: {
      active: true,
      ...(category ? { category: { name: category } } : {}),
      // A classification picked from the tree takes its whole branch with it.
      ...(branch ? { category: { OR: [{ path: branch.path }, { path: { startsWith: `${branch.path}${PATH_SEP}` } }] } } : {}),
      ...(brand ? { brand } : {}),
      ...(season ? { season } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { modelCode: { contains: q, mode: 'insensitive' } },
              { brand: { contains: q, mode: 'insensitive' } },
              { variants: { some: { OR: [{ sku: { equals: q, mode: 'insensitive' } }, { barcode: q }] } } },
            ],
          }
        : {}),
    },
    include: { category: withCategory, variants: { orderBy: variantOrder } },
    orderBy: { updatedAt: 'desc' },
    take: 120,
  });
  res.json(products.map((product) => forRole(product, req.user!)));
});

/** Barcode scan: exact match on barcode or SKU. */
productsRouter.get('/variants/lookup', async (req, res) => {
  const code = String(req.query.code ?? '').trim();
  if (!code) throw new HttpError(400, 'اكتب الكود');
  const variant = await prisma.variant.findFirst({
    where: { OR: [{ barcode: code }, { sku: { equals: code, mode: 'insensitive' } }], product: { active: true } },
    include: { product: true },
  });
  if (!variant) throw notFound('الكود');
  res.json({ ...variant, product: forRole(variant.product, req.user!) });
});

productsRouter.get('/products/:id', async (req, res) => {
  const product = await prisma.product.findUnique({
    where: { id: String(req.params.id) },
    include: { category: withCategory, variants: { orderBy: variantOrder } },
  });
  if (!product) throw notFound('الموديل');
  res.json(forRole(product, req.user!));
});

productsRouter.get('/products/:id/movements', async (req, res) => {
  const movements = await prisma.stockMovement.findMany({
    where: { variant: { productId: String(req.params.id) } },
    include: { variant: { select: { color: true, size: true, sku: true } } },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  res.json(movements);
});

/** Create a whole model in one go: one code, then every colour/size cell with its quantity. */
productsRouter.post('/products', requireCan('catalog'), async (req, res) => {
  const body = z
    .object({
      modelCode: z.string().trim().min(2).regex(/^[A-Za-z0-9-]+$/, 'حروف إنجليزية وأرقام وشرطة فقط'),
      ...productFields,
      cells: z.array(cellSchema).min(1),
    })
    .parse(req.body);
  if (!can(req.user, 'cost')) body.costPrice = undefined;
  const modelCode = body.modelCode.toUpperCase();
  const colors = [...new Set(body.cells.map((cell) => cell.color))];

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        modelCode,
        name: body.name,
        description: body.description || null,
        categoryId: await categoryId(tx, body),
        price: body.price,
        salePrice: body.salePrice ?? null,
        costPrice: body.costPrice ?? null,
        webPrice: body.webPrice ?? null,
        brand: body.brand || null,
        season: body.season || null,
        reorderLevel: body.reorderLevel ?? null,
        images: body.images ?? [],
        colorImages: checkedPhotos(body.colorImages ?? {}, colors, body.images ?? []),
      },
    });
    for (const cell of body.cells) {
      const sku = buildSku(modelCode, colors.indexOf(cell.color) + 1, cell.size);
      const variant = await createVariant(tx, { productId: created.id, sku, color: cell.color, colorHex: cell.colorHex ?? null, size: cell.size });
      await moveStock(tx, { variantId: variant.id, delta: cell.quantity, reason: 'INITIAL', userId: req.user!.id });
    }
    await enqueueSync(tx, 'PUSH_PRODUCT', created.id);
    return created;
  });
  res.status(201).json(forRole(product, req.user!));
});

productsRouter.patch('/products/:id', requireCan('catalog'), async (req, res) => {
  const body = z.object(productFields).partial().extend({ active: z.boolean().optional() }).parse(req.body);
  // Someone who cannot see the cost cannot change it either: their form sends it back empty.
  if (!can(req.user, 'cost')) body.costPrice = undefined;
  const product = await prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id: String(req.params.id) } });
    if (!before) throw notFound('الموديل');
    const images = body.images ?? before.images;
    const previous = before.colorImages as Record<string, string>;
    let colorImages: Record<string, string> | undefined;
    if (body.colorImages) {
      const variants = await tx.variant.findMany({ where: { productId: before.id }, select: { color: true } });
      colorImages = checkedPhotos(body.colorImages, variants.map(v => v.color), images);
    } else if (body.images) {
      colorImages = Object.fromEntries(Object.entries(previous).filter(([, url]) => images.includes(url)));
    }
    const updated = await tx.product.update({
      where: { id: String(req.params.id) },
      data: {
        name: body.name,
        description: body.description,
        price: body.price,
        salePrice: body.salePrice,
        costPrice: body.costPrice,
        webPrice: body.webPrice,
        ...(body.brand !== undefined ? { brand: body.brand || null } : {}),
        ...(body.season !== undefined ? { season: body.season || null } : {}),
        ...(body.reorderLevel !== undefined ? { reorderLevel: body.reorderLevel } : {}),
        images: body.images,
        colorImages,
        active: body.active,
        ...(body.category !== undefined || body.section !== undefined || body.categoryId !== undefined ? { categoryId: await categoryId(tx, body) } : {}),
      },
    });
    // Send the gallery and its colour assignments together, never old photos first.
    const imagesChanged = body.images && JSON.stringify(body.images) !== JSON.stringify(before.images);
    await enqueueSync(tx, imagesChanged ? 'PUSH_IMAGES' : 'PUSH_PRODUCT', updated.id);
    const was = Number(before.salePrice ?? before.price);
    const now = Number(updated.salePrice ?? updated.price);
    if (was !== now) await audit(tx, req.user, 'product.price', `سعر ${updated.name} (${updated.modelCode}) اتغيّر من ${was} إلى ${now} ج.م`);

    return updated;
  });
  res.json(forRole(product, req.user!));
});

/**
 * Save the colour/size grid of a model. New cells become variants;
 * existing cells are set to the counted quantity (logged as a stock adjustment).
 */
productsRouter.put('/products/:id/matrix', requireCan('catalog'), async (req, res) => {
  const { cells, note } = z
    .object({ cells: z.array(cellSchema).min(1), note: z.string().trim().max(200).optional() })
    .parse(req.body);

  await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({
      where: { id: String(req.params.id) },
      include: { variants: { orderBy: { createdAt: 'asc' } } },
    });
    if (!product) throw notFound('الموديل');

    const colors = [...new Set(product.variants.map((variant) => variant.color))];
    let structureChanged = false;
    let adjusted = 0;

    for (const cell of cells) {
      const existing = product.variants.find((v) => v.color === cell.color && v.size === cell.size);
      if (existing) {
        await moveStock(tx, {
          variantId: existing.id,
          delta: cell.quantity - existing.quantity,
          reason: 'ADJUSTMENT',
          note,
          userId: req.user!.id,
        });
        if (cell.quantity !== existing.quantity) adjusted++;
        continue;
      }
      if (!colors.includes(cell.color)) colors.push(cell.color);
      const sku = buildSku(product.modelCode, colors.indexOf(cell.color) + 1, cell.size);
      const variant = await createVariant(tx, { productId: product.id, sku, color: cell.color, colorHex: cell.colorHex ?? null, size: cell.size });
      await moveStock(tx, { variantId: variant.id, delta: cell.quantity, reason: 'INITIAL', userId: req.user!.id });
      structureChanged = true;
    }
    if (structureChanged) await enqueueSync(tx, 'PUSH_PRODUCT', product.id);
    if (adjusted > 0) await audit(tx, req.user, 'stock.adjust', `جرد ${product.name} (${product.modelCode}): ${adjusted} خانة اتعدّلت`);
  });

  const product = await prisma.product.findUnique({
    where: { id: String(req.params.id) },
    include: { category: withCategory, variants: { orderBy: variantOrder } },
  });
  res.json(product);
});

/**
 * Pieces that leave the shelf without being sold: damaged, or given away.
 * They come off the stock and show in the profit report at cost.
 */
productsRouter.post('/products/:id/writeoff', requireCan('catalog'), async (req, res) => {
  const body = z
    .object({
      reason: z.enum(['DAMAGE', 'GIFT']),
      note: z.string().trim().max(200).optional(),
      items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().positive() })).min(1),
    })
    .parse(req.body);
  const pieces = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: String(req.params.id) }, include: { variants: { select: { id: true } } } });
    if (!product) throw notFound('الموديل');
    let total = 0;
    for (const item of body.items) {
      if (!product.variants.some((variant) => variant.id === item.variantId)) throw notFound('الصنف');
      await moveStock(tx, { variantId: item.variantId, delta: -item.quantity, reason: body.reason, note: body.note, userId: req.user!.id });
      total += item.quantity;
    }
    await audit(tx, req.user, 'stock.writeoff', `${body.reason === 'DAMAGE' ? 'تالف' : 'هدية'}: ${total} قطعة من ${product.name} (${product.modelCode})${body.note ? ` — ${body.note}` : ''}`);
    return total;
  });
  res.status(201).json({ pieces });
});
