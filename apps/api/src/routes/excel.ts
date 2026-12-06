import express, { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../lib/http.js';
import { can, requireAuth, requireCan } from '../lib/auth.js';
import { createVariant, enqueueSync, moveStock } from '../lib/stock.js';
import { audit } from '../lib/audit.js';
import { buildSku } from './products.js';
import { customerStatement, supplierStatement, type Statement } from '../lib/ledger.js';

/** Excel in and out. Admin only: the files carry cost prices. */
export const excelRouter = Router();
excelRouter.use(requireAuth);
// Model files belong to whoever manages stock; the sales file is a report.
excelRouter.use(['/export/products.xlsx', '/export/products-template.xlsx', '/import'], requireCan('catalog'));
excelRouter.use('/export/sales.xlsx', requireCan('reports'));

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const productColumns = [
  { header: 'كود الموديل', key: 'modelCode', width: 16 },
  { header: 'اسم الموديل', key: 'name', width: 28 },
  { header: 'القسم', key: 'category', width: 14 },
  { header: 'سعر البيع', key: 'price', width: 12 },
  { header: 'التكلفة', key: 'cost', width: 12 },
  { header: 'اللون', key: 'color', width: 14 },
  { header: 'المقاس', key: 'size', width: 10 },
  { header: 'الكمية', key: 'quantity', width: 10 },
];

function sheet(name: string, columns: { header: string; key: string; width: number }[]) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  worksheet.columns = columns;
  worksheet.getRow(1).font = { bold: true };
  return { workbook, worksheet };
}

async function send(res: express.Response, workbook: ExcelJS.Workbook, filename: string) {
  res.setHeader('Content-Type', XLSX);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(Buffer.from(await workbook.xlsx.writeBuffer()));
}

/** Every piece in the shop, one row per colour and size. The same layout can be imported back. */
excelRouter.get('/export/products.xlsx', async (req, res) => {
  const showCost = can(req.user, 'cost');
  const { workbook, worksheet } = sheet('الموديلات', [...productColumns, { header: 'الباركود', key: 'barcode', width: 14 }, { header: 'الكود', key: 'sku', width: 20 }]);
  const products = await prisma.product.findMany({ where: { active: true }, include: { category: true, variants: { orderBy: [{ color: 'asc' }, { createdAt: 'asc' }] } }, orderBy: { modelCode: 'asc' } });
  for (const product of products) {
    for (const variant of product.variants) {
      worksheet.addRow({
        modelCode: product.modelCode,
        name: product.name,
        category: product.category?.name ?? '',
        price: Number(product.salePrice ?? product.price),
        cost: !showCost || product.costPrice === null ? '' : Number(product.costPrice),
        color: variant.color,
        size: variant.size,
        quantity: variant.quantity,
        barcode: variant.barcode,
        sku: variant.sku,
      });
    }
  }
  await send(res, workbook, 'vero-products.xlsx');
});

excelRouter.get('/export/products-template.xlsx', async (_req, res) => {
  const { workbook, worksheet } = sheet('الموديلات', productColumns);
  worksheet.addRow({ modelCode: 'VR-2001', name: 'قميص تجربة', category: 'قمصان', price: 500, cost: 280, color: 'أبيض', size: 'M', quantity: 5 });
  worksheet.addRow({ modelCode: 'VR-2001', name: 'قميص تجربة', category: 'قمصان', price: 500, cost: 280, color: 'أبيض', size: 'L', quantity: 3 });
  await send(res, workbook, 'vero-import-template.xlsx');
});

