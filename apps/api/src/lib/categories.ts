import type { Prisma } from '@prisma/client';
import { HttpError } from './http.js';

/** What joins the names in a classification's path. */
export const PATH_SEP = ' / ';

export const withCategory = { include: { parent: true } } as const;

type Tx = Prisma.TransactionClient;

/** The classification at the end of these names, section first; every level missing on the way is created. */
export async function categoryAt(tx: Tx, names: string[]) {
  type Node = { id: string; path: string };
  let parent = null as Node | null;
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const above: Node | null = parent;
    const found: Node | null = await tx.category.findFirst({ where: { parentId: above?.id ?? null, name }, select: { id: true, path: true } });
    parent =
      found ??
      (await tx.category.create({
        data: { name, parentId: above?.id, path: above ? `${above.path}${PATH_SEP}${name}` : name, sort: await tx.category.count({ where: { parentId: above?.id ?? null } }) },
        select: { id: true, path: true },
      }));
  }
  return parent?.id ?? null;
}

/**
 * Where a model goes, from what a screen sent: a classification picked from the tree, a full path typed with slashes,
 * or the older pair of section and classification names.
 */
export async function resolveCategory(tx: Tx, input: { categoryId?: string | null; category?: string | null; section?: string | null }) {
  if (input.categoryId) {
    if (!(await tx.category.findUnique({ where: { id: input.categoryId }, select: { id: true } }))) throw new HttpError(400, 'التصنيف غير موجود');
    return input.categoryId;
  }
  const name = input.category?.trim();
  if (name?.includes('/')) return categoryAt(tx, name.split('/'));
  if (input.section) return categoryAt(tx, [input.section, name && name !== input.section ? name : '']);
  if (!name) return null;
  // A bare name: the shallowest classification already called that, else a new section.
  const known = await tx.category.findMany({ where: { name }, select: { id: true, path: true } });
  return known.sort((a, b) => a.path.length - b.path.length)[0]?.id ?? categoryAt(tx, [name]);
}

/** Section and the level under it: what reports and filters group by, however deep the model sits. */
export const categoryLabel = (category: { name: string; path: string } | null | undefined) =>
  category ? category.path.split(PATH_SEP).slice(0, 2).join(PATH_SEP) || category.name : null;

/**
 * Where a model sits, for the online store: the section (top level), the kind under it, and the full path.
 * A model filed deep in the tree (shirts / cotton / slim / … / two pockets) still shows under "shirts" and "cotton".
 */
export function storeCategory(category: { name: string; path?: string | null; parent?: { name: string } | null } | null | undefined) {
  if (!category) return { section: null, category: null, path: null };
  const parts = (category.path || (category.parent ? `${category.parent.name}${PATH_SEP}${category.name}` : category.name)).split(PATH_SEP);
  return { section: parts[0], category: parts[1] ?? parts[0], path: parts.join(PATH_SEP) };
}
