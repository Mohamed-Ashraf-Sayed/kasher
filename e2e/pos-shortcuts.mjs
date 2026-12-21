// node e2e/pos-shortcuts.mjs — mount the actual POS in Chromium with isolated fixtures.
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', tsconfig: 'apps/web/tsconfig.json',
  define: { 'process.env':'{}', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""', 'process.env.NEXT_PUBLIC_BASE_PATH': '""' },
  stdin: { resolveDir: resolve('apps/web/src'), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import PosPage from './app/(app)/pos/page';
    import { ToastProvider } from './components/ui';
    createRoot(document.querySelector('main')).render(<ToastProvider><PosPage /></ToastProvider>);
  ` },
  plugins: [{ name: 'standalone', setup(builder) {
    builder.onResolve({filter: /^(next\/link|@\/components\/shell)$/}, ({path}) => ({path,namespace:'stub'}));
    builder.onLoad({filter: /.*/,namespace:'stub'}, ({path}) => ({contents: path === 'next/link'
      ? "export default 'a'" : "export const useUser=()=>({name:'Test',role:'CASHIER'}),useCan=()=>false;"}));
  }}],
});
const variant = {id:'v', sku:'SKU123', color:'أبيض', size:'M', quantity:5, barcode:'1234567'};
const product = {id:'p', modelCode:'VR1',name:'قميص',variants:[variant],images:[],price:'250',salePrice:null};
const sale = {id:'sale',seq:12,items:[{...variant,name:product.name,quantity:2,returnedQty:1,unitPrice:'250'}],
  cashier:{name:'Test'},createdAt:new Date().toISOString(),total:'500',paid:'500',subtotal:'500',discount:'0',
  vat:'0',paymentMethod:'CASH',returns:[{id:'back',createdAt:new Date().toISOString(),amount:'250',method:'CASH',
  pieces:1,items:[{name:product.name,color:variant.color,size:'M',quantity:1,value:250}]}]};
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
  page.setDefaultTimeout(4000);
  const errors = [], writes = [], jobs = [];
  let failPrinter = false;
  page.on('pageerror', e=> { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/pos') return route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl"><main></main></html>'});
    if (req.method() === 'POST') {
      if (path.endsWith('/print')) {
        if (failPrinter) return route.fulfill({ status: 503, json: { error: 'Printer unavailable' } });
        jobs.push(Buffer.from(req.postDataJSON().data, 'base64'));
      }
      else writes.push(path);
    }
    const data = {
      '/api/products':[product],'/api/staff':[], '/api/settings/store':{name:'VERO'},
      '/api/shipping-rates':{governorates:[],rates:[]},'/api/shifts/current':{id:'shift'},
      '/api/settings/returns':{refundAllowed:true,refundDays:14,exchangeDays:14,discountedReturnable:true},
      '/api/sales':req.method()==='POST'?sale:[sale],
    };
    return route.fulfill({json:data[path] ?? {}});
  });
  await page.goto('http://localhost/pos');
  await page.evaluate(()=> { window.printCount=0; window.print=()=>window.printCount++; });
  await page.addScriptTag({content:outputFiles[0].text});
  const press = key=>page.keyboard.press(key);
  const search = page.locator('[aria-keyshortcuts="F2"]');
  const dialog = page.getByRole('dialog');
  const button = name=>page.getByRole('button',{name,exact:true});
  const printed = ()=>page.evaluate(()=>window.printCount);
  await expect(page.getByText('الوردية مفتوحة')).toBeAttached();
  await search.fill('VR1');
  await search.blur();
  await press('Shift+F2');
  await expect(search).not.toBeFocused();
  await press('F2');
  await expect(search).toBeFocused();
  assert.equal(await search.evaluate(el=>el.selectionEnd-el.selectionStart),3);
  await press('F9');
  await press('F8');
  await expect(dialog).toHaveCount(0);
  assert.equal(await printed(),0);
  await page.keyboard.type('1234567');
  await press('Enter');
  await expect(search).toHaveValue('');
  await button('فاتورة جديدة').click();
  await press('F2');
  await page.evaluate(()=>localStorage.setItem('vero.scanner', JSON.stringify({suffix:'tab'})));
  await search.fill('SKU123');
  await press('Tab');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await press('F4');
  await expect(dialog).toHaveAccessibleName('الفواتير المفتوحة');
  await press('F2');
  await press('F9');
  await expect(search).not.toBeFocused();
  await expect(dialog).toHaveCount(1);
  await press('Escape');
  await expect(dialog).toHaveCount(0);
  console.log('PASS search, barcode, parked sales, modal guards and Escape');
  await button('طلب شحن').click();
  for (const [label,value] of [['اسم العميل','اختبار'],['الموبايل','01000000000'],['العنوان','القاهرة']]) {
    await page.getByLabel(label,{exact:true}).fill(value);
  }
  await expect(page.getByRole('button',{name:/تسجيل طلب الشحن/})).toBeEnabled();
  await press('F9');
  await button('بيع في المحل').click();
  await press('F9');
  await expect(dialog).toHaveAccessibleName('تحصيل الفاتورة');
  await press('F9');
  await press('F8');
  assert.deepEqual(writes,[]);
  assert.equal(await printed(),0);
  await dialog.getByRole('button',{name:/تأكيد التحصيل/}).click();
  await expect(dialog).toHaveAccessibleName('اتحصّلت');
  await page.keyboard.down('F8');
  await page.keyboard.down('F8');
  await page.keyboard.up('F8');
  assert.equal(await printed(),1);
  await press('Control+p');
  await press('Meta+p');
  assert.equal(await printed(),3);
  console.log('PASS delivery guard, payment confirmation, F8 repeat, Ctrl/P and Cmd/P');
  await page.evaluate(()=>localStorage.setItem('vero.printer', JSON.stringify({enabled:true,windowsPrinter:'mock',openDrawer:true})));
  await press('F8');
  await expect.poll(()=>jobs.length).toBe(1);
  assert.deepEqual([...jobs[0].subarray(0,5)],[27,64,29,118,48]);
  failPrinter = true;
  await expect(button('اطبع الفاتورة')).toBeEnabled();
  await press('F8');
  await expect.poll(printed).toBe(4);
  await press('Escape');
  await expect(dialog).toHaveCount(0);
  await press('F8');
  await page.evaluate(()=>localStorage.removeItem('vero.printer'));
  await button('مرتجع').click();
  await dialog.getByRole('button',{name:/F-00012/}).click();
  await button('عرض المرتجع وطباعته').click();
  await expect(dialog).toHaveAccessibleName('فاتورة مرتجع');
  await press('F8');
  assert.equal(await printed(),5);
  assert.equal(jobs.length,1);
  assert.deepEqual(writes,['/api/sales']);
  assert.deepEqual(errors,[]);
  console.log('PASS thermal job, no drawer kick, no duplicate sale, refund receipt');
} finally { await browser.close(); }