excelRouter.get('/export/sales.xlsx', async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const { from, to } = z.object({ from: day, to: day }).parse(req.query);
  const range = { gte: new Date(`${from}T00:00:00`), lt: new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) };
  const sales = await prisma.sale.findMany({ where: { createdAt: range }, include: { items: true, cashier: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });
  const { workbook, worksheet } = sheet('المبيعات', [
    { header: 'رقم الفاتورة', key: 'seq', width: 12 },
    { header: 'التاريخ', key: 'date', width: 20 },
    { header: 'الكاشير', key: 'cashier', width: 14 },
    { header: 'طريقة الدفع', key: 'method', width: 12 },
    { header: 'الموديل', key: 'name', width: 28 },
    { header: 'اللون', key: 'color', width: 12 },
    { header: 'المقاس', key: 'size', width: 10 },
    { header: 'الكمية', key: 'quantity', width: 8 },
    { header: 'مرتجع', key: 'returned', width: 8 },
    { header: 'سعر القطعة', key: 'unitPrice', width: 12 },
    { header: 'التكلفة', key: 'unitCost', width: 10 },
    { header: 'خصم الفاتورة', key: 'discount', width: 12 },
    { header: 'إجمالي الفاتورة', key: 'total', width: 14 },
    { header: 'العميل', key: 'customer', width: 16 },
  ]);
  const methods: Record<string, string> = { CASH: 'كاش', CARD: 'فيزا', WALLET: 'محفظة', INSTAPAY: 'إنستاباي' };
  for (const sale of sales) {
    sale.items.forEach((item, index) =>
      worksheet.addRow({
        seq: sale.seq,
        date: sale.createdAt,
        cashier: sale.cashier.name,
        method: methods[sale.paymentMethod],
        name: item.name,
        color: item.color,
        size: item.size,
        quantity: item.quantity,
        returned: item.returnedQty,
        unitPrice: Number(item.unitPrice),
        unitCost: item.unitCost === null ? '' : Number(item.unitCost),
        // Invoice-level figures once per invoice, so column sums stay right.
        discount: index === 0 ? Number(sale.discount) : '',
        total: index === 0 ? Number(sale.total) : '',
        customer: sale.customerPhone ?? '',
      }),
    );
  }
  worksheet.getColumn('date').numFmt = 'yyyy-mm-dd hh:mm';
  await send(res, workbook, `vero-sales-${from}_${to}.xlsx`);
});

const text = (cell: ExcelJS.Cell) => cell.text.trim();
const number = (cell: ExcelJS.Cell) => (text(cell) === '' ? null : Number(text(cell).replace(/,/g, '')));

/**
 * Import models from the template layout. New models and new colour/size pieces are created;
 * for pieces that already exist, a filled-in quantity replaces the current stock.
 * Nothing is saved unless every row is valid.
 */
excelRouter.post('/import/products', express.raw({ type: XLSX, limit: '5mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, 'ارفع ملف Excel بصيغة .xlsx');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(req.body as unknown as ArrayBuffer);
  } catch {
    throw new HttpError(400, 'الملف ده مش Excel سليم (.xlsx)');
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new HttpError(400, 'الملف فاضي');

  interface Row { line: number; modelCode: string; name: string; category: string; price: number | null; cost: number | null; color: string; size: string; quantity: number | null }
  const rows: Row[] = [];
  const errors: string[] = [];
  worksheet.eachRow((row, line) => {
    if (line === 1) return;
    const parsed: Row = {
      line,
      modelCode: text(row.getCell(1)).toUpperCase(),
      name: text(row.getCell(2)),
      category: text(row.getCell(3)),
      price: number(row.getCell(4)),
      cost: number(row.getCell(5)),
      color: text(row.getCell(6)),
      size: text(row.getCell(7)),
      quantity: number(row.getCell(8)),
    };
    if (!parsed.modelCode && !parsed.name && !parsed.color) return;
    if (!/^[A-Z0-9-]{2,}$/.test(parsed.modelCode)) errors.push(`سطر ${line}: كود الموديل لازم يكون حروف إنجليزية وأرقام`);
    if (!parsed.color || !parsed.size) errors.push(`سطر ${line}: اللون والمقاس مطلوبين`);
    for (const [label, value] of [['السعر', parsed.price], ['التكلفة', parsed.cost], ['الكمية', parsed.quantity]] as const) {
      if (value !== null && (Number.isNaN(value) || value < 0)) errors.push(`سطر ${line}: ${label} لازم يكون رقم`);
    }
    if (parsed.quantity !== null && !Number.isInteger(parsed.quantity)) errors.push(`سطر ${line}: الكمية لازم تكون رقم صحيح`);
    rows.push(parsed);
  });
  if (rows.length === 0) errors.push('مفيش صفوف بيانات في الملف');
  if (rows.length > 5000) errors.push('الملف أكبر من 5000 صف — قسّمه على أكتر من ملف');

  const existing = await prisma.product.findMany({ where: { modelCode: { in: [...new Set(rows.map((row) => row.modelCode))] } }, include: { variants: true } });
  for (const code of new Set(rows.map((row) => row.modelCode))) {
    const first = rows.find((row) => row.modelCode === code)!;
    if (!existing.some((product) => product.modelCode === code) && (!first.name || !first.price)) {
      errors.push(`سطر ${first.line}: الموديل ${code} جديد، فلازم الاسم وسعر البيع`);
    }
  }
  if (errors.length > 0) {
    res.status(400).json({ error: 'الملف فيه أخطاء ومتحفظش منه حاجة', details: errors.slice(0, 30) });
    return;
  }

  const summary = await prisma.$transaction(
    async (tx) => {
      const result = { models: 0, variants: 0, adjusted: 0 };
      for (const code of new Set(rows.map((row) => row.modelCode))) {
        const group = rows.filter((row) => row.modelCode === code);
        const first = group[0];
        let product = await tx.product.findUnique({ where: { modelCode: code }, include: { variants: { orderBy: { createdAt: 'asc' } } } });
        if (!product) {
          const category = first.category ? await tx.category.upsert({ where: { name: first.category }, create: { name: first.category }, update: {} }) : null;
          product = await tx.product.create({
            data: { modelCode: code, name: first.name, price: first.price!, costPrice: can(req.user, 'cost') ? first.cost : null, categoryId: category?.id },
            include: { variants: true },
          });
          result.models++;
        }
        const colors = [...new Set(product.variants.map((variant) => variant.color))];
        for (const row of group) {
          const known = product.variants.find((variant) => variant.color === row.color && variant.size === row.size);
          if (known) {
            if (row.quantity !== null && row.quantity !== known.quantity) {
              await moveStock(tx, { variantId: known.id, delta: row.quantity - known.quantity, reason: 'ADJUSTMENT', note: 'استيراد Excel', userId: req.user!.id });
              result.adjusted++;
            }
            continue;
          }
          if (!colors.includes(row.color)) colors.push(row.color);
          const variant = await createVariant(tx, { productId: product.id, sku: buildSku(code, colors.indexOf(row.color) + 1, row.size), color: row.color, size: row.size });
          await moveStock(tx, { variantId: variant.id, delta: row.quantity ?? 0, reason: 'INITIAL', note: 'استيراد Excel', userId: req.user!.id });
          product.variants.push(variant);
          result.variants++;
        }
        await enqueueSync(tx, 'PUSH_PRODUCT', product.id);
      }
      await audit(tx, req.user, 'excel.import', `استيراد Excel: ${result.models} موديل جديد، ${result.variants} قطعة جديدة، ${result.adjusted} كمية اتعدّلت`);
      return result;
    },
    { timeout: 120_000 },
  );
  res.json(summary);
});

/* ---------- statements of account ---------- */

const statementQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const bounds = (query: unknown) => {
  const { from, to } = statementQuery.parse(query);
  return [from ? new Date(`${from}T00:00:00`) : undefined, to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) : undefined] as const;
};

