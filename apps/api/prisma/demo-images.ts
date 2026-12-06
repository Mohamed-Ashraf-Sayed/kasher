import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/db.js';
import { UPLOADS_DIR } from '../src/routes/products.js';

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo-images');

/**
 * Give the demo models their pictures: one per colour, drawn in that colour, the first is the cover.
 * Files are named `<model code>-<colour number>.jpg`; they are copied into the uploads folder
 * under the same kind of name a real upload gets, so they can be removed from the screen like any other.
 */
export async function attachDemoImages() {
  const base = (process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`).replace(/\/+$/, '');
  const files = (await fs.readdir(SOURCE)).filter((file) => file.endsWith('.jpg')).sort();
  await fs.mkdir(UPLOADS_DIR, { recursive: true });

  const byModel = new Map<string, string[]>();
  for (const file of files) {
    const name = `${crypto.createHash('sha1').update(file).digest('hex').slice(0, 24)}.jpg`;
    await fs.copyFile(path.join(SOURCE, file), path.join(UPLOADS_DIR, name));
    const code = file.replace(/-\d+\.jpg$/, '');
    byModel.set(code, [...(byModel.get(code) ?? []), `${base}/uploads/${name}`]);
  }

  let updated = 0;
  for (const [modelCode, images] of byModel) {
    updated += (await prisma.product.updateMany({ where: { modelCode }, data: { images } })).count;
  }
  return updated;
}

// Run on its own (`npm run db:demo-images`) to add the pictures without reseeding.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  attachDemoImages()
    .then((count) => console.log(`Pictures attached to ${count} models`))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
