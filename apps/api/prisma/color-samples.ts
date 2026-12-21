// Explicit, one-off catalogue addition. Never run as part of startup or a database reset.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/db.js';
import { createVariant, enqueueSync } from '../src/lib/stock.js';
import { buildSku, UPLOADS_DIR } from '../src/routes/products.js';

const models = [
  { code: 'VR-COLOR-TEE', ref: 'VR-1009', name: 'تيشيرت قطن — عرض الألوان', file: 'tee' },
  { code: 'VR-COLOR-SHIRT', ref: 'VR-1007', name: 'قميص أكسفورد — عرض الألوان', file: 'shirt' },
];
const colors = [
  { name: 'أزرق', hex: '#153D9B', file: 'blue' },
  { name: 'أحمر', hex: '#AC1021', file: 'red' },
];

export async function addSamples(base: string) {
  const origin = new URL(base).origin;
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const prepared = await Promise.all(models.map(async model => {
    const images = await Promise.all(colors.map(async color => {
      const bytes = await fs.readFile(new URL(`./color-samples/${model.file}-${color.file}.jpg`, import.meta.url));
      const filename = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.jpg';
      const dest = path.join(UPLOADS_DIR, filename);
      try { await fs.writeFile(dest, bytes, { flag: 'wx' }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await fs.readFile(dest)).equals(bytes)) throw error;
      }
      return origin + '/uploads/' + filename;
    }));
    return { ...model, images };
  }));
  return prisma.$transaction(async tx => {
    const added = [];
    for (const model of prepared) {
      if (await tx.product.findUnique({ where: { modelCode: model.code } })) continue;
      const ref = await tx.product.findUniqueOrThrow({ where: { modelCode: model.ref } });
      const product = await tx.product.create({ data: {
        modelCode: model.code, name: model.name, brand: 'VERO', categoryId: ref.categoryId, price: ref.price,
        description: 'نموذج لعرض الألوان بصور توضيحية مولّدة. غير متاح للبيع حاليًا.',
        images: model.images, colorImages: Object.fromEntries(colors.map((c, i) => [c.name, model.images[i]])),
      } });
      for (const [index, color] of colors.entries()) {
        for (const size of ['M', 'L', 'XL']) {
          await createVariant(tx, { productId: product.id, color: color.name, colorHex: color.hex,
            sku: buildSku(model.code, index + 1, size), size, quantity: 0 });
        }
      }
      await enqueueSync(tx, 'PUSH_PRODUCT', product.id);
      added.push(model.code);
    }
    return added;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.PUBLIC_API_URL) throw Error('PUBLIC_API_URL missing');
  addSamples(process.env.PUBLIC_API_URL).then(console.log).finally(() => prisma.$disconnect());
}
