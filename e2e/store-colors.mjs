// Run with node e2e/store-colors.mjs. No WP database or real orders are involved.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const asset = name => readFileSync(new URL('../wordpress/vero/assets/' + name, import.meta.url));
const product = {
  modelCode: 'TEST', name: 'قميص', description: '', price: 200, regularPrice: 200,
  section: 'قسم', category: 'قمصان', season: '', images: ['/main.svg', '/blue.svg', '/red.svg'],
  colorImages: { 'أحمر': '/red.svg', 'أزرق': '/blue.svg' },
  variants: ['أحمر', 'أزرق', 'أبيض'].flatMap(color => ['M','L'].map(size => ({
    sku: color + size, size, color, price: 200, inStock: 4,
  }))),
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({contentType:'text/html', body:`<!doctype html><html dir="rtl"><meta charset="utf-8">
        <link rel="stylesheet" href="/store.css"><body><div id="vero"></div>
        <script>window.veroShop={home:location.origin+'/',slides:[{image:'/main.svg',title:'VERO',label:'VERO',group:'VERO'}],brand:'VERO',endpoint:'/store',account:'/account',demo:false,initial:'#product=TEST'}</script>
        <script src="/store.js"></script></body></html>`});
      if (path === '/store.js') return route.fulfill({contentType:'text/javascript',body:asset('store.js')});
      if (path === '/store.css') return route.fulfill({contentType:'text/css',body:asset('store.css')});
      if (path === '/store') return route.fulfill({json:{products:[product],rates:[],returnDays:14}});
      if (path.endsWith('.svg')) return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>'});
      return route.fulfill({json:{}});
    });
    await page.goto('https://shop.test/');
    const image = async (selector, src) => page.waitForFunction(([sel, url]) =>
      document.querySelector(sel)?.getAttribute('src') === url, [selector, src]);
    const choose = color => page.locator('.tones button[title="'+color+'"]').click();
    await image('.mainImage img','/red.svg');
    await page.locator('.choices:not(.tones) button').first().click();
    await choose('أزرق');
    await image('.mainImage img','/blue.svg');
    assert.equal(await page.locator('.buy button.dark').isDisabled(),true);
    await page.getByRole('button', {name:'تكبير الصورة'}).click();
    await image('.zoomPicture img','/blue.svg');
    await page.locator('.zoomPicture').click();
    await choose('أبيض');
    await image('.mainImage img','/main.svg');
    await choose('أحمر');
    await image('.mainImage img','/red.svg');
    await page.locator('.gallery .thumbs button').first().click();
    await image('.mainImage img','/main.svg');
    await choose('أزرق');
    await page.locator('.choices:not(.tones) button').last().click();
    await page.locator('.buy button.dark').click();
    await image('.line img','/blue.svg');
    assert.deepEqual(errors, []);
    console.log('Passed', width);
    await page.close();
  }
} finally { await browser.close(); }
