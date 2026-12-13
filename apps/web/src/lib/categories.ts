import type { Product } from './types';

/** One classification in the tree. */
export interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  sort: number;
}

const SEP = ' / ';
const parts = (product: Pick<Product, 'category'>) => (product.category?.path || product.category?.name || '').split(SEP);

/** The section a model sits in: the top of its classification, however deep it goes. */
export const sectionOf = (product: Pick<Product, 'category'>) => parts(product)[0] ?? '';

/** The level under the section (the fabric, in this shop), or the section itself when the model sits right under it. */
export const kindOf = (product: Pick<Product, 'category'>) => parts(product)[1] ?? parts(product)[0] ?? '';

/** Everything below the section, for a line under the model's name. */
export const detailOf = (product: Pick<Product, 'category'>) => parts(product).slice(1).join(SEP);
