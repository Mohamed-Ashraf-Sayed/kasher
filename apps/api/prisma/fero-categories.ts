/**
 * FERO STORE's own classification tree, part one: trousers, shorts and shirts, as the shop wrote it.
 * Safe to run again: what is already there is left alone, and what is missing is added.
 *
 *   npx tsx prisma/fero-categories.ts
 */
import { prisma } from '../src/db.js';
import { PATH_SEP, categoryAt } from '../src/lib/categories.js';

/** A branch: a name, and what sits under it. */
type Tree = { [name: string]: Tree };
const leaves = (...names: string[]): Tree => Object.fromEntries(names.map((name) => [name, {}]));
const under = (names: string[], below: () => Tree): Tree => Object.fromEntries(names.map((name) => [name, below()]));

const PLAIN_OR_FASHION = () => leaves('سادة', 'فاشون');
const SWEATPANTS = () => leaves('سويت بانتز إسلم', 'سويت بانتز أوفر سايز', 'سويت بانتز ستريت', 'سويت بانتز وايد ليج', 'سويت بانتز بالون فيت', 'سويت بانتز كارغو', 'سويت بانتز كومبنتر');

const TROUSERS: Tree = {
  الجينز: under(['إسلم', 'ستريت', 'بوي فريند', 'ناينتي إس (90s)', 'ريلاكسد', 'وايد ليج', 'بالون فيت', 'كارغو', 'باراشوت', 'كومبنتر'], PLAIN_OR_FASHION),
  الميلتون: under(['ميلتون', 'ميلتون إسفنجي شتوي'], SWEATPANTS),
  الجبردين: leaves('إسلم', 'ستريت', 'وايد ليج', 'كارغو', 'بيكة إسلم', 'تشينو', 'كومبنتر'),
  الكتان: leaves('ستريت', 'وايد ليج'),
  السوفت: SWEATPANTS(),
  الكلاسيك: leaves('إسلم', 'ستريت', 'وايد ليج', 'أولد ماني'),
  الرياضي: {},
  القطيفة: leaves('أوفر سايز', 'ستريت', 'وايد ليج', 'بالون فيت', 'كومبنتر'),
  'الووتر بروف': leaves('أوفر سايز', 'وايد ليج', 'كارغو', 'باراشوت', 'كومبنتر'),
};

const SHORTS: Tree = {
  الجينز: under(['إسلم', 'ستريت', 'أوفر سايز', 'وايد ليج', 'كارغو', 'كومبنتر'], PLAIN_OR_FASHION),
  الميلتون: leaves('إسلم', 'أوفر سايز', 'ستريت', 'وايد ليج', 'كارغو', 'كومبنتر'),
  الجبردين: leaves('إسلم', 'أوفر سايز', 'ستريت', 'وايد ليج', 'كارغو', 'تشينو', 'كومبنتر'),
  الكتان: leaves('ستريت', 'أوفر سايز', 'وايد ليج', 'كارغو', 'كومبنتر'),
  السوفت: leaves('إسلم', 'أوفر سايز', 'ستريت', 'وايد ليج', 'كارغو', 'تشينو', 'كومبنتر'),
  الكلاسيك: leaves('ستريت', 'وايد ليج', 'أولد ماني', 'كارغو'),
  القطيفة: leaves('إسلم', 'أوفر سايز', 'ستريت', 'وايد ليج', 'كارغو', 'تشينو', 'كومبنتر'),
};

/** Collar, then sleeve, then pockets: the same under every shirt. Broadcloth and velvet come in long sleeves only. */
function collarSleevePockets(longOnly: boolean): Tree {
  const pockets = () => leaves('بدون جيوب', 'جيب واحد', 'جيبين');
  const sleeves = (): Tree => (longOnly ? { 'كم طويل': pockets() } : { 'كم طويل': pockets(), 'نص كم': pockets() });
  return { 'نص ياقة': sleeves(), 'ياقة كاملة': sleeves() };
}

/** A printed shirt is split by where the print sits before the collar. */
function pattern(name: string, longOnly: boolean): Tree {
  if (name !== 'مطبوع') return collarSleevePockets(longOnly);
  return under(['مطبوع وش فقط', 'مطبوع ظهر فقط', 'مطبوع وش وظهر'], () => collarSleevePockets(longOnly));
}

const CUTS = ['إسلم', 'أوفر سايز', 'بوكس فيت'];
function shirts(patterns: string[], options: { longOnly?: boolean; extra?: Record<string, string[]> } = {}): Tree {
  const cut = (names: string[]): Tree => Object.fromEntries(names.map((name) => [name, pattern(name, options.longOnly ?? false)]));
  return { ...Object.fromEntries(CUTS.map((name) => [name, cut(patterns)])), ...Object.fromEntries(Object.entries(options.extra ?? {}).map(([name, names]) => [name, cut(names)])) };
}

const SHIRTS: Tree = {
  القطن: shirts(['سادة', 'مقلم', 'كاروه', 'مشجر', 'محجر', 'مطبوع']),
  الكتان: shirts(['سادة', 'مقلم', 'كاروه', 'مشجر', 'محجر', 'مطبوع']),
  الأكسفورد: shirts(['سادة']),
  الجبردين: shirts(['سادة', 'مقلم', 'مطبوع']),
  الجينز: shirts(['سادة', 'محجر', 'مطبوع', 'فاشون']),
  الساتان: shirts(['سادة', 'مقلم', 'مشجر', 'مطبوع'], { extra: { 'ساتان كلاسيك': ['سادة'] } }),
  القطيفة: shirts(['سادة', 'مقلم', 'كاروه'], { longOnly: true }),
  الليكرا: shirts(['سادة', 'مقلم']),
  الكلاسيك: shirts(['سادة']),
  الجوخ: shirts(['سادة', 'مقلم', 'كاروه'], { longOnly: true }),
  الكريب: shirts(['سادة', 'مقلم', 'كاروه']),
  السوفت: shirts(['سادة', 'مقلم']),
  الشامبراي: shirts(['سادة', 'مقلم']),
};

export const FERO_TREE: Tree = { البنطلونات: TROUSERS, الشورتات: SHORTS, القمصان: SHIRTS };

const count = (tree: Tree): number => Object.values(tree).reduce((sum, below) => sum + 1 + count(below), 0);

export async function addFeroCategories() {
  // Rows from before the tree had paths: each gets its own, section first.
  const old = await prisma.category.findMany({ where: { path: '' }, include: { parent: true } });
  for (const row of old.filter((entry) => !entry.parentId)) await prisma.category.update({ where: { id: row.id }, data: { path: row.name } });
  for (const row of old.filter((entry) => entry.parent)) await prisma.category.update({ where: { id: row.id }, data: { path: `${row.parent!.name}${PATH_SEP}${row.name}` } });

  const before = await prisma.category.count();
  const walk = async (tree: Tree, above: string[]) => {
    for (const [name, below] of Object.entries(tree)) {
      await prisma.$transaction((tx) => categoryAt(tx, [...above, name]));
      await walk(below, [...above, name]);
    }
  };
  await walk(FERO_TREE, []);
  return { expected: count(FERO_TREE), added: (await prisma.category.count()) - before };
}

if (process.argv[1]?.endsWith('fero-categories.ts')) {
  addFeroCategories()
    .then((result) => console.log(`FERO tree: ${result.expected} classifications, ${result.added} added now`))
    .finally(() => prisma.$disconnect());
}