/** One statement as a sheet: opening balance, every movement with the balance after it, closing balance. */
function statementSheet(title: string, statement: Statement, debit: string, credit: string) {
  const { workbook, worksheet } = sheet(title.slice(0, 30), [
    { header: 'التاريخ', key: 'date', width: 14 },
    { header: 'البيان', key: 'label', width: 38 },
    { header: debit, key: 'debit', width: 14 },
    { header: credit, key: 'credit', width: 14 },
    { header: 'الرصيد', key: 'balance', width: 14 },
  ]);
  worksheet.addRow({ label: 'رصيد أول المدة', balance: statement.opening });
  for (const row of statement.rows) worksheet.addRow({ date: row.date, label: row.label, debit: row.debit || null, credit: row.credit || null, balance: row.balance });
  const last = worksheet.addRow({ label: 'الإجمالي ورصيد آخر المدة', debit: statement.totals.debit, credit: statement.totals.credit, balance: statement.closing });
  last.font = { bold: true };
  worksheet.getColumn('date').numFmt = 'yyyy-mm-dd';
  return workbook;
}

excelRouter.get('/export/supplier-statement.xlsx', requireCan('purchasing'), async (req, res) => {
  const supplier = await prisma.supplier.findUnique({ where: { id: String(req.query.id ?? '') } });
  if (!supplier) throw new HttpError(404, 'المورد مش موجود');
  const statement = await supplierStatement(prisma, supplier.id, ...bounds(req.query));
  await send(res, statementSheet(`كشف ${supplier.name}`, statement, 'مشتريات (علينا)', 'سداد ومرتجع (لنا)'), `supplier-${supplier.id}.xlsx`);
});

excelRouter.get('/export/customer-statement.xlsx', async (req, res) => {
  if (!can(req.user, 'sell')) throw new HttpError(403, 'الصلاحية دي مش متاحة لحسابك');
  const customer = await prisma.customer.findUnique({ where: { id: String(req.query.id ?? '') } });
  if (!customer) throw new HttpError(404, 'العميل مش موجود');
  const statement = await customerStatement(prisma, customer.id, ...bounds(req.query));
  await send(res, statementSheet(`كشف ${customer.name}`, statement, 'آجل (عليه)', 'سداد ومرتجع (له)'), `customer-${customer.id}.xlsx`);
});
