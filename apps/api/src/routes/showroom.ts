import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { getSetting } from '../lib/settings.js';
import { lookImage } from '../services/tryon.js';

/**
 * The customer's touch screen in the shop. Open without signing in, so it only ever gives what is
 * already on the price tag: name, picture, price, and which sizes are on the shelf — never counts or costs.
 */
export const showroomRouter = Router();

export type LookSlot = 'top' | 'bottom' | 'layer' | 'suit' | 'shoes' | 'extra';

const SLOT_WORDS: [LookSlot, RegExp][] = [
  ['suit', /بدل|بدلة|ترينج|طقم/],
  ['layer', /جاكيت|جواكت|بليزر|فيست|بالطو|معطف/],
  ['bottom', /بنطلون|بناطيل|جينز|شورت|تشينو/],
  ['shoes', /حذاء|أحذية|احذية|جزم|شوز|كوتشي/],
  ['top', /قميص|قمصان|تيشيرت|بولو|تريكو|بلوفر|هودي|سويت/],
];

/** Where a piece sits in an outfit, read from its classification first, then its section. */
export function lookSlot(kind: string | null | undefined, section: string | null | undefined): LookSlot {
  for (const name of [kind, section]) {
    if (!name) continue;
    const found = SLOT_WORDS.find(([, words]) => words.test(name));
    if (found) return found[0];
  }
  return 'extra';
}

showroomRouter.get('/showroom', async (_req, res) => {
  const [store, tryOn, products] = await Promise.all([
    getSetting('store'),
    getSetting('tryon'),
    prisma.product.findMany({
      where: { active: true, variants: { some: { quantity: { gt: 0 } } } },
      include: { category: { include: { parent: true } }, variants: { where: { quantity: { gt: 0 } }, orderBy: { createdAt: 'asc' } } },
      orderBy: { modelCode: 'asc' },
    }),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    store: { name: store.name },
    tryOn: tryOn.enabled && Boolean(tryOn.apiKey),
    products: products.map((product) => {
      // Section and the level under it, however deep the model sits in the tree.
      const [top, second] = (product.category?.path ?? '').split(' / ');
      const section = top || 'أخرى';
      const kind = second ?? null;
      const colors = new Map<string, { name: string; hex: string | null; sizes: string[] }>();
      for (const variant of product.variants) {
        const color = colors.get(variant.color) ?? { name: variant.color, hex: variant.colorHex, sizes: [] };
        if (!color.sizes.includes(variant.size)) color.sizes.push(variant.size);
        colors.set(variant.color, color);
      }
      return {
        id: product.id,
        modelCode: product.modelCode,
        name: product.name,
        section,
        kind,
        slot: lookSlot(kind, section),
        price: Number(product.salePrice ?? product.price),
        oldPrice: product.salePrice ? Number(product.price) : null,
        image: product.images[0] ?? null,
        colors: [...colors.values()],
      };
    }),
  });
});

/** The chosen pieces pictured together on one model. Slow the first time a set is asked for, instant after. */
showroomRouter.post('/showroom/look', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(5) }).parse(req.body);
  const image = await lookImage([...new Set(ids)]);
  const base = process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`;
  res.json({ image: `${base.replace(/\/+$/, '')}${image}` });
});
